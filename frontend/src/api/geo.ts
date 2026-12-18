import { apiDownload, apiFetch } from '@/api/client'
import type {
  GeoBbox,
  GeoFeature,
  GeoFeatureCollection,
  GeoMessage,
  GeoSeason,
  GeoType,
} from '@/types/geo'

/**
 * Гео-слой «Тропы» (15.12.2026; переименован 16.12.2026).
 *
 * Справочник типов, объекты текущего окна карты (GeoJSON), экспорт
 * (один GPX/KMZ или послойный ZIP), чат трека и «обратить внимание».
 * Сборка файлов — на сервере, чтобы карта и экспорт не разошлись; здесь
 * только запрос и скачивание blob-ом.
 */
export async function listGeoTypes(): Promise<GeoType[]> {
  const response = await apiFetch<{ types: GeoType[] }>('/geo/types')
  return response.types
}

/** Строка `bbox=minLon,minLat,maxLon,maxLat` — формат бэкенда. */
export function bboxQuery(bbox: GeoBbox): string {
  return [bbox.minLon, bbox.minLat, bbox.maxLon, bbox.maxLat].join(',')
}

/**
 * Параметры выборки: bbox обязателен; `types` — всегда, даже пустой:
 * отмеченные типы показываются, снятые скрыты, а `types=` значит «ни
 * одного типа». Отсутствие `types` сервер трактует как «фильтр не задан».
 * Пустой `authors` по-прежнему не отправляем: это «все авторы».
 */
export function geoQueryString(
  bbox: GeoBbox,
  typeCodes: string[],
  authorIds: string[] = [],
  skiSeason: GeoSeason = 'all',
): string {
  const params = new URLSearchParams()
  params.set('bbox', bboxQuery(bbox))
  params.set('types', typeCodes.join(','))
  if (authorIds.length > 0) params.set('authors', authorIds.join(','))
  params.set('skiSeason', skiSeason)
  return params.toString()
}

export function listGeoObjects(
  bbox: GeoBbox,
  typeCodes: string[],
  authorIds: string[] = [],
  skiSeason: GeoSeason = 'all',
): Promise<GeoFeatureCollection> {
  return apiFetch<GeoFeatureCollection>(
    `/geo/objects?${geoQueryString(bbox, typeCodes, authorIds, skiSeason)}`,
  )
}

export function downloadGeoGpx(
  bbox: GeoBbox,
  typeCodes: string[],
  authorIds: string[] = [],
  skiSeason: GeoSeason = 'all',
): Promise<Blob> {
  return apiDownload(
    `/geo/export.gpx?${geoQueryString(bbox, typeCodes, authorIds, skiSeason)}`,
  )
}

export function downloadGeoKmz(
  bbox: GeoBbox,
  typeCodes: string[],
  authorIds: string[] = [],
  withPhotos = false,
  skiSeason: GeoSeason = 'all',
): Promise<Blob> {
  const query = geoQueryString(bbox, typeCodes, authorIds, skiSeason)
  return apiDownload(`/geo/export.kmz?${query}${withPhotos ? '&photos=1' : ''}`)
}

/** Послойный экспорт: один ZIP с файлом на каждый непустой тип. */
export function downloadGeoLayered(
  bbox: GeoBbox,
  typeCodes: string[],
  authorIds: string[],
  format: 'gpx' | 'kmz',
  withPhotos: boolean,
  skiSeason: GeoSeason = 'all',
): Promise<Blob> {
  const query = geoQueryString(bbox, typeCodes, authorIds, skiSeason)
  const photos = withPhotos ? '&photos=1' : ''
  return apiDownload(
    `/geo/export/layered?${query}&format=${format}${photos}`,
  )
}

export function getGeoObject(id: string): Promise<GeoFeature> {
  return apiFetch<GeoFeature>(`/geo/objects/${encodeURIComponent(id)}`)
}

/**
 * Что приходит из формы трека (GPX/KML/KMZ, nakarte, фото).
 * Названия нет: сервер собирает его по типу и времени создания.
 */
export interface GeoTrackPayload {
  typeCode?: string
  description?: string
  nakarteUrl?: string
  file?: File | null
  photos?: File[]
  removePhotoIds?: string[]
  /**
   * Настоящий формат исходника, если геометрию разобрал браузер: сервер
   * получает сгенерированный KML, а в историю пишется KMZ/KML/GPX.
   */
  sourceFormat?: 'gpx' | 'kml' | 'kmz'
}

function geoTrackForm(payload: GeoTrackPayload): FormData {
  const body = new FormData()

  if (payload.typeCode !== undefined) body.append('typeCode', payload.typeCode)
  if (payload.description !== undefined) {
    body.append('description', payload.description)
  }
  if (payload.nakarteUrl !== undefined && payload.nakarteUrl.trim() !== '') {
    body.append('nakarteUrl', payload.nakarteUrl.trim())
  }
  if (payload.sourceFormat !== undefined) {
    body.append('sourceFormat', payload.sourceFormat)
  }
  if (payload.file) body.append('file', payload.file)
  for (const photo of payload.photos ?? []) body.append('photos', photo)
  if ((payload.removePhotoIds ?? []).length > 0) {
    body.append('removePhotoIds', (payload.removePhotoIds ?? []).join(','))
  }

  return body
}

export function createGeoObjectTrack(
  payload: GeoTrackPayload,
): Promise<GeoFeature> {
  return apiFetch<GeoFeature>('/geo/tracks', {
    method: 'POST',
    body: geoTrackForm(payload),
  })
}

/** Создать точку (18.12.2026): только KMZ/KML или ссылка nakarte. */
export function createGeoObjectPoint(
  payload: GeoTrackPayload,
): Promise<GeoFeature> {
  return apiFetch<GeoFeature>('/geo/points', {
    method: 'POST',
    body: geoTrackForm(payload),
  })
}

/** Автор закрыл загадку: удаляются точка, чат, фото и уведомления. */
export function closeGeoRiddle(id: string): Promise<void> {
  return apiFetch<void>(
    `/geo/objects/${encodeURIComponent(id)}/riddle-solved`,
    { method: 'POST' },
  )
}

/** Автор открыл чат загадки — карточка «разгадал» ему не нужна. */
export function markGeoChatPresence(id: string): Promise<{ active: boolean }> {
  return apiFetch<{ active: boolean }>(
    `/geo/objects/${encodeURIComponent(id)}/presence`,
    { method: 'POST' },
  )
}

export function clearGeoChatPresence(id: string): Promise<void> {
  return apiFetch<void>(
    `/geo/objects/${encodeURIComponent(id)}/presence`,
    { method: 'DELETE' },
  )
}

export function updateGeoObjectTrack(
  id: string,
  payload: GeoTrackPayload,
): Promise<GeoFeature> {
  return apiFetch<GeoFeature>(`/geo/tracks/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: geoTrackForm(payload),
  })
}

export function approveGeoObjectTrack(id: string): Promise<GeoFeature> {
  return apiFetch<GeoFeature>(
    `/geo/tracks/${encodeURIComponent(id)}/approve`,
    { method: 'POST' },
  )
}

export function rejectGeoObjectTrack(id: string): Promise<void> {
  return apiFetch<void>(`/geo/tracks/${encodeURIComponent(id)}/reject`, {
    method: 'POST',
  })
}

/** Автор удаляет свой ещё не утверждённый объект без согласования. */
export function deleteGeoObjectOwn(id: string): Promise<void> {
  return apiFetch<void>(`/geo/objects/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  })
}

/**
 * Запросить удаление утверждённого объекта: запрос уходит трём случайным
 * топографам, подтвердить может любой один из них.
 */
export function requestGeoDeletion(id: string): Promise<void> {
  return apiFetch<void>(
    `/geo/tracks/${encodeURIComponent(id)}/delete-request`,
    { method: 'POST' },
  )
}

export function approveGeoDeletion(id: string): Promise<void> {
  return apiFetch<void>(
    `/geo/tracks/${encodeURIComponent(id)}/delete-request/approve`,
    { method: 'POST' },
  )
}

export function declineGeoDeletion(id: string): Promise<void> {
  return apiFetch<void>(
    `/geo/tracks/${encodeURIComponent(id)}/delete-request/decline`,
    { method: 'POST' },
  )
}

export function listGeoMessages(objectId: string): Promise<GeoMessage[]> {
  return apiFetch<{ messages: GeoMessage[] }>(
    `/geo/objects/${encodeURIComponent(objectId)}/messages`,
  ).then((result) => result.messages)
}

export function addGeoMessage(
  objectId: string,
  body: string,
  flagged = false,
): Promise<GeoMessage> {
  return apiFetch<GeoMessage>(
    `/geo/objects/${encodeURIComponent(objectId)}/messages`,
    {
      method: 'POST',
      body: JSON.stringify(flagged ? { body, flagged: true } : { body }),
    },
  )
}

/** «Просит обратить внимание»: уведомляет топографов, возвращает их число. */
export function requestGeoAttention(
  objectId: string,
): Promise<{ recipients: number }> {
  return apiFetch<{ recipients: number }>(
    `/geo/objects/${encodeURIComponent(objectId)}/attention`,
    { method: 'POST' },
  )
}

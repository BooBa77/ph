import { apiDownload, apiFetch } from '@/api/client'
import type {
  GeoBbox,
  GeoFeature,
  GeoFeatureCollection,
  GeoKmzInspect,
  GeoMessage,
  GeoSeason,
  GeoType,
} from '@/types/geo'

/**
 * Гео-слой «Тропы» (15.12.2026; переименован 16.12.2026).
 *
 * Справочник типов, объекты текущего окна карты (GeoJSON), экспорт
 * (один GPX/KML или послойный ZIP), чат трека и «обратить внимание».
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

export function downloadGeoKml(
  bbox: GeoBbox,
  typeCodes: string[],
  authorIds: string[] = [],
  withPhotos = false,
  skiSeason: GeoSeason = 'all',
): Promise<Blob> {
  const query = geoQueryString(bbox, typeCodes, authorIds, skiSeason)
  return apiDownload(`/geo/export.kml?${query}${withPhotos ? '&photos=1' : ''}`)
}

/** Послойный экспорт: один ZIP с файлом на каждый непустой тип. */
export function downloadGeoLayered(
  bbox: GeoBbox,
  typeCodes: string[],
  authorIds: string[],
  format: 'gpx' | 'kml',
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

/** Осмотреть KMZ: список фото (имя + превью) и есть ли линия. */
export function inspectGeoKmz(file: File): Promise<GeoKmzInspect> {
  const body = new FormData()
  body.append('file', file)
  return apiFetch<GeoKmzInspect>('/geo/kmz-inspect', {
    method: 'POST',
    body,
  })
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
  /** Имя фото из KMZ, которое прикрепить (остальные не берутся). */
  kmzPhoto?: string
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
  if (payload.file) body.append('file', payload.file)
  for (const photo of payload.photos ?? []) body.append('photos', photo)
  if ((payload.removePhotoIds ?? []).length > 0) {
    body.append('removePhotoIds', (payload.removePhotoIds ?? []).join(','))
  }
  if (payload.kmzPhoto !== undefined && payload.kmzPhoto !== '') {
    body.append('kmzPhoto', payload.kmzPhoto)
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

/** Запросить удаление утверждённого трека у утвердившего топографа. */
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
): Promise<GeoMessage> {
  return apiFetch<GeoMessage>(
    `/geo/objects/${encodeURIComponent(objectId)}/messages`,
    { method: 'POST', body: JSON.stringify({ body }) },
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

import { apiDownload, apiFetch } from '@/api/client'
import type {
  GeoBbox,
  GeoFeature,
  GeoFeatureCollection,
  GeoForkMarker,
  GeoMessage,
  GeoSeason,
  GeoType,
} from '@/types/geo'

/**
 * Гео-слой «Тропы» (15.12.2026; переименован 16.12.2026).
 *
 * Справочник типов, объекты текущего окна карты (GeoJSON), экспорт
 * (один GPX/KMZ или послойный ZIP) и чат трека (с флагом несоответствия).
 * Сборка файлов — на сервере, чтобы карта и экспорт не разошлись; здесь
 * только запрос и скачивание blob-ом.
 */
export async function listGeoTypes(): Promise<GeoType[]> {
  const response = await apiFetch<{ types: GeoType[] }>('/geo/types')
  return response.types
}

/** Запреты смотрящего: после 38 дизлайков закрыты чаты и предложение фото. */
export function getGeoStatus(): Promise<{ banned: boolean; dislikes: number }> {
  return apiFetch<{ banned: boolean; dislikes: number }>('/geo/status')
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

/**
 * Развилки треков в окне карты (25.12.2026).
 *
 * Отдельная ручка, потому что развилка — не гео-объект и в `GeoJSON`
 * объектов её нет. На карте показываем все развилки окна: они видны всем
 * ещё до привязки к узлам топологии.
 */
export async function listGeoForks(bbox: GeoBbox): Promise<GeoForkMarker[]> {
  const response = await apiFetch<{ forks: GeoForkMarker[] }>(
    `/geo/forks?bbox=${encodeURIComponent(bboxQuery(bbox))}`,
  )
  return response.forks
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
  /** Трек, из точки которого публикуется точка из «Нового трека». */
  trackId?: string
  /** Количество лучей развилки: 3 = Y/У, 4 = X/Х, 5 = звезда, 6 = Ж. */
  arms?: 3 | 4 | 5 | 6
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
  if (payload.trackId !== undefined) body.append('trackId', payload.trackId)
  if (payload.arms !== undefined) body.append('arms', String(payload.arms))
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

/** Созданная служебная развилка трека (`geo_track_forks`). */
export interface GeoTrackForkResult {
  id: string
  trackId: string
  arms: 3 | 4 | 5 | 6
  description: string | null
  photoUrl: string | null
  createdAt: string
}

/**
 * Создать развилку на линейном треке (25.12.2026).
 *
 * Развилка — не гео-объект: она лежит в `geo_track_forks` и связана с
 * треком. Геометрия точки едет сгенерированным KML, фото — одно из точки
 * трека.
 */
export function createGeoObjectFork(
  trackId: string,
  payload: GeoTrackPayload,
): Promise<GeoTrackForkResult> {
  return apiFetch<GeoTrackForkResult>(
    `/geo/tracks/${encodeURIComponent(trackId)}/forks`,
    {
      method: 'POST',
      body: geoTrackForm(payload),
    },
  )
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

/**
 * Отклонить объект на проверке. Топограф отвечает на вопрос о причине:
 * `adequate` — автору ничего, `scoundrel` — один дизлайк (18.12.2026).
 */
export function rejectGeoObjectTrack(
  id: string,
  verdict: 'adequate' | 'scoundrel',
): Promise<void> {
  return apiFetch<void>(`/geo/tracks/${encodeURIComponent(id)}/reject`, {
    method: 'POST',
    body: JSON.stringify({ verdict }),
  })
}

/** Поля правки карточки топографом через шестерёнки (шаг 6). */
export interface GeoObjectEditPayload {
  typeCode?: string
  description?: string
  photo?: File | null
  removePhoto?: boolean
}

/** Топограф сам меняет описание, тип и фото без согласований. */
export function editGeoObject(
  id: string,
  payload: GeoObjectEditPayload,
): Promise<GeoFeature> {
  const body = new FormData()
  if (payload.typeCode !== undefined) body.append('typeCode', payload.typeCode)
  if (payload.description !== undefined) {
    body.append('description', payload.description)
  }
  if (payload.photo) body.append('photo', payload.photo)
  if (payload.removePhoto) body.append('removePhoto', '1')
  return apiFetch<GeoFeature>(`/geo/objects/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body,
  })
}

/** Предложить новое фото объекта: одно фото, сообщение появляется в чате. */
export function proposeGeoPhoto(
  objectId: string,
  photo: File,
): Promise<GeoMessage> {
  const body = new FormData()
  body.append('photo', photo)
  return apiFetch<GeoMessage>(
    `/geo/objects/${encodeURIComponent(objectId)}/photo-proposals`,
    { method: 'POST', body },
  )
}

/** Топограф выбрал предложенное фото: фото объекта заменяется. */
export function acceptGeoPhotoProposal(
  objectId: string,
  proposalId: string,
): Promise<GeoFeature> {
  return apiFetch<GeoFeature>(
    `/geo/objects/${encodeURIComponent(objectId)}/photo-proposals/${encodeURIComponent(proposalId)}/accept`,
    { method: 'POST' },
  )
}

/** Топограф отклонил предложение: сообщение и фото удаляются. */
export function declineGeoPhotoProposal(
  objectId: string,
  proposalId: string,
): Promise<void> {
  return apiFetch<void>(
    `/geo/objects/${encodeURIComponent(objectId)}/photo-proposals/${encodeURIComponent(proposalId)}/decline`,
    { method: 'POST' },
  )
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

import { apiDownload, apiFetch } from '@/api/client'
import type {
  GeoBbox,
  GeoFeature,
  GeoFeatureCollection,
  GeoMessage,
  GeoType,
} from '@/types/geo'

/**
 * Гео-слой «Треки и маршруты» (15.12.2026).
 *
 * Три ручки: справочник типов, объекты текущего окна карты (GeoJSON) и
 * один GPX по тому же окну и фильтрам. Сборка GPX — на сервере, чтобы
 * файл и карта не разошлись; здесь только запрос и скачивание blob-ом.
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
 * Параметры выборки: bbox обязателен, `types` — коды через запятую.
 * Пустой список типов не превращаем в «все типы»: страница в этом случае
 * не запрашивает объекты вовсе, а API без `types` возвращает все.
 */
export function geoQueryString(bbox: GeoBbox, typeCodes: string[]): string {
  const params = new URLSearchParams()
  params.set('bbox', bboxQuery(bbox))
  if (typeCodes.length > 0) {
    params.set('types', typeCodes.join(','))
  }
  return params.toString()
}

export function listGeoObjects(
  bbox: GeoBbox,
  typeCodes: string[],
): Promise<GeoFeatureCollection> {
  return apiFetch<GeoFeatureCollection>(
    `/geo/objects?${geoQueryString(bbox, typeCodes)}`,
  )
}

export function downloadGeoGpx(
  bbox: GeoBbox,
  typeCodes: string[],
): Promise<Blob> {
  return apiDownload(`/geo/export.gpx?${geoQueryString(bbox, typeCodes)}`)
}

export function getGeoObject(id: string): Promise<GeoFeature> {
  return apiFetch<GeoFeature>(`/geo/objects/${encodeURIComponent(id)}`)
}

/** Что приходит из формы трека исследователя. */
export interface GeoTrackPayload {
  name?: string
  typeCode?: string
  description?: string
  nakarteUrl?: string
  file?: File | null
  photos?: File[]
  removePhotoIds?: string[]
}

function geoTrackForm(payload: GeoTrackPayload): FormData {
  const body = new FormData()

  if (payload.name !== undefined) body.append('name', payload.name)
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

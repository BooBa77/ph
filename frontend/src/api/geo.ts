import { apiDownload, apiFetch } from '@/api/client'
import type {
  GeoBbox,
  GeoFeatureCollection,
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

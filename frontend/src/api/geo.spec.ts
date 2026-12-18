import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/api/client', () => ({
  apiFetch: vi.fn(),
  apiDownload: vi.fn(),
}))

import { apiDownload, apiFetch } from '@/api/client'
import {
  bboxQuery,
  downloadGeoGpx,
  geoQueryString,
  listGeoObjects,
  listGeoTypes,
} from '@/api/geo'
import type { GeoBbox, GeoType } from '@/types/geo'

/**
 * API гео-слоя (15.12.2026).
 *
 * Проверяем сборку запроса по bbox и фильтру типов: именно она должна
 * совпадать с тем, что разбирает бэкенд, и не потерять пустой фильтр.
 */
const BBOX: GeoBbox = { minLon: 103, minLat: 51, maxLon: 110, maxLat: 56 }

const TYPE: GeoType = {
  code: 'trail',
  name: 'Тропа',
  geometryKind: 'line',
  icon: 'route',
  color: '#b45309',
  sortOrder: 10,
}

describe('geo api', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('bbox собирается в формат minLon,minLat,maxLon,maxLat', () => {
    expect(bboxQuery(BBOX)).toBe('103,51,110,56')
  })

  it('коды типов уходят через запятую, пустой набор ставит types=', () => {
    const withTypes = new URLSearchParams(
      geoQueryString(BBOX, ['trail', 'hut'], [], 'current'),
    )
    expect(withTypes.get('bbox')).toBe('103,51,110,56')
    expect(withTypes.get('types')).toBe('trail,hut')
    expect(withTypes.get('skiSeason')).toBe('current')

    const withoutTypes = new URLSearchParams(geoQueryString(BBOX, []))
    expect(withoutTypes.get('bbox')).toBe('103,51,110,56')
    // Пустой types= значит «не показывать ничего», а не «все типы».
    expect(withoutTypes.has('types')).toBe(true)
    expect(withoutTypes.get('types')).toBe('')
    expect(withoutTypes.get('skiSeason')).toBe('all')
  })

  it('listGeoTypes возвращает список типов', async () => {
    vi.mocked(apiFetch).mockResolvedValue({ types: [TYPE] })

    await expect(listGeoTypes()).resolves.toEqual([TYPE])
    expect(apiFetch).toHaveBeenCalledWith('/geo/types')
  })

  it('listGeoObjects передаёт bbox и фильтр типов', async () => {
    const collection = { type: 'FeatureCollection', features: [] }
    vi.mocked(apiFetch).mockResolvedValue(collection)

    await expect(listGeoObjects(BBOX, ['trail'])).resolves.toEqual(collection)
    const path = vi.mocked(apiFetch).mock.calls[0]?.[0] as string
    expect(path.startsWith('/geo/objects?')).toBe(true)
    const params = new URLSearchParams(path.split('?')[1])
    expect(params.get('bbox')).toBe('103,51,110,56')
    expect(params.get('types')).toBe('trail')
    expect(params.get('skiSeason')).toBe('all')
  })

  it('downloadGeoGpx скачивает blob по тому же окну', async () => {
    const blob = new Blob(['<gpx/>'], { type: 'application/gpx+xml' })
    vi.mocked(apiDownload).mockResolvedValue(blob)

    await expect(downloadGeoGpx(BBOX, ['hut'])).resolves.toBe(blob)
    const path = vi.mocked(apiDownload).mock.calls[0]?.[0] as string
    expect(path.startsWith('/geo/export.gpx?')).toBe(true)
    const params = new URLSearchParams(path.split('?')[1])
    expect(params.get('bbox')).toBe('103,51,110,56')
    expect(params.get('types')).toBe('hut')
  })
})

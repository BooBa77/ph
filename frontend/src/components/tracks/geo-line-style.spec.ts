import { describe, expect, it } from 'vitest'

import { geoLineStyle } from '@/components/tracks/geo-line-style'

/**
 * Оформление линейных типов «Троп» (19.12.2026): дороги, заросшая дорога,
 * тропы, «Тропка» точками и казинг «Лыжни».
 */
describe('geo-line-style', () => {
  it('дороги: толщина 6, заросшая — пунктиром', () => {
    expect(geoLineStyle('road')).toEqual({ weight: 6 })
    expect(geoLineStyle('overgrown_road')).toEqual({
      weight: 6,
      dashArray: '12 8',
      lineCap: 'butt',
    })
  })

  it('тропы: толщина 4, «Тропка» — точками', () => {
    expect(geoLineStyle('packed_trail')).toEqual({ weight: 4 })
    expect(geoLineStyle('trail')).toEqual({
      weight: 4,
      dashArray: '0.1 8',
      lineCap: 'round',
    })
    expect(geoLineStyle('ecotrail')).toEqual({ weight: 4 })
  })

  it('«Лыжня» — казинг, внутренняя 2 (правка владельца), неизвестный тип — 4', () => {
    expect(geoLineStyle('ski_track')).toEqual({
      weight: 2,
      color: '#ffffff',
      casing: { color: '#6b7280', weight: 6 },
    })
    expect(geoLineStyle('unknown')).toEqual({ weight: 4 })
  })
})

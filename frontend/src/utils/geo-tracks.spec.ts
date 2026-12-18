import { describe, expect, it } from 'vitest'

import {
  defaultSelectedTypeCodes,
  isSkiOffSeason,
  SKI_TYPE_CODE,
} from '@/utils/geo-tracks'
import type { GeoType } from '@/types/geo'

function type(code: string, name = code): GeoType {
  return {
    code,
    name,
    geometryKind: 'line',
    icon: 'route',
    color: '#000000',
    sortOrder: 0,
  }
}

describe('сезонность «Лыжни» по умолчанию', () => {
  it('межсезонье 01.06–07.11 включительно — в Иркутске', () => {
    expect(isSkiOffSeason(new Date('2027-06-01T00:00:00+08:00'))).toBe(true)
    expect(isSkiOffSeason(new Date('2026-11-07T23:59:00+08:00'))).toBe(true)
    expect(isSkiOffSeason(new Date('2026-11-08T00:00:00+08:00'))).toBe(false)
    expect(isSkiOffSeason(new Date('2026-05-31T23:59:00+08:00'))).toBe(false)
  })

  it('по умолчанию все типы, кроме Лыжни в межсезонье', () => {
    const types = [type('trail', 'Тропка'), type(SKI_TYPE_CODE, 'Лыжня')]
    expect(
      defaultSelectedTypeCodes(types, new Date('2027-07-01T12:00:00+08:00')),
    ).toEqual(['trail'])
    expect(
      defaultSelectedTypeCodes(types, new Date('2027-01-15T12:00:00+08:00')),
    ).toEqual(['trail', SKI_TYPE_CODE])
  })
})

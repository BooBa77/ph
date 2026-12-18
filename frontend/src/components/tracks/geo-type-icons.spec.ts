import { describe, expect, it } from 'vitest'

import { geoPointIconSvg } from '@/components/tracks/geo-type-icons'

/**
 * Иконки точечных типов «Троп» (18.12.2026): мост взят со скрина
 * владельца, источник снова капля, а старое имя `bottle` остаётся
 * синонимом, чтобы строки справочника не ломались.
 */
describe('geo-type-icons', () => {
  it('мост — две расходящиеся линии со скрина', () => {
    const svg = geoPointIconSvg('bridge', '#475569', 18)

    expect(svg).toContain('M3 5l3 4h12l3-4')
    expect(svg).toContain('M3 19l3-4h12l3 4')
  })

  it('источник — капля; прежнее имя bottle даёт тот же значок', () => {
    const droplet = geoPointIconSvg('droplet', '#0369a1', 18)
    const bottle = geoPointIconSvg('bottle', '#0369a1', 18)

    expect(droplet).toContain(
      'M12 3c-4 4-6 7-6 10a6 6 0 0 0 12 0c0-3-2-6-6-10Z',
    )
    expect(bottle).toBe(droplet)
  })
})

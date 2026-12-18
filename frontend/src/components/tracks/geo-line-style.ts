/**
 * Оформление линейных типов «Троп» (19.12.2026).
 *
 * Цвет линии по-прежнему приходит из `geo_types.color`: миграция 148
 * перекрасила дороги в тёмно-серый, тропы — в коричневый, «Лыжню» — в
 * серый (это цвет внутренней линии). Здесь только то, чего в справочнике
 * нет: толщина, пунктир и белая обводка-казинг. Неизвестный тип получает
 * прежнюю толщину 4 и сплошную линию.
 */
export interface GeoLineStyle {
  weight: number
  /** SVG-строка `stroke-dasharray`; пусто — сплошная. */
  dashArray?: string
  /** Круглые концы нужны точкам, у пунктира дороги — плоские. */
  lineCap?: 'round' | 'butt' | 'square'
  /** Внешняя обводка под основной линией (казинг «Лыжни»). */
  casing?: {
    color: string
    weight: number
  }
}

const DEFAULT_LINE_STYLE: GeoLineStyle = { weight: 4 }

const GEO_LINE_STYLES: Readonly<Record<string, GeoLineStyle>> = {
  // Дорога и заросшая дорога — тёмно-серые, толщина 6; заросшая пунктиром.
  road: { weight: 6 },
  overgrown_road: {
    weight: 6,
    dashArray: '12 8',
    lineCap: 'butt',
  },
  // Тропы — коричневые, толщина прежняя 4; «Тропка» точками.
  packed_trail: { weight: 4 },
  trail: {
    weight: 4,
    dashArray: '0.1 8',
    lineCap: 'round',
  },
  ecotrail: { weight: 4 },
  // «Лыжня»: белая внешняя 6 под серой внутренней 4 (цвет из справочника).
  ski_track: {
    weight: 4,
    casing: { color: '#ffffff', weight: 6 },
  },
}

export function geoLineStyle(code: string): GeoLineStyle {
  return GEO_LINE_STYLES[code] ?? DEFAULT_LINE_STYLE
}

/**
 * Иконки точечных типов «Троп» (16.12.2026).
 *
 * Leaflet не имеет тематических иконок, поэтому рисуем свои SVG в стиле
 * Tabler (24×24, stroke currentColor, толщина 2). Соответствие — по полю
 * `geo_types.icon`: `home` — изба, `tent` — стоянка, `droplet` — источник,
 * `waves` — брод, `bridge` — мост. Для неизвестного или пустого имени
 * карта оставляет прежний цветной кружок.
 */
export const GEO_POINT_ICON_SVG: Readonly<Record<string, string>> = {
  // Изба: крыша и сруб с дверью.
  home: '<path d="M3 11l9-7 9 7"/><path d="M5 10v9h14v-9"/><path d="M10 19v-5h4v5"/>',
  // Стоянка: палатка с входом.
  tent: '<path d="M12 4 2.5 19h19L12 4Z"/><path d="M12 11l3.2 8H8.8L12 11Z"/>',
  // Источник: капля.
  droplet:
    '<path d="M12 3s6 6.6 6 10.6a6 6 0 0 1-12 0C6 9.6 12 3 12 3Z"/><path d="M9.5 14.5a2.5 2.5 0 0 0 2.5 2.5"/>',
  // Брод: две волны.
  waves:
    '<path d="M3 9c2-2 4-2 6 0s4 2 6 0 4-2 6 0"/><path d="M3 16c2-2 4-2 6 0s4 2 6 0 4-2 6 0"/>',
  // Мост: дуга и опоры.
  bridge:
    '<path d="M3 16c3-6 15-6 18 0"/><path d="M3 12h18"/><path d="M7 12v5M12 10v7M17 12v5"/>',
}

/** Синонимы из справочника типов, чтобы не зависеть от одной записи. */
const ICON_ALIASES: Readonly<Record<string, string>> = {
  hut: 'home',
  camp: 'tent',
  camping: 'tent',
  spring: 'droplet',
  ford: 'waves',
  bridge: 'bridge',
  cabin: 'home',
}

function resolveKey(icon: string): string | null {
  const key = icon.trim().toLowerCase()
  if (key === '') return null
  const resolved = ICON_ALIASES[key] ?? key
  return resolved in GEO_POINT_ICON_SVG ? resolved : null
}

/** Безопасный цвет для inline-стиля: только `#rgb`/`#rrggbb`. */
function safeColor(color: string): string {
  return /^#[0-9a-f]{3,8}$/i.test(color.trim()) ? color.trim() : '#2563eb'
}

/**
 * HTML для `L.divIcon`: белый кружок с цветной обводкой и SVG типа.
 * `null` — иконку не нашли, карта рисует прежний цветной кружок.
 */
export function geoPointIconHtml(icon: string, color: string): string | null {
  const key = resolveKey(icon)
  if (key === null) return null
  const stroke = safeColor(color)
  const svg =
    `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" ` +
    `stroke="currentColor" stroke-width="2" stroke-linecap="round" ` +
    `stroke-linejoin="round" aria-hidden="true">${GEO_POINT_ICON_SVG[key]}</svg>`
  return (
    `<div style="display:flex;align-items:center;justify-content:center;` +
    `width:32px;height:32px;border-radius:9999px;background:#ffffff;` +
    `border:2px solid ${stroke};color:${stroke};box-shadow:0 1px 3px rgba(0,0,0,.35)">` +
    `${svg}</div>`
  )
}

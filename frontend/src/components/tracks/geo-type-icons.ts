/**
 * Иконки точечных типов «Троп» (16.12.2026; заказанный набор — 17.12.2026;
 * мост со скрина и капля источника — 18.12.2026).
 *
 * Leaflet не имеет тематических иконок, поэтому рисуем свои SVG в стиле
 * Tabler (24×24, stroke currentColor, толщина 2). Соответствие — по полю
 * `geo_types.icon`: `tent` — стоянка, `bridge` — мост, `waves` — брод,
 * `home` — изба, `droplet` — источник, `barrier` — кордон, `question` —
 * загадка. Для неизвестного или пустого имени карта оставляет прежний
 * цветной кружок.
 *
 * Одни и те же SVG использует и карта (`geoPointIconHtml`), и фильтр
 * (`geoPointIconSvg`), чтобы значок типа не менялся от места показа.
 */
export const GEO_POINT_ICON_SVG: Readonly<Record<string, string>> = {
  // Изба: крыша и сруб с дверью.
  home: '<path d="M3 11l9-7 9 7"/><path d="M5 10v9h14v-9"/><path d="M10 19v-5h4v5"/>',
  // Стоянка: палатка с входом.
  tent: '<path d="M12 4 2.5 19h19L12 4Z"/><path d="M12 11l3.2 8H8.8L12 11Z"/>',
  // Источник: капля. Бутылку из набора 17.12.2026 владелец попросил
  // заменить обратно каплей; прежнее имя `bottle` осталось синонимом.
  droplet:
    '<path d="M12 3c-4 4-6 7-6 10a6 6 0 0 0 12 0c0-3-2-6-6-10Z"/>',
  // Брод: две волны.
  waves:
    '<path d="M3 9c2-2 4-2 6 0s4 2 6 0 4-2 6 0"/><path d="M3 16c2-2 4-2 6 0s4 2 6 0 4-2 6 0"/>',
  // Мост: две расходящиеся линии со скрина владельца (18.12.2026) —
  // верхняя раскрыта вверх, нижняя вниз; полки уже внешнего размаха,
  // как на картинке, и на 18 px не сливаются в одну.
  bridge:
    '<path d="M3 5l3 4h12l3-4"/><path d="M3 19l3-4h12l3 4"/>',
  // Кордон: шлагбаум с полосатой перекладиной.
  barrier:
    '<path d="M5 20V4"/><path d="M5 8h15"/><path d="M8 8v4M12 8v4M16 8v4"/><path d="M3 20h5"/>',
  // Загадка: вопросительный знак в круге.
  question:
    '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.2a2.5 2.5 0 1 1 3.8 2.1c-.8.5-1.3 1-1.3 1.9"/><circle cx="12" cy="17" r=".7" fill="currentColor" stroke="none"/>',
}

/** Синонимы из справочника типов, чтобы не зависеть от одной записи. */
const ICON_ALIASES: Readonly<Record<string, string>> = {
  hut: 'home',
  camp: 'tent',
  camping: 'tent',
  spring: 'droplet',
  droplet: 'droplet',
  source: 'droplet',
  bottle: 'droplet',
  ford: 'waves',
  bridge: 'bridge',
  cabin: 'home',
  cordon: 'barrier',
  gate: 'barrier',
  riddle: 'question',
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
 * SVG-иконка типа без подложки — для фильтра и других плотных списков.
 * `null` — иконку не нашли, показываем прежний цветной кружок.
 */
export function geoPointIconSvg(
  icon: string,
  color: string,
  size = 18,
): string | null {
  const key = resolveKey(icon)
  if (key === null) return null
  const stroke = safeColor(color)
  return (
    `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" ` +
    `stroke="${stroke}" stroke-width="2" stroke-linecap="round" ` +
    `stroke-linejoin="round" aria-hidden="true">${GEO_POINT_ICON_SVG[key]}</svg>`
  )
}

/**
 * HTML для `L.divIcon`: белый кружок с цветной обводкой и SVG типа.
 * `null` — иконку не нашли, карта рисует прежний цветной кружок.
 */
export function geoPointIconHtml(icon: string, color: string): string | null {
  const svg = geoPointIconSvg(icon, color)
  if (svg === null) return null
  const stroke = safeColor(color)
  return (
    `<div style="display:flex;align-items:center;justify-content:center;` +
    `width:32px;height:32px;border-radius:9999px;background:#ffffff;` +
    `border:2px solid ${stroke};color:${stroke};box-shadow:0 1px 3px rgba(0,0,0,.35)">` +
    `${svg}</div>`
  )
}

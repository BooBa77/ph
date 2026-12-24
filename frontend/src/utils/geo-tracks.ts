import type { GeoType } from '@/types/geo'

/** Код линейного типа «Лыжня»: к нему применяется сезонный фильтр. */
export const SKI_TYPE_CODE = 'ski_track'

/** Линейные типы, которые приходят из других разделов и не создаются треком. */
export const NON_CREATABLE_LINE_TYPE_CODES = ['route', 'trip']

/**
 * Точечные типы, которые не предлагаются в форме точки.
 * «Развилка» (fork) — служебный объект трека (`geo_track_forks`), а не
 * самостоятельная точка: даже если такой тип появится в справочнике,
 * выбирать его для новой точки нельзя.
 */
export const NON_CREATABLE_POINT_TYPE_CODES = ['fork']

/**
 * Дата в Иркутске (UTC+8): месяц и день нужны для сезонных значений
 * по умолчанию. Intl, а не часы браузера — часовой пояс пользователя
 * может быть любым.
 */
function irkutskMonthDay(date: Date): { month: number; day: number } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Irkutsk',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date)
  const pick = (type: 'month' | 'day'): number =>
    Number(parts.find((item) => item.type === type)?.value ?? '0')
  return { month: pick('month'), day: pick('day') }
}

/** Межсезонье «Лыжни»: с 1 июня по 7 ноября включительно (Иркутск). */
export function isSkiOffSeason(date: Date = new Date()): boolean {
  const { month, day } = irkutskMonthDay(date)
  return month >= 6 && month <= 10
    ? true
    : month === 11 && day <= 7
}

/**
 * Типы по умолчанию, если сохранённого состояния нет: отмечены все,
 * кроме «Лыжни» в межсезонье 01.06–07.11 включительно.
 */
export function defaultSelectedTypeCodes(
  types: GeoType[],
  now: Date = new Date(),
): string[] {
  const skiOff = isSkiOffSeason(now)
  return types
    .filter((type) => !(skiOff && type.code === SKI_TYPE_CODE))
    .map((type) => type.code)
}

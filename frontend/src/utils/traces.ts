import type { PublicTraceObject } from '@/api/users'

/**
 * Текст «Следов» (05.12.2026).
 *
 * Заказчик задал формат дословно: «Мунку-Сардык (12.06.2012)»,
 * «Мунку-Сардык (июль 2012)», «Мунку-Сардык (12.06.2026 - 15.06.2026)».
 * Дата в скобках — необязательная: у ручной отметки человек может не помнить
 * ничего, и тогда остаётся одно имя.
 *
 * Здесь нет Vue и запросов: чистая функция, как `tripDisplay.ts`. Даты
 * считаются по местному времени — так же, как их показывает карточка похода
 * (`formatTripDate`), иначе один и тот же поход был бы в двух местах
 * разными днями.
 */

const MONTHS = [
  'январь',
  'февраль',
  'март',
  'апрель',
  'май',
  'июнь',
  'июль',
  'август',
  'сентябрь',
  'октябрь',
  'ноябрь',
  'декабрь',
]

function pad(value: number): string {
  return String(value).padStart(2, '0')
}

/** «12.06.2026» — цифрами и с ведущими нулями, как просил заказчик. */
function numericDate(iso: string): string {
  const date = new Date(iso)
  return `${pad(date.getDate())}.${pad(date.getMonth() + 1)}.${date.getFullYear()}`
}

/**
 * Дата посещения в скобках. Пустая строка — даты нет.
 *
 * Поход: диапазон начала и конца, один день — одна дата. Ручная отметка:
 * полная дата, «июль 2012» или только год; месяц вне 1…12 считаем
 * недописанным и не выдумываем название.
 */
export function traceDateText(object: PublicTraceObject): string {
  if (object.source === 'trip') {
    if (object.startsAt === null) return ''

    const start = numericDate(object.startsAt)
    if (object.endsAt === null) return start

    const end = numericDate(object.endsAt)
    return end === start ? start : `${start} - ${end}`
  }

  if (object.visitYear === null) return ''
  if (object.visitMonth === null || object.visitMonth < 1 || object.visitMonth > 12) {
    return String(object.visitYear)
  }

  const month = MONTHS[object.visitMonth - 1] ?? ''
  if (object.visitDay === null) return `${month} ${object.visitYear}`

  return `${pad(object.visitDay)}.${pad(object.visitMonth)}.${object.visitYear}`
}

/** Строка ссылки: имя и, если есть, дата в скобках. */
export function traceText(object: PublicTraceObject): string {
  const date = traceDateText(object)
  return date === '' ? object.name : `${object.name} (${date})`
}

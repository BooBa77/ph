import type { LocationQuery } from 'vue-router'

import {
  TRIP_FILTER_DATE_PRESETS,
  TRIP_FILTER_STATUSES,
  type Trip,
  type TripFilterDate,
  type TripFilterDatePreset,
  type TripFilterStatus,
  type TripFilterValues,
  type TripListQuery,
  type TripWhen,
} from '@/types/trips'
import { tripDatesText } from '@/utils/tripDisplay'

/**
 * Преобразования шаблона фильтра: значения ↔ параметры запроса ленты.
 *
 * Одна пара функций на всю страницу «Анонсы» и панель предпросмотра:
 * обе обязаны собирать **один и тот же** запрос, иначе предпросмотр
 * показывал бы не то, что окажется в ленте под ним.
 */

/** Пустой фильтр: все свойства «любые». */
export function emptyFilterValues(): TripFilterValues {
  return {
    isCommercial: null,
    isOfficial: null,
    openParticipation: null,
    hasOvernight: null,
    activityTypeIds: [],
    goalObjectIds: [],
    statuses: [],
    dates: [],
    interestingUserIds: [],
    excludedUserIds: [],
  }
}

/** Копия значений: шаблон в сторе не должен меняться через ссылку. */
export function cloneFilterValues(values: TripFilterValues): TripFilterValues {
  return {
    ...values,
    activityTypeIds: [...values.activityTypeIds],
    goalObjectIds: [...values.goalObjectIds],
    statuses: [...values.statuses],
    dates: values.dates.map((date) => ({ ...date })),
    interestingUserIds: [...values.interestingUserIds],
    excludedUserIds: [...values.excludedUserIds],
  }
}

/**
 * Отпечаток значений для сравнения «изменён / не изменён».
 *
 * Массивы сортируются: порядок, в котором человек выбирал чипсы, не делает
 * шаблон другим. Даты сравниваются своими кодами (`weekend` или
 * `2027-07-01..2027-07-08`), а не объектами.
 */
export function filterValuesKey(values: TripFilterValues): string {
  const dates = values.dates
    .map((date) => (date.kind === 'range' ? `${date.from}..${date.to}` : date.kind))
    .sort()

  return JSON.stringify({
    isCommercial: values.isCommercial,
    isOfficial: values.isOfficial,
    openParticipation: values.openParticipation,
    hasOvernight: values.hasOvernight,
    activityTypeIds: [...values.activityTypeIds].sort((a, b) => a - b),
    goalObjectIds: [...values.goalObjectIds].sort(),
    statuses: [...values.statuses].sort(),
    dates,
    interestingUserIds: [...values.interestingUserIds].sort(),
    excludedUserIds: [...values.excludedUserIds].sort(),
  })
}

/** Есть ли в фильтре хоть одно условие (пустой фильтр показывает всё). */
export function hasFilterValues(values: TripFilterValues): boolean {
  return filterValuesKey(values) !== filterValuesKey(emptyFilterValues())
}

/**
 * Строка похода в предпросмотре редактора и в секции «по шаблону».
 *
 * Одна функция на два места: строка «даты · цель · организатор» должна
 * читаться одинаково там, где человек только подбирает фильтр, и там, где
 * он смотрит уведомление о нём. Разойдясь, они показали бы два разных
 * описания одного похода.
 */
export function filterTripLine(trip: Trip): string {
  const parts = [tripDatesText(trip), trip.goalObject?.name ?? 'Без цели']
  if (trip.organizerName) parts.push(trip.organizerName)

  return parts.filter(Boolean).join(' · ')
}

/**
 * Вторая строка похода в узкой секции колонки: «даты · организатор».
 *
 * Там, где 352 px, одна строка «даты · цель · организатор» обрезается
 * на середине названия цели, а цель — главное, по чему человек узнаёт
 * поход. Поэтому в секции цель стоит своей строкой, а даты и автор — под
 * ней мелким текстом.
 */
export function filterTripMeta(trip: Trip): string {
  return [tripDatesText(trip), trip.organizerName ?? '']
    .filter(Boolean)
    .join(' · ')
}

/** Шаблон → параметры запроса ленты. */
export function valuesToTripQuery(values: TripFilterValues): TripListQuery {
  const presetKinds: TripWhen[] = values.dates
    .filter((date): date is { kind: TripFilterDatePreset } => date.kind !== 'range')
    .map((date) => date.kind)

  const ranges = values.dates
    .filter((date): date is Extract<TripFilterDate, { kind: 'range' }> => date.kind === 'range')
    .map((date) => `${date.from}..${date.to}`)

  return {
    mine: false,
    // «Анонсы», предпросмотр редактора и секции «по шаблону» в колонке
    // живут одним запросом, поэтому порядок задаётся здесь, а не в трёх
    // местах: свежая правка свойств, наблюдаемых фильтрами, — наверху
    // (заказчик, 30.11.2026). «Мои походы» сюда не ходят и остаются
    // по ближайшим датам.
    sort: 'edited',
    isCommercial: values.isCommercial ?? undefined,
    isOfficial: values.isOfficial ?? undefined,
    openParticipation: values.openParticipation ?? undefined,
    hasOvernight: values.hasOvernight ?? undefined,
    activityTypeIds: values.activityTypeIds.length > 0 ? values.activityTypeIds : undefined,
    goalObjectIds: values.goalObjectIds.length > 0 ? values.goalObjectIds : undefined,
    statuses: values.statuses.length > 0 ? values.statuses : undefined,
    when: presetKinds.length > 0 ? presetKinds : undefined,
    range: ranges.length > 0 ? ranges : undefined,
    interestingUserIds:
      values.interestingUserIds.length > 0 ? values.interestingUserIds : undefined,
    excludedUserIds:
      values.excludedUserIds.length > 0 ? values.excludedUserIds : undefined,
  }
}

/** Значение из адреса всегда массивом: `?when=a&when=b` или `?when=a`. */
function queryArray(query: LocationQuery, key: string): string[] {
  const raw = query[key]
  if (raw === undefined || raw === null) return []

  const items = Array.isArray(raw) ? raw : [raw]
  return items.filter((item): item is string => typeof item === 'string')
}

function queryBoolean(query: LocationQuery, key: string): boolean | null {
  const values = queryArray(query, key)
  const raw = values[0]

  if (raw === 'true') return true
  if (raw === 'false') return false
  return null
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

/**
 * Параметры ленты → значения фильтра.
 *
 * Мусор в адресе **не применяется**, а не ломает страницу: `?when=когда-то`
 * это ссылка с опечаткой, и она должна открывать ленту, а не ошибку.
 * Это то же правило, что было у фильтров в адресе раньше.
 */
export function valuesFromQuery(query: LocationQuery): TripFilterValues {
  const values = emptyFilterValues()

  const statuses = queryArray(query, 'statuses')
    .concat(queryArray(query, 'status'))
    .filter((status): status is TripFilterStatus =>
      (TRIP_FILTER_STATUSES as readonly string[]).includes(status),
    )
  values.statuses = [...new Set(statuses)]

  const presets = queryArray(query, 'when').filter((kind): kind is TripFilterDatePreset =>
    (TRIP_FILTER_DATE_PRESETS as readonly string[]).includes(kind),
  )

  const ranges: TripFilterDate[] = queryArray(query, 'range').flatMap((text) => {
    const [from, to] = text.split('..')
    if (typeof from !== 'string' || typeof to !== 'string') return []
    if (!DATE_RE.test(from) || !DATE_RE.test(to)) return []
    return [{ kind: 'range' as const, from, to }]
  })

  values.dates = [
    ...presets.map((kind) => ({ kind })),
    ...ranges,
  ]

  const activityTypeIds = queryArray(query, 'activityTypeIds')
    .map((item) => Number(item))
    .filter((item) => Number.isSafeInteger(item) && item > 0)
  values.activityTypeIds = [...new Set(activityTypeIds)]

  // Старый одиночный `activityTypeId` — ради ссылок, сохранённых до шаблонов.
  const singleType = Number(queryArray(query, 'activityTypeId')[0])
  if (Number.isSafeInteger(singleType) && singleType > 0) {
    values.activityTypeIds = [...new Set([...values.activityTypeIds, singleType])]
  }

  values.goalObjectIds = [
    ...new Set([
      ...queryArray(query, 'goalObjectIds').filter((id) => /^\d+$/.test(id)),
      ...queryArray(query, 'objectId').filter((id) => /^\d+$/.test(id)),
    ]),
  ]

  values.interestingUserIds = [...new Set(queryArray(query, 'interestingUserIds'))]
  values.excludedUserIds = [...new Set(queryArray(query, 'excludedUserIds'))]

  values.isCommercial = queryBoolean(query, 'isCommercial')
  values.isOfficial = queryBoolean(query, 'isOfficial')
  values.openParticipation = queryBoolean(query, 'openParticipation')
  values.hasOvernight = queryBoolean(query, 'hasOvernight')

  return values
}

/**
 * Значения → объект адреса. Обратная к `valuesFromQuery`, без пустых
 * ключей: адрес «чистый», и ссылку не стыдно отправить.
 */
export function queryFromValues(
  values: TripFilterValues,
  filterId: string | null,
): Record<string, string | string[]> {
  const query: Record<string, string | string[]> = {}

  if (values.isCommercial !== null) query.isCommercial = String(values.isCommercial)
  if (values.isOfficial !== null) query.isOfficial = String(values.isOfficial)
  if (values.openParticipation !== null) {
    query.openParticipation = String(values.openParticipation)
  }
  if (values.hasOvernight !== null) query.hasOvernight = String(values.hasOvernight)
  if (values.activityTypeIds.length > 0) {
    query.activityTypeIds = values.activityTypeIds.map(String)
  }
  if (values.goalObjectIds.length > 0) query.goalObjectIds = values.goalObjectIds
  if (values.statuses.length > 0) query.statuses = values.statuses

  const presets = values.dates
    .filter((date): date is { kind: TripFilterDatePreset } => date.kind !== 'range')
    .map((date) => date.kind)
  if (presets.length > 0) query.when = presets

  const ranges = values.dates
    .filter((date): date is Extract<TripFilterDate, { kind: 'range' }> => date.kind === 'range')
    .map((date) => `${date.from}..${date.to}`)
  if (ranges.length > 0) query.range = ranges

  if (values.interestingUserIds.length > 0) {
    query.interestingUserIds = values.interestingUserIds
  }
  if (values.excludedUserIds.length > 0) {
    query.excludedUserIds = values.excludedUserIds
  }
  if (filterId) query.filter = filterId

  return query
}

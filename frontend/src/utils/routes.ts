import {
  ROUTE_DAYS_MAX,
  ROUTE_DESCRIPTION_MAX,
  ROUTE_NAME_MAX,
  type RouteFormState,
  type RouteListSort,
  type RoutePace,
  type RouteSeason,
} from '@/types/routes'
import {
  TRACK_MOVEMENT_LABELS,
  type TrackMovementType,
} from '@/types/tracks'
import { objectToken, type MentionNames } from '@/utils/markdown'

/**
 * Чистая логика «Маршрутов».
 *
 * Список, фильтр и форма собирают запросы и проверяют ввод здесь, а не в
 * компонентах: это легко проверить без браузера и трудно случайно разойтись
 * между экраном списка, формой и тестами.
 */
export interface RouteFilterState {
  movementTypes: TrackMovementType[]
  daysMin: number | null
  daysMax: number | null
  paces: RoutePace[]
  seasons: RouteSeason[]
  visitedBy: string[]
  sort: RouteListSort
}

export interface RouteListQuery extends RouteFilterState {
  limit?: number
  offset?: number
}

/** Новый набор фильтров: пустой, сначала по рейтингу. */
export function defaultRouteFilters(): RouteFilterState {
  return {
    movementTypes: [],
    daysMin: null,
    daysMax: null,
    paces: [],
    seasons: [],
    visitedBy: [],
    sort: 'rating',
  }
}

/** Копия фильтров для черновика панели: массивы не должны делить ссылку. */
export function cloneRouteFilters(filters: RouteFilterState): RouteFilterState {
  return {
    movementTypes: [...filters.movementTypes],
    daysMin: filters.daysMin,
    daysMax: filters.daysMax,
    paces: [...filters.paces],
    seasons: [...filters.seasons],
    visitedBy: [...filters.visitedBy],
    sort: filters.sort,
  }
}

/**
 * Строка запроса `GET /api/routes`.
 *
 * Повторяемые параметры (`movementType`, `pace`, `season`, `visitedBy`)
 * отправляются отдельными парами, как их ждёт `RouteListQueryDto`. Пустые
 * фильтры не попадают в адрес вовсе — пустой запрос значит «все маршруты».
 */
export function buildRouteListQuery(
  params: Partial<RouteListQuery>,
): string {
  const query = new URLSearchParams()

  for (const type of params.movementTypes ?? []) query.append('movementType', type)
  if (params.daysMin !== null && params.daysMin !== undefined) {
    query.set('daysMin', String(params.daysMin))
  }
  if (params.daysMax !== null && params.daysMax !== undefined) {
    query.set('daysMax', String(params.daysMax))
  }
  for (const pace of params.paces ?? []) query.append('pace', pace)
  for (const season of params.seasons ?? []) query.append('season', season)
  for (const personId of params.visitedBy ?? []) {
    query.append('visitedBy', personId)
  }
  if (params.sort !== undefined) query.set('sort', params.sort)
  if (params.limit !== undefined) query.set('limit', String(params.limit))
  if (params.offset !== undefined && params.offset > 0) {
    query.set('offset', String(params.offset))
  }

  return query.toString()
}

/**
 * Сколько групп фильтра заполнено — для подписи свёрнутой секции.
 *
 * Сортировка сюда не входит: это не фильтр, а порядок списка. Диапазон дней
 * считается одной группой, даже если заданы и минимум, и максимум.
 */
export function activeRouteFilterCount(filters: RouteFilterState): number {
  let count = 0
  if (filters.movementTypes.length > 0) count += 1
  if (filters.daysMin !== null || filters.daysMax !== null) count += 1
  if (filters.paces.length > 0) count += 1
  if (filters.seasons.length > 0) count += 1
  if (filters.visitedBy.length > 0) count += 1
  return count
}

export function routeMovementLabels(types: TrackMovementType[]): string[] {
  return types.map((type) => TRACK_MOVEMENT_LABELS[type])
}

/** Русское склонение по числу: 1 день, 2 дня, 5 дней. */
function plural(count: number, forms: [string, string, string]): string {
  const mod10 = Math.abs(count) % 10
  const mod100 = Math.abs(count) % 100
  if (mod10 === 1 && mod100 !== 11) return forms[0]
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return forms[1]
  return forms[2]
}

/** «3 ходовых дня» — подпись числа дней на карточке. */
export function routeDaysLabel(days: number): string {
  return `${days} ${plural(days, ['ходовой день', 'ходовых дня', 'ходовых дней'])}`
}

/** «2 прохождения» — для счётчика посещаемости. */
export function routeVisitsLabel(count: number): string {
  return `${count} ${plural(count, ['прохождение', 'прохождения', 'прохождений'])}`
}

/** «2 человека» — для числа уникальных посетителей. */
export function routeVisitorsLabel(count: number): string {
  return `${count} ${plural(count, ['человек', 'человека', 'человек'])}`
}

/**
 * Короткий текст описания для карточки списка.
 *
 * Маркдаун снимается, а токены объектов становятся именами из справочника:
 * раньше здесь подставлялось «объект N», и в списке маршрутов один и тот
 * же `[[object:716]]` читался как «объект 716», хотя на карточке маршрута
 * он уже был «Витязь». Имена приходят одной картой на всю страницу списка
 * (`listObjectsByIds`), а неизвестный id по-прежнему даёт «объект N».
 */
export function plainRouteDescription(
  description: string,
  names: MentionNames = {},
  maxLength = 180,
): string {
  const text = description
    .replace(/\[\[object:(\d+)\]\]/g, (_match, id: string) => {
      return names[objectToken(id)] ?? `объект ${id}`
    })
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^\s*[-*+]\s+/gm, '')
    .replace(/(\*\*|__|~~|`|[*_>#])/g, '')
    .replace(/\s+/g, ' ')
    .trim()

  if (text.length <= maxLength) return text
  return `${text.slice(0, maxLength - 1).trimEnd()}…`
}

/** Следующий голос по клику: повторный клик по своему голосу снимает его. */
export function nextRouteVote(
  current: 1 | -1 | null,
  clicked: 1 | -1,
): 1 | -1 | null {
  return current === clicked ? null : clicked
}

export interface RouteFormErrors {
  name?: string
  description?: string
  movementTypes?: string
  daysCount?: string
  pace?: string
  season?: string
}

const PACES: RoutePace[] = ['below_average', 'average', 'above_average']
const SEASONS: RouteSeason[] = ['summer', 'winter', 'all_year']

/**
 * Проверка формы до запроса.
 *
 * Возвращает ошибки по полям, чтобы подсветить именно то, что не так.
 * Сервер всё равно проверит то же самое — это ранний ответ человеку, а не
 * замена серверной валидации.
 */
export function validateRouteForm(form: RouteFormState): RouteFormErrors {
  const errors: RouteFormErrors = {}

  const name = form.name.trim()
  if (name.length === 0) errors.name = 'Укажи название маршрута'
  else if (name.length > ROUTE_NAME_MAX) {
    errors.name = `Название — не длиннее ${ROUTE_NAME_MAX} символов`
  }

  if (form.description.length > ROUTE_DESCRIPTION_MAX) {
    errors.description = `Описание — не длиннее ${ROUTE_DESCRIPTION_MAX} символов`
  }

  if (form.movementTypes.length === 0) {
    errors.movementTypes = 'Выбери хотя бы один тип движения'
  }

  const daysRaw = String(form.daysCount).trim()
  const days = Number(daysRaw)
  if (
    daysRaw === '' ||
    !Number.isInteger(days) ||
    days < 1 ||
    days > ROUTE_DAYS_MAX
  ) {
    errors.daysCount = `Число ходовых дней — от 1 до ${ROUTE_DAYS_MAX}`
  }

  if (!PACES.includes(form.pace)) errors.pace = 'Выбери темп движения'
  if (!SEASONS.includes(form.season)) errors.season = 'Выбери сезон'

  return errors
}

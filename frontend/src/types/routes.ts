import type { TrackMovementType } from '@/types/tracks'

/**
 * «Маршруты» (21.12.2026).
 *
 * Контракт повторяет `RouteDto` бэкенда: список и карточка приходят одной
 * формой, права смотрящего и счётчики уже посчитаны сервером. Типы движения
 * свои не заводим — это те же шесть кодов, что у треков похода, но у
 * маршрута их может быть несколько.
 */
export type RoutePace = 'below_average' | 'average' | 'above_average'
export type RouteSeason = 'summer' | 'winter' | 'all_year'
export type RouteListSort = 'rating' | 'visits'

/** Пределы полей — те же, что проверяет `route.dto.ts` на бэкенде. */
export const ROUTE_NAME_MAX = 200
export const ROUTE_DESCRIPTION_MAX = 20000
export const ROUTE_DAYS_MAX = 365
export const ROUTE_TRACK_NAME_MAX = 120
export const ROUTE_TRACK_DESCRIPTION_MAX = 5000

export const ROUTE_PACE_LABELS: Record<RoutePace, string> = {
  below_average: 'ниже среднего',
  average: 'средний',
  above_average: 'выше среднего',
}

export const ROUTE_SEASON_LABELS: Record<RouteSeason, string> = {
  summer: 'лето',
  winter: 'зима',
  all_year: 'круглогодично',
}

export const ROUTE_SORT_LABELS: Record<RouteListSort, string> = {
  rating: 'по рейтингу',
  visits: 'по посещаемости',
}

export const ROUTE_PACE_OPTIONS = (
  Object.keys(ROUTE_PACE_LABELS) as RoutePace[]
).map((value) => ({ value, label: ROUTE_PACE_LABELS[value] }))

export const ROUTE_SEASON_OPTIONS = (
  Object.keys(ROUTE_SEASON_LABELS) as RouteSeason[]
).map((value) => ({ value, label: ROUTE_SEASON_LABELS[value] }))

export const ROUTE_SORT_OPTIONS = (
  Object.keys(ROUTE_SORT_LABELS) as RouteListSort[]
).map((value) => ({ value, label: ROUTE_SORT_LABELS[value] }))

export interface RouteAuthor {
  id: string
  displayName: string
  avatarUrl: string | null
}

export interface RouteDto {
  id: string
  /** Id объекта-зеркала: на него ссылается цель похода по маршруту. */
  objectId: string
  name: string
  /** Markdown с токенами `[[object:N]]`. */
  description: string
  daysCount: number
  pace: RoutePace
  season: RouteSeason
  /** Флаг «с палатками»: ночёвки на маршруте в палатках. */
  hasTents: boolean
  /** Типы движения по алфавиту — порядок задаёт сервер. */
  movementTypes: TrackMovementType[]
  author: RouteAuthor
  /** Сумма голосов +1/−1. */
  rating: number
  /** Сколько лайков у описания маршрута. */
  likes: number
  /** Сколько дизлайков у описания маршрута. */
  dislikes: number
  myVote: 1 | -1 | null
  /** Автор свой маршрут не оценивает. */
  canVote: boolean
  visitsCount: number
  visitorsCount: number
  tracksCount: number
  createdAt: string
  updatedAt: string
  canEdit: boolean
  viewerVisited: boolean
  viewerManual: boolean
  canMarkVisited: boolean
}

export interface RouteListDto {
  routes: RouteDto[]
  total: number
}

/** Тело создания маршрута. Правка шлёт те же поля. */
export interface RouteFormPayload {
  name: string
  description: string
  movementTypes: TrackMovementType[]
  daysCount: number
  pace: RoutePace
  season: RouteSeason
  hasTents: boolean
}

/** Состояние формы до проверки: поле числа дней может отдать строку или число. */
export interface RouteFormState {
  name: string
  description: string
  movementTypes: TrackMovementType[]
  daysCount: string | number
  pace: RoutePace
  season: RouteSeason
  hasTents: boolean
}

export interface RouteRatingDto {
  rating: number
  likes: number
  dislikes: number
  myVote: 1 | -1 | null
  canVote: boolean
}

export interface RouteVisitorDto {
  id: string
  displayName: string
  avatarUrl: string | null
  visitsCount: number
  source: 'project' | 'manual'
  canCancel: boolean
}

export interface RouteVisitsDto {
  items: RouteVisitorDto[]
  visitsTotal: number
  visitorsTotal: number
  viewerVisited: boolean
  viewerManual: boolean
  canMarkVisited: boolean
}

export interface RouteTrackDto {
  id: string
  name: string
  nakarteUrl: string
  movementType: TrackMovementType | null
  description: string | null
  author: RouteAuthor
  createdAt: string
  canManage: boolean
  hasGpx: boolean
}

export interface RouteTracksDto {
  routeId: string
  canAdd: boolean
  canManage: boolean
  mapUrl: string | null
  tracks: RouteTrackDto[]
}

export interface NewRouteTrack {
  name: string
  nakarteUrl: string
  movementType?: TrackMovementType
}

export interface RouteTrackPatch {
  name?: string
  movementType?: TrackMovementType | null
  description?: string | null
}

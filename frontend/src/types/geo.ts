/**
 * Гео-слой «Треки и маршруты» (15.12.2026).
 *
 * Объекты приходят с бэкенда GeoJSON-ом по bbox видимого окна. Это
 * отдельный слой, не связанный с существующим справочником «Объекты»
 * (`objects` с nature.baikal.ru): здесь типы задают вид геометрии и стиль.
 */
export type GeoGeometryKind = 'point' | 'line'

/** Сезон «Лыжни»: эта зима, прошлая или без ограничения. */
export type GeoSeason = 'current' | 'previous' | 'all'

export interface GeoType {
  code: string
  name: string
  geometryKind: GeoGeometryKind
  icon: string
  color: string
  sortOrder: number
}

export interface GeoBbox {
  minLon: number
  minLat: number
  maxLon: number
  maxLat: number
}

export interface GeoFeatureAuthor {
  id: string
  displayName: string
  avatarUrl: string | null
}

export interface GeoPhotoItem {
  id: string
  url: string
}

export interface GeoReviewAssignee {
  id: string
  displayName: string
  avatarUrl: string | null
}

/** Предложение фото в чате объекта (18.12.2026, шаг 6). */
export interface GeoPhotoProposal {
  id: string
  /** Адрес предложенного фото; обычному пользователю не отдаётся. */
  photoUrl: string | null
  /** Принять или отклонить может только Топограф. */
  canDecide: boolean
}

/** Сообщение чата трека (15.12.2026). */
export interface GeoMessage {
  id: string
  body: string
  createdAt: string
  author: GeoFeatureAuthor
  /** `user` — обычное сообщение, `system` — след правки утверждённого трека. */
  kind: 'user' | 'system'
  /** Предложение фото, если сообщение его завело; иначе `null`. */
  photoProposal?: GeoPhotoProposal | null
}

/** Состояние приёмки трека; `null` — объект вне приёмки (демо). */
export interface GeoReview {
  round: number
  dueAt: string | null
  approvedAt: string | null
  approvedBy: GeoReviewAssignee | null
  assignees: GeoReviewAssignee[]
}

/** Участник похода в карточке «Похода» в «Тропах» (18.12.2026, шаг 7). */
export interface GeoTripParticipant {
  id: string
  displayName: string
  avatarUrl: string | null
  isOrganizer: boolean
  isVirtual: boolean
}

/**
 * Свойства похода для типа «Поход» (18.12.2026, шаг 7).
 *
 * Read-only представление итогового трека завершённого похода: имя,
 * обложка, даты, состав. Ссылка на альманах строится из `id` похода
 * (`/trips/:id?tab=guest`), отдельного URL сервер не отдаёт.
 */
export interface GeoTripInfo {
  id: string
  name: string
  coverUrl: string | null
  startsAt: string | null
  endsAt: string | null
  participants: GeoTripParticipant[]
}

/**
 * Развилка на карте (25.12.2026, `GET /geo/forks`).
 *
 * Служебная точка линейного трека из `geo_track_forks`: на карте рисуется
 * значком «X в круге», а не обычной иконкой точечного типа.
 */
export interface GeoForkMarker {
  id: string
  trackId: string
  arms: 3 | 4 | 5 | 6
  lng: number
  lat: number
  description: string | null
  photoUrl: string | null
  createdAt: string
}

export interface GeoFeatureProperties {
  id: string
  name: string
  type: GeoType
  author: GeoFeatureAuthor
  createdAt: string
  updatedAt: string
  description: string | null
  /** Длина линии в метрах; у точки `null`. */
  lengthMeters: number | null
  photos: string[]
  photoItems: GeoPhotoItem[]
  review: GeoReview | null
  /** Свойства похода у типа «Поход»; у обычного гео-объекта `null`. */
  trip?: GeoTripInfo | null
}

export type GeoGeometry =
  | { type: 'Point'; coordinates: [number, number] }
  | { type: 'LineString'; coordinates: [number, number][] }
  | { type: 'MultiLineString'; coordinates: [number, number][][] }

export interface GeoFeature {
  type: 'Feature'
  id: string
  geometry: GeoGeometry
  properties: GeoFeatureProperties
}

export interface GeoFeatureCollection {
  type: 'FeatureCollection'
  features: GeoFeature[]
}

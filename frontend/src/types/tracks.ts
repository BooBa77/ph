/**
 * Треки похода (12.12.2026, решение заказчика 07.12.2026).
 *
 * У похода их несколько: пешая часть, сплав, только водная часть без
 * заброски. Трек — ссылка на nakarte.me; сам трек у нас не хранится.
 * Оставляемый автором похода трек считается одобренным, и только его
 * видят гости.
 */
export type TrackMovementType = 'walk' | 'raft' | 'bike' | 'ski' | 'car' | 'other'

/**
 * Фаза треков секции (14.12.2026): `planned` — до похода, `result` —
 * после завершения. Фазу задаёт сервер по состоянию похода.
 */
export type TrackPhase = 'planned' | 'result'

/** Подписи способа перемещения — те же, что в решении заказчика. */
export const TRACK_MOVEMENT_LABELS: Record<TrackMovementType, string> = {
  walk: 'пешком',
  raft: 'сплав',
  bike: 'велосипед',
  ski: 'лыжи',
  car: 'внедорожник',
  other: 'другое',
}

/** Варианты для выпадающего списка автора похода. */
export const TRACK_MOVEMENT_OPTIONS = (
  Object.keys(TRACK_MOVEMENT_LABELS) as TrackMovementType[]
).map((value) => ({ value, label: TRACK_MOVEMENT_LABELS[value] }))

export interface TripTrackAuthor {
  userId: string
  displayName: string
  avatarUrl: string | null
}

export interface TripTrack {
  id: string
  name: string
  /** Ссылка на карту nakarte.me, которую вставил участник. */
  nakarteUrl: string
  /** Способ перемещения; `null` — автор похода ещё не выбрал. */
  movementType: TrackMovementType | null
  /**
   * Объекты на треке токенами `[[object:N]]`, без свободного текста
   * (12.12.2026). `null` — объектов не указали.
   */
  description: string | null
  author: TripTrackAuthor
  createdAt: string
  /** `null` — трек на рассмотрении у автора похода. */
  approvedAt: string | null
  approvedBy: string | null
  /** Смотрящий — автор похода: принимает, ставит способ и удаляет. */
  canManage: boolean
  /** Смотрящий может указать объекты: автор трека или автор похода. */
  canEdit: boolean
  /**
   * GPX трека сохранён у нас (12.12.2026).
   *
   * `true` — можно скачать файл; карта по таким трекам строится из нашей
   * геометрии, и имена слоёв в nakarte будут наши.
   */
  hasGpx: boolean
}

/** Секция «Треки»: права смотрящего, карта и видимые строки. */
export interface TripTracks {
  tripId: string
  /** Планируемый поход показывает `planned`, завершённый — `result`. */
  phase: TrackPhase
  canAdd: boolean
  canManage: boolean
  /**
   * Подпись «как скачать трек» — только участникам планируемого похода
   * (14.12.2026). Сам GPX может скачать и гость.
   */
  showDownloadHint: boolean
  /** Ссылка nakarte со всеми принятыми треками; `null` — треков нет. */
  mapUrl: string | null
  tracks: TripTrack[]
}

/** Тело добавления: имя и ссылка, остальное ставит автор похода. */
export interface NewTripTrack {
  name: string
  nakarteUrl: string
}

/** Правка трека: `null` — убрать объекты / способ не выбран. */
export interface TripTrackPatch {
  description?: string | null
  movementType?: TrackMovementType | null
}

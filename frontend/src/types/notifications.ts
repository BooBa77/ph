/**
 * Уведомления правой панели (24.11.2026; секции по походам — 26.11.2026).
 *
 * **Уведомление — не сообщение.** Его заводит только система: у него есть
 * вид, заголовок, анонс, содержимое и свой набор кнопок. Личное сообщение
 * уведомлением не является, но новое сообщение в чате рождает карточку
 * «об этом чате» — поэтому у чатов в карточке есть `preview` и
 * `unreadCount`, а у денег и альманаха их нет.
 *
 * **Секция больше не поле карточки.** С 26.11.2026 сервер отдаёт готовые
 * `sections` по походам и `personal` отдельно; `section` у карточки удалён,
 * а панель ничего не вычисляет по `kind`. Куда положить карточку, решает
 * `tripId` и место в ответе.
 *
 * Имя `AppNotification`, а не `Notification`: в браузере `Notification` —
 * глобальный класс Web Notifications, и одноимённый импорт в компоненте
 * молча затенял бы его.
 */

/**
 * Виды, которые заводит сервер (§2.2 `topics/notifications.md`).
 *
 * Список совпадает с CHECK в базе (миграция 103): двадцать видов походов
 * и личный диалог. Серверные генераторы новых типов появятся в частях 3–4,
 * но тип известен уже сейчас — иначе следующая часть начиналась бы
 * с правки этого объединения и всех `Record` по нему.
 */
export type NotificationKind =
  | 'money_transfer'
  | 'trip_dates'
  | 'trip_cancelled'
  | 'trip_goal'
  | 'trip_route'
  | 'payment_request'
  | 'trip_deposit'
  | 'participant_joined'
  | 'participant_left'
  | 'participant_request'
  | 'trip_invite'
  | 'invite_declined'
  | 'transfer_seat'
  | 'transfer_lost'
  // «Трансфер: произошли изменения» — общая карточка раздела (10.12.2026).
  | 'transfer_changed'
  | 'tent_lost'
  | 'meals_layout'
  | 'meals_purchase'
  | 'role_assigned'
  | 'role_removed'
  | 'trip_expense'
  | 'almanac_created'
  | 'almanac_changed'
  | 'trip_chat'
  | 'direct_chat'
  // Приёмка треков «Треки и маршруты» (15.12.2026): проверка топографами,
  // чат и запросы удаления утверждённых треков.
  | 'geo_track_review'
  | 'geo_track_approved'
  | 'geo_track_rejected'
  | 'geo_track_delete_request'
  | 'geo_track_delete_requested'
  | 'geo_track_deleted'
  | 'geo_track_delete_declined'
  | 'geo_track_delete_expired'
  // «Просит обратить внимание» из чата трека (16.12.2026).
  | 'geo_track_attention'
  // Загадка разгадана: первое сообщение в чате загадки (18.12.2026).
  | 'geo_riddle_solved'
  // Флаг <!> на утверждённом объекте (18.12.2026).
  | 'geo_track_mismatch'
  // Автор набрал 38 км одобренных треков и стал топографом (18.12.2026).
  | 'geo_topographer_promoted'
  // Предложение нового фото объекта топографам (18.12.2026, шаг 6).
  | 'geo_photo_proposal'
  // Автор получил 38 дизлайков: вопрос членства админу (шаг 6).
  | 'geo_author_banned'

/** Одно сообщение в раскрытии карточки чата (1–3 штуки). */
export interface NotificationPreview {
  id: string
  body: string
  senderId: string | null
  senderName: string | null
  createdAt: string
}

/** Карточка панели — то, что отдаёт `GET /api/notifications`. */
export interface AppNotification {
  id: string
  kind: NotificationKind
  title: string
  /**
   * Анонс свёрнутой карточки (26.11.2026). Отдельный текст, а не начало
   * `body`: у половины новых видов анонс формулируется иначе. Клиент режет
   * его до 75 символов (`utils/notifications.ts`).
   */
  announce: string
  /** Содержимое раскрытой карточки — полный текст типа. */
  body: string
  /** Диалог, если карточка про чат; по нему уходит быстрый ответ. */
  conversationId: string | null
  /** Поход: заголовок секции, «Перейти» и подтверждение перевода. */
  tripId: string | null
  /** Трек «Треков и маршрутов», если уведомление про приёмку трека. */
  geoObjectId: string | null
  /** Перевод, если карточка денежная: по нему подтверждение. */
  compensationId: string | null
  /**
   * Кандидат, подавший заявку (`participant_request`, 28.11.2026).
   * По нему карточка показывает аватарку и имя и принимает/отклоняет
   * заявку; у остальных видов `null`.
   */
  subjectUserId: string | null
  subjectName: string | null
  subjectAvatarUrl: string | null
  /** Непрочитанных в этом чате; только у чатов, иначе `null`. */
  unreadCount: number | null
  /**
   * Смотрящий вышел из похода; только у перевода, иначе `null`
   * (25.11.2026). «Бухгалтерия» ушедшему закрыта, поэтому подтверждение
   * доступно только в карточке — по этому флагу она объясняет почему.
   */
  viewerDeclined: boolean | null
  /** Последние сообщения чата; пусто у денег и альманаха. */
  preview: NotificationPreview[]
  createdAt: string
  updatedAt: string
}

/**
 * Секция похода (§1.1, §6).
 *
 * `tripName` — готовое имя от сервера (`tripNameOf`: цель, иначе «поход #N»);
 * префикс «поход» клиент добавляет сам. Порядок секций и карточек задан
 * сервером — клиент его **не пересортировывает**.
 */
export interface NotificationSectionDto {
  tripId: string
  tripName: string
  startsAt: string | null
  items: AppNotification[]
}

/**
 * Ответ `GET /api/notifications`: секции походов, «Сообщения» и счётчики.
 *
 * `tripCount` — число секций, `personalCount` — личных карточек, `total` —
 * все активные карточки. Счётчик секции — длина её `items`, а не
 * непрочитанные сообщения: пять сообщений в чате остаются одной карточкой.
 */
export interface NotificationList {
  sections: NotificationSectionDto[]
  personal: AppNotification[]
  /** Уведомления по трекам «Треки и маршруты». */
  geo: AppNotification[]
  tripCount: number
  personalCount: number
  total: number
}

/** Ответ `POST /api/notifications/read-all` (§5.3). */
export interface ReadAllResult {
  /** Сколько карточек закрыто. */
  closed: number
  /** Сколько активных карточек в походе осталось. */
  left: number
}

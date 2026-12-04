import type { SportExperience, SportExperiencePatch } from '@/types/sportExperience'

/**
 * Пол — коэффициент распределения веса рюкзака (`gear-distribution.md`).
 *
 * `m` — мужской, `f` — женский. Бэкенд отдаёт его в своём профиле и
 * в составе похода, а в публичный профиль (`/people/:id`) не кладёт:
 * случайным гостям пол не показывают.
 */
export type Gender = 'm' | 'f'

/**
 * Пользователь — то, что отдаёт бэк в /api/users/me,
 * /api/auth/verify-code и /api/auth/refresh.
 *
 * Контракт синхронизирован с UserResponseDto на бэке:
 * только эти поля уходят наружу. Служебные (deletedAt, createdAt,
 * updatedAt) не отдаются. Поля nickname/firstName/lastName/birthDate
 * удалены из проекта.
 */
export interface User {
  id: string
  displayName: string
  location: string | null
  /**
   * Путь к аватарке вида `/api/uploads/avatars/<id>/<uuid>.webp`
   * или null, если аватарки нет. Готов к подстановке в `src` у `<img>`:
   * префикс `/api/` проксируется на бэкенд и в dev (Vite), и в prod
   * (хостовый nginx), поэтому склеивать ничего не нужно.
   */
  avatarUrl: string | null
  /** Пол. По умолчанию `m` — меняется в профиле. */
  gender: Gender
  /** Пищевое ограничение «вегетарианство». false — в том числе «не отвечал». */
  isVegetarian: boolean
  /** Аллергии: свободный текст пользователя. */
  allergies: string | null
  /**
   * Реквизиты для взаиморасчётов по походу: телефон или номер карты одной
   * строкой. Видны только владельцу и участникам совместных походов
   * (подсказка в «Бухгалтерии»); в публичный профиль не попадают.
   */
  paymentDetails: string | null
  /** Банк получателя. null — не заполнен. */
  paymentBank: string | null
  /** Спортивный опыт. null — пользователь его не заполнял. */
  sportExperience: SportExperience | null
  /**
   * Админ ли смотрящий. Считает бэкенд по своему списку админов, поэтому
   * фронт не знает ни UUID, ни календаря: по этому флагу в меню появляется
   * раздел «Админка».
   *
   * **Это подсказка для меню, а не право:** админские ручки всё равно
   * отвечают 403 тому, кто не в списке.
   */
  isAdmin: boolean
  /**
   * Группы пользователя (05.12.2026): `cartographers` — можно уточнять
   * координаты ссылкой nakarte.me, `researchers` — можно добавлять объекты.
   *
   * Необязательное поле, потому что старый кеш офлайн-сессии его не знает;
   * отсутствие списка читается как «ни в одной группе». Права всё равно
   * проверяет бэкенд — это подсказка, какие кнопки рисовать.
   */
  groups?: string[]
}

/**
 * POST /api/auth/request-code → 200
 * Ответ на запрос кода. resendAfterSeconds — через сколько секунд
 * можно запросить код повторно (cooldown).
 */
export interface RequestCodeResponse {
  message: string
  resendAfterSeconds: number
}

/**
 * POST /api/auth/verify-code → 200
 * Успешный вход. accessToken — JWT на 30 минут, кладётся в память (Pinia).
 * refresh-токен приходит отдельно, в httpOnly cookie — фронт его не видит.
 *
 * user — полный профиль (не brief): бэк отдаёт entity целиком.
 */
export interface AuthResponse {
  accessToken: string
  user: User
}

/**
 * POST /api/auth/refresh → 200
 *
 * Discriminated union: либо успех (есть accessToken и user),
 * либо «не залогинен» (accessToken === null, user отсутствует).
 *
 * Бэк специально не отдаёт 401 при отсутствии cookie, а возвращает 200
 * с null — чтобы bootstrap не писал шумных ошибок в консоль.
 * Union заставляет TS проверять accessToken перед обращением к user.
 */
export type RefreshResponse = { accessToken: string; user: User } | { accessToken: null }

/**
 * PATCH /api/users/me — тело запроса.
 *
 * Все поля опциональны. Переданные — обновляются, непереданные — не трогаются.
 * null для location и allergies — «очистить».
 * displayName нельзя очистить (валидация на бэке).
 *
 * sportExperience — вложенный объект с той же семантикой на каждом уровне:
 * шлём только изменившееся поле, остальной опыт остаётся как был.
 *
 * avatarUrl здесь нет намеренно: аватарка — это файл, и меняется она
 * только эндпоинтами POST/DELETE /api/users/me/avatar. Раньше поле было
 * и тут, то есть в базу можно было записать произвольную строку; теперь
 * бэк отвечает на неё 400 (ValidationPipe с forbidNonWhitelisted).
 */
export interface UpdateUserRequest {
  displayName?: string
  location?: string | null
  gender?: Gender
  isVegetarian?: boolean
  allergies?: string | null
  /** Телефон или номер карты; `null` — очистить. */
  paymentDetails?: string | null
  /** Банк; `null` — очистить. */
  paymentBank?: string | null
  sportExperience?: SportExperiencePatch | null
}

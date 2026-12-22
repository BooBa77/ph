// frontend/src/api/users.ts

import { apiFetch } from '@/api/client'
import type { Gender, UpdateUserRequest, User } from '@/api/types'
import type { SportExperience } from '@/types/sportExperience'
import type { TripStatus } from '@/types/trips'

/**
 * GET /api/users/me
 *
 * Профиль текущего пользователя. Требует access-токен.
 * Используется, если нужно обновить данные профиля (после login
 * они уже в store, но при некоторых сценариях может понадобиться
 * перезапросить).
 *
 * Идёт через apiFetch — защищённый эндпоинт, нужен Bearer-токен.
 * apiFetch сам подставит токен и обновит его при 401.
 */
export async function getMe(): Promise<User> {
  return apiFetch<User>('/users/me')
}

/** Человек в результатах поиска: только публичная часть профиля. */
export interface UserSearchResult {
  id: string
  displayName: string
  avatarUrl: string | null
}

/**
 * Публичный профиль человека — то, что видно кому угодно.
 *
 * Не путать с `User` (`/users/me`): там свои аллергии и спортивный опыт,
 * здесь — имя, аватарка, город и «на сайте с». Личное человек показывает
 * сам, и в чужой профиль оно не попадает.
 */
export interface PublicUser {
  id: string
  displayName: string
  avatarUrl: string | null
  location: string | null
  createdAt: string
  /** Это профиль того, кто смотрит: считает сервер по токену. */
  isSelf: boolean
  /**
   * Есть ли у смотрящего с этим человеком общий поход.
   *
   * По нему показывается кнопка «Написать»: писать незнакомому человеку
   * «из ниоткуда» в проекте нечем сдерживать — ни модерации, ни блокировок.
   */
  hasSharedTrip: boolean
  /**
   * Сколько объектов справочника человек создал (06.12.2026).
   *
   * По нему меню решает, показывать ли в чужом профиле пункт «Объекты»:
   * пустой раздел — обманка, а объекты, импортированные с nature.baikal.ru,
   * не считаются (у них автора нет). Необязательное поле: сервер его отдаёт
   * всегда, но старые фикстуры и кеш без него не должны ломать типы —
   * отсутствие читается как «ноль объектов».
   */
  objectsCount?: number
  /**
   * Сколько рецептов человек опубликовал (14.12.2026).
   *
   * По нему меню решает, показывать ли раздел «Кулинарная книга»: пустая
   * книга не должна вести в пустой раздел. Необязательное поле — как
   * `objectsCount`: старые фикстуры и кеш без него читаются как «ноль».
   */
  publishedDishesCount?: number
}

/**
 * GET /api/users/:id
 *
 * Публичный профиль человека. Нужен странице «Контакты»: поиск даёт имя,
 * а «кто это» — уже здесь. Удалённый человек отвечает 404.
 */
export async function getPublicUser(id: string): Promise<PublicUser> {
  return apiFetch<PublicUser>(`/users/${id}`)
}

// ─────────────────── публичные разделы чужого профиля (02.12.2026) ───────────────────

/**
 * Поход в публичном разделе чужого профиля.
 *
 * Это **не** `Trip`: в карточке нет залога, цены, маршрута и требований.
 * Раздел отвечает на вопрос «куда человек ходил и когда», а не «сколько
 * он заплатил»; сервер отдаёт только эту выжимку, и лишнего здесь просто
 * нет — нечего случайно показать.
 */
export interface PublicProfileTrip {
  id: string
  goalObjectId: string
  goalName: string | null
  goalType: string | null
  startsAt: string | null
  endsAt: string | null
  status: TripStatus
  completedAt: string | null
  /** Человек, чей профиль открыт, — организатор этого похода. */
  isOrganizer: boolean
  isCommercial: boolean
}

/** Одногруппник в чужом профиле: с кем человек сходил в завершённый поход. */
export interface PublicProfileTripMate {
  userId: string
  displayName: string
  avatarUrl: string | null
  tripsCount: number
  lastTripAt: string
}

/**
 * Завершённый поход в разделе «Достижения» (03.12.2026).
 *
 * Заказчик: «В Достижения будут попадать завершённые походы… отображаем
 * тип, даты, цель». Карточка — строка активности, а не карточка ленты:
 * ни статуса, ни организаторства, ни коммерции.
 *
 * **Закрытый поход не прячет участие** (заказчик: «на диване не лежал,
 * а где был не ваше дело»). Поэтому такая карточка приходит и постороннему,
 * но с `canOpen: false` и `goalName: null` — интерфейс покажет тип, даты
 * и «цель скрыта», без ссылки на поход.
 */
export interface PublicActivityTrip {
  id: string
  /** Имя цели. `null` — поход закрыт от смотрящего. */
  goalName: string | null
  startsAt: string | null
  endsAt: string | null
  /** Когда поход завершён: по этой отметке список и отсортирован. */
  completedAt: string
  /** Можно ли открыть поход: `false` — карточка без ссылки. */
  canOpen: boolean
  /** Типы похода словами: «Пеший поход», «Водный». */
  activityTypes: string[]
}

/**
 * Объект в «Следах» (05.12.2026) — где человек был.
 *
 * `source` говорит, откуда посещение: из завершённого похода (`trip`, тогда
 * есть даты похода) или из ручной отметки «я здесь был» (`manual`, тогда
 * есть только то, что человек помнит: год, месяц, день). Формат строки —
 * забота интерфейса, см. `utils/traces.ts`.
 */
export interface PublicTraceObject {
  id: string
  name: string
  type: string
  source: 'trip' | 'manual'
  /** Начало и конец похода — только у `source: 'trip'`. */
  startsAt: string | null
  endsAt: string | null
  /** Дата ручной отметки — только у `source: 'manual'`, может быть частичной. */
  visitYear: number | null
  visitMonth: number | null
  visitDay: number | null
}

/** Объекты одного типа внутри района. */
export interface PublicTraceType {
  type: string
  objects: PublicTraceObject[]
}

/** Район — верхняя группа «Следов». */
export interface PublicTraceDistrict {
  id: string | null
  name: string
  total: number
  types: PublicTraceType[]
}

/** Ручная отметка маршрута в «Следах»: блок над районами (22.12.2026). */
export interface PublicTraceRoute {
  id: string
  name: string
}

/**
 * «Следы» целиком, уже сгруппированные сервером.
 *
 * Группировка на бэкенде, а не здесь: правило «объект из закрытого похода
 * не выдаёт место» живёт рядом с запросом, и второй экран не должен его
 * повторять. `routes` — ручные отметки «Я ходил этот маршрут», без
 * расшифровки в объекты; они идут над районами.
 */
export interface PublicTraces {
  total: number
  routes: PublicTraceRoute[]
  districts: PublicTraceDistrict[]
}

/**
 * Публичные разделы профиля — ответ `GET /users/:id/public-sections`.
 *
 * Один запрос на все разделы: страница профиля и её подразделы читают
 * один и тот же ответ, и отдельные запросы дали бы несколько состояний
 * загрузки на одном экране. `sharedTrips` — походы, где идут оба; у своего
 * профиля пусто.
 *
 * `sportExperience` — раздел «Достижения» (02.12.2026): тот же спортивный
 * опыт, что в своём профиле, но только на чтение. `null` — человек ничего
 * не заполнял; пустые поля внутри — `null`, и гость их не показывает.
 *
 * `activityTrips` — завершённые походы человека (03.12.2026): там же, ниже
 * разрядов. В том числе закрытые, но с скрытой целью.
 *
 * `traces` — «Следы» (05.12.2026): объекты из тех же походов и ручных
 * отметок, по районам и типам. Из закрытых походов сюда попадают только
 * открытые смотрящему: имя объекта и есть «где был».
 *
 * `dishes` — сколько рецептов опубликовано (14.12.2026). Отдельного списка
 * здесь нет: саму книгу грузит `GET /users/:id/dishes`, когда раздел открыт.
 */
export interface PublicProfileSections {
  trips: PublicProfileTrip[]
  sharedTrips: PublicProfileTrip[]
  tripMates: PublicProfileTripMate[]
  sportExperience: SportExperience | null
  activityTrips: PublicActivityTrip[]
  traces: PublicTraces
  /**
   * Признак опубликованной кулинарной книги. Необязательное поле: старые
   * ответы и фикстуры без него читаются как «рецептов нет».
   */
  dishes?: { publishedCount: number }
}

/**
 * GET /api/users/:id/public-sections
 *
 * Публичная история человека: его достижения, походы, общие с моими походы
 * и одногруппники. Видимость личных походов проверяет сервер: чужой
 * закрытый поход сюда не попадает.
 */
export async function getPublicProfileSections(id: string): Promise<PublicProfileSections> {
  return apiFetch<PublicProfileSections>(`/users/${id}/public-sections`)
}

/**
 * GET /api/users?search=
 *
 * Найти людей по имени — для приглашения в поход. Без строки поиска (или
 * короче двух символов) возвращает пустой список: список выбора не должен
 * открываться простынёй из всех пользователей. Себя бэкенд из выдачи убирает.
 */
export async function searchUsers(search: string): Promise<UserSearchResult[]> {
  const response = await apiFetch<{ users: UserSearchResult[] }>(
    `/users?search=${encodeURIComponent(search)}`,
  )
  return response.users
}

/**
 * GET /api/users/by-ids?ids=…
 *
 * Имена по списку id — для токенов `[[user:UUID]]` в готовом тексте
 * (02.12.2026). Один запрос вместо `GET /users/:id` на каждого упомянутого:
 * в сообщении их бывает несколько, а имя нужно сразу.
 *
 * Порядок не важен: клиент раскладывает ответ в карту «токен → подпись».
 * Пустой список не ходит на сервер вовсе.
 */
export async function listUsersByIds(ids: string[]): Promise<UserSearchResult[]> {
  if (ids.length === 0) return []

  const response = await apiFetch<{ users: UserSearchResult[] }>(
    `/users/by-ids?ids=${encodeURIComponent(ids.join(','))}`,
  )
  return response.users
}

/**
 * PATCH /api/users/me
 *
 * Обновить профиль текущего пользователя.
 * Принимает частичный объект — только изменяемые поля.
 * null для location — «очистить».
 *
 * Возвращает обновлённый User (полный, как его видит бэк).
 *
 * Идёт через apiFetch — защищённый эндпоинт.
 */
export async function updateMe(data: UpdateUserRequest): Promise<User> {
  return apiFetch<User>('/users/me', {
    method: 'PATCH',
    body: JSON.stringify(data),
  })
}

/**
 * POST /api/users/me/avatar
 *
 * Загрузить аватарку. Файл уходит как multipart/form-data, поле `file`.
 *
 * Content-Type здесь НЕ ставим: FormData сам выставляет
 * multipart/form-data с корректным boundary, а apiFetch его не трогает
 * (см. client.ts). Если поставить заголовок руками, boundary потеряется
 * и multer не разберёт тело.
 *
 * Бэкенд всё равно приводит картинку к 150×150 WebP — даже если сюда
 * попал не квадрат. Но фронт перед отправкой режет квадрат сам, чтобы
 * пользователь видел, что именно попадёт в аватарку.
 *
 * Возвращает обновлённый профиль: отдельный GET /users/me не нужен.
 */
export async function uploadAvatar(file: Blob): Promise<User> {
  const formData = new FormData()
  // Имя файла бэкенд не использует (на диске имя по UUID), но FormData
  // без него отправит часть без filename, и некоторые парсеры
  // воспринимают это как поле, а не файл. Ставим осмысленное.
  formData.append('file', file, 'avatar.jpg')

  return apiFetch<User>('/users/me/avatar', {
    method: 'POST',
    body: formData,
  })
}

/**
 * DELETE /api/users/me/avatar
 *
 * Сбросить аватарку: в базе avatar_url станет null, файл удалится.
 * Возвращает обновлённый профиль.
 *
 * Идемпотентно: повторный вызов, когда аватарки уже нет, — тоже 200.
 */
export async function deleteAvatar(): Promise<User> {
  return apiFetch<User>('/users/me/avatar', { method: 'DELETE' })
}

// ─────────────────────── люди без аккаунта (31.10.2026) ───────────────────────

/**
 * Человек без аккаунта, которого завёл организатор.
 *
 * Живёт в походе как обычный участник (состав, палатки, трансфер, питание),
 * но войти на сайт не может: логина у него нет. Пол нужен распределению
 * веса рюкзака, профиля и аватарки у такого человека не бывает.
 */
export interface VirtualUser {
  id: string
  displayName: string
  gender: Gender
  createdAt: string
  /** В скольких походах человек участвует — для подписи в «Контактах». */
  tripsCount: number
  /**
   * Можно ли его удалить. `false` — он уже был в начавшемся или прошедшем
   * походе: такая запись нужна истории похода. На стадии подготовки
   * удаление разрешено, и из этих походов человек уйдёт.
   */
  canDelete: boolean
  /**
   * Поход, который закрывает удаление (10.11.2026, вечер).
   *
   * `canDelete: false` отвечает «нельзя», но не отвечает «почему»:
   * подпись «уже был в походе» путала — человек не «был», а поход уже
   * начался. Здесь название и дата начала того похода, по датам которого
   * сервер и запретил удаление. `null` — удалять можно.
   */
  blockedByTrip: { id: string; title: string; startedAt: string } | null
}

/**
 * POST /api/users/me/virtual — завести человека без аккаунта.
 *
 * Заводится отдельно от похода: в «Контактах» есть секция «Люди без
 * аккаунта, под моим управлением», откуда человек потом попадает в
 * «Походы → Участники». Раньше единственным путём было «завести и сразу
 * в поход».
 */
export async function createVirtual(data: {
  displayName: string
  gender?: Gender
}): Promise<VirtualUser> {
  return apiFetch<VirtualUser>('/users/me/virtual', {
    method: 'POST',
    body: JSON.stringify(data),
  })
}

/**
 * GET /api/users/me/virtual — мои люди без аккаунта.
 *
 * Личная записная книжка организатора: одна строка на человека, а не на
 * поход. По ней человек добавляется в следующий поход одним нажатием.
 */
export async function listMyVirtual(): Promise<VirtualUser[]> {
  const response = await apiFetch<{ users: VirtualUser[] }>('/users/me/virtual')

  return response.users
}

/**
 * PATCH /api/users/me/virtual/:userId — переименовать или поменять пол.
 *
 * Только своё: чужой виртуальный не существует (бэкенд отвечает 404).
 * Переименование видно везде сразу — строка `users` одна на человека.
 */
export async function updateVirtual(
  userId: string,
  patch: { displayName?: string; gender?: Gender },
): Promise<VirtualUser> {
  return apiFetch<VirtualUser>(`/users/me/virtual/${userId}`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  })
}

/**
 * DELETE /api/users/me/virtual/:userId — убрать из личного списка.
 *
 * Из походов человек при этом не исчезает: если он ещё где-то участник,
 * бэкенд отвечает 409 и говорит словами, что сначала надо убрать его
 * из состава.
 */
export async function removeVirtual(userId: string): Promise<void> {
  await apiFetch<void>(`/users/me/virtual/${userId}`, { method: 'DELETE' })
}

/**
 * «Завёл аккаунт» (30.11.2026): предложить настоящему аккаунту историю
 * человека без аккаунта.
 *
 * Сервер заводит запрос и отправляет в личку сообщение с кнопками «ОК» /
 * «Не знаю такого». После «ОК» виртуальная запись исчезает из «Контактов»,
 * а её походная история становится историей выбранного аккаунта.
 */
export async function claimVirtualAccount(
  userId: string,
  targetUserId: string,
): Promise<{ id: string; state: string }> {
  return apiFetch<{ id: string; state: string }>(`/users/me/virtual/${userId}/claim`, {
    method: 'POST',
    body: JSON.stringify({ targetUserId }),
  })
}

/** Исходящий запрос: какую запись передаём, кому и чем закончилось. */
export interface VirtualAccountClaim {
  id: string
  virtualUserId: string
  virtualName: string
  targetUserId: string
  targetName: string
  state: 'pending' | 'accepted' | 'declined'
  createdAt: string
}

/**
 * GET /api/users/me/virtual-claims — мои запросы на передачу истории.
 *
 * Нужны строке «Люди без аккаунта»: пока ответа нет — «Запрос отправлен
 * имя», после отказа — «Не знает такого» и можно выбрать другой аккаунт.
 * Принятый запрос сюда уже не нужен: записи нет, строка исчезла.
 */
export async function listVirtualClaims(): Promise<VirtualAccountClaim[]> {
  const response = await apiFetch<{ claims: VirtualAccountClaim[] }>('/users/me/virtual-claims')

  return response.claims
}

/**
 * DELETE /api/users/me/virtual-claims/:id — отозвать запрос до ответа.
 *
 * Крестик в «Контактах». Сервер удаляет и строку запроса, и личное
 * сообщение с кнопками: сообщение без действия осталось бы в переписке
 * непонятной строкой. После отзыва ссылка «Завёл аккаунт» снова доступна.
 */
export async function cancelVirtualClaim(claimId: string): Promise<void> {
  await apiFetch<void>(`/users/me/virtual-claims/${claimId}`, {
    method: 'DELETE',
  })
}

// ──────────────────────────── родные (10.11.2026) ────────────────────────────

/**
 * Родной человек: член семьи, с которым общий бюджет и снаряжение.
 *
 * Подтверждённые родные и виртуальные, которых завёл сам человек, —
 * один список: разница только в подписи «без аккаунта» и в том, что
 * виртуального нельзя открыть как профиль.
 */
export interface FamilyMember {
  userId: string
  displayName: string
  avatarUrl: string | null
  isVirtual: boolean
  /** Когда родство возникло (у виртуального — когда завели). */
  since: string
}

/** Согласие участника заявки: не ответил, согласен, отказался. */
export type FamilyUnionConsent = 'pending' | 'accepted' | 'declined'

/** Участник заявки на объединение семей — обе семьи целиком. */
export interface FamilyUnionMember {
  userId: string
  displayName: string
  avatarUrl: string | null
  isVirtual: boolean
  consent: FamilyUnionConsent
  /** Автор заявки: у него согласие не спрашивают. */
  isInitiator: boolean
  /** Из моей семьи, а не из присоединяющейся. */
  mine: boolean
}

/**
 * Заявка на объединение семей (11.11.2026).
 *
 * Одна заявка — не пара «кто кого добавил», а состав из двух семей:
 * новый родственник тянет всю свою компоненту, поэтому подтверждать
 * приходится каждому (`people.md` §2).
 */
export interface FamilyUnion {
  id: string
  status: 'pending' | 'accepted' | 'declined' | 'cancelled'
  initiatorUserId: string
  initiatorName: string
  createdAt: string
  myConsent: FamilyUnionConsent
  isInitiator: boolean
  members: FamilyUnionMember[]
}

/** Три списка «Родных» — ровно как их отдаёт сервер. */
export interface FamilyList {
  family: FamilyMember[]
  incoming: FamilyUnion[]
  outgoing: FamilyUnion[]
}

/** Что ответила ручка добавления: заявка или родство сразу. */
export interface FamilyUnionResult {
  unionId: string | null
  status: 'pending' | 'accepted'
}

/** Человек в предварительном составе объединения. */
export interface FamilyPreviewMember {
  userId: string
  displayName: string
  avatarUrl: string | null
  isVirtual: boolean
  mine: boolean
}

/** Состав обеих семей до подтверждения: кого именно впускаем. */
export interface FamilyUnionPreview {
  targetUserId: string
  targetName: string
  /** Заявка с этим составом уже ждёт ответа. */
  pending: boolean
  members: FamilyPreviewMember[]
}

/**
 * GET /api/users/me/family — мои родные и заявки на объединение семей.
 *
 * Родство взаимно, поэтому сервер ищет его по обеим сторонам пары: вторая
 * сторона видит человека без второго запроса. Заявки приходят сюда же —
 * отдельного экрана уведомлений пока нет.
 */
export async function getMyFamily(): Promise<FamilyList> {
  return apiFetch<FamilyList>('/users/me/family')
}

/**
 * GET /api/users/me/family/preview/:userId — что будет, если добавить.
 *
 * Нужен до создания заявки: заказчик попросил показывать список людей
 * и предупреждение «снаряжение станет общим», а не добавлять вслепую.
 */
export async function getFamilyUnionPreview(userId: string): Promise<FamilyUnionPreview> {
  return apiFetch<FamilyUnionPreview>(`/users/me/family/preview/${userId}`)
}

/**
 * POST /api/users/me/family — добавить в родные.
 *
 * Настоящему человеку создаётся заявка на объединение **обеих семей**
 * (`pending`); свой человек без аккаунта становится родным сразу
 * (`accepted`) — подтверждать ему нечем.
 */
export async function addFamilyMember(userId: string): Promise<FamilyUnionResult> {
  return apiFetch<FamilyUnionResult>('/users/me/family', {
    method: 'POST',
    body: JSON.stringify({ userId }),
  })
}

/** Принять входящую заявку: когда согласны все, семьи сливаются. */
export async function acceptFamilyUnion(unionId: string): Promise<FamilyUnionResult> {
  return apiFetch<FamilyUnionResult>(`/users/me/family/unions/${unionId}/accept`, {
    method: 'POST',
  })
}

/** Отклонить заявку: заявка закрывается, связей не появляется. */
export async function declineFamilyUnion(unionId: string): Promise<void> {
  await apiFetch<void>(`/users/me/family/unions/${unionId}/decline`, { method: 'POST' })
}

/**
 * DELETE /api/users/me/family/unions/:unionId — отменить **свою** заявку.
 *
 * Отменить может только автор заявки: ответивший родственник не «передумывает»
 * за остальных. Принятую связь эта ручка не рвёт — выйти из семьи можно
 * только целиком (`leaveFamily`).
 */
export async function cancelFamilyUnion(unionId: string): Promise<void> {
  await apiFetch<void>(`/users/me/family/unions/${unionId}`, { method: 'DELETE' })
}

/**
 * DELETE /api/users/me/family — выйти из семьи целиком (11.11.2026).
 *
 * Заказчик: «Выход из семьи — разрыв всех связей. `A` разрывает с `B` —
 * уходят все связи `A`, компонента распадается». Каталог не трогается:
 * у каждого остаётся его копия вещи, просто правки перестают зеркалиться.
 * Висящие заявки с участием человека закрываются.
 */
export async function leaveFamily(): Promise<void> {
  await apiFetch<void>('/users/me/family', { method: 'DELETE' })
}

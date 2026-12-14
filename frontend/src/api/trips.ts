import { apiFetch } from '@/api/client'
import type { Gender } from '@/api/types'
import type {
  ChatKind,
  CreateTripRequest,
  GuestTrip,
  MealAllocationInput,
  ParticipantDecision,
  ParticipantStatus,
  PresenceAction,
  RoleOption,
  RouteNightInput,
  Trip,
  TripCacheState,
  TripChat,
  TripCover,
  TripListQuery,
  TripListResponse,
  TripMessage,
  TripMealCheck,
  TripMealForm,
  TripMealKind,
  TripMealPlan,
  TripParticipant,
  TripRequest,
  TripRoute,
  TripTabPermission,
  TripTransfer,
  TransferLegInput,
  TripTypeList,
  RequestDirection,
  UpdateTripRequest,
} from '@/types/trips'

/**
 * POST /api/trips
 *
 * Создать поход. Организатором становится владелец токена — поля
 * с организатором в теле нет и быть не должно: `forbidNonWhitelisted`
 * на бэкенде отбивает лишние поля 400-м.
 *
 * Возвращает созданный поход целиком, отдельный GET не нужен.
 */
export async function createTrip(data: CreateTripRequest): Promise<Trip> {
  return apiFetch<Trip>('/trips', {
    method: 'POST',
    body: JSON.stringify(data),
  })
}

/**
 * GET /api/trips/:id
 *
 * Один поход целиком. Приватный поход чужому отдаёт 404, а не 403 —
 * существование закрытого похода не должно утекать.
 */
export async function getTrip(id: string): Promise<Trip> {
  return apiFetch<Trip>(`/trips/${id}`)
}

/**
 * PATCH /api/trips/:id
 *
 * Правка похода организатором. Присланные поля перезаписываются,
 * отсутствующие остаются как были, `null` — осознанная очистка: поэтому
 * сюда уходит не форма целиком, а её разница с походом (`buildTripPatch`).
 */
export async function updateTrip(id: string, data: UpdateTripRequest): Promise<Trip> {
  return apiFetch<Trip>(`/trips/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(data),
  })
}

/**
 * Собрать строку запроса ленты.
 *
 * **Параметр уходит только если он задан.** `?isCommercial=false` и
 * отсутствие параметра — разные запросы: первое просит только некоммерческие
 * походы, второе — любые. Поэтому `undefined` отбрасывается, а `false`
 * остаётся: `false` здесь такое же значение, как `true`.
 *
 * **Массив — повторением ключа**, а не через запятую: `?when=weekend&when=
 * ongoing`. Так бэкенд получает массив без разбора строки, и это же
 * правило работает для ссылок, собранных руками.
 *
 * Вынесено отдельной функцией и экспортировано, чтобы это правило
 * проверялось тестом, а не глазами в разметке компонента.
 */
export function buildTripListQuery(query: TripListQuery = {}): string {
  const params = new URLSearchParams()

  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null || value === '') continue

    const items = Array.isArray(value) ? value : [value]
    for (const item of items) {
      if (item === undefined || item === null || item === '') continue
      params.append(key, String(item))
    }
  }

  const text = params.toString()
  return text ? `?${text}` : ''
}

/**
 * GET /api/trips
 *
 * Лента походов с фильтрами и пагинацией. Приватные походы видны только
 * участникам, отменённые в ленту не попадают — и то и другое без
 * возможности отключить параметром.
 */
export async function listTrips(query: TripListQuery = {}): Promise<TripListResponse> {
  return apiFetch<TripListResponse>(`/trips${buildTripListQuery(query)}`)
}

/**
 * GET /api/trips/:id/cache-state
 *
 * Отметка свежести похода для офлайн-копии: счётчик правок и курсоры чатов.
 * Ответ **не кешируется** (`offline/cache.ts`): устаревшая отметка сказала
 * бы «копия свежая» ровно тогда, когда это неправда.
 */
export async function fetchTripCacheState(tripId: string): Promise<TripCacheState> {
  return apiFetch<TripCacheState>(`/trips/${tripId}/cache-state`)
}

/**
 * Словарь типов похода, загруженный однажды на жизнь вкладки.
 *
 * Лента показывает двадцать карточек, и каждая хочет подпись типа. Двадцать
 * запросов за тремя строками справочника — это тот самый N+1, от которого
 * спасает только кеш. Кеш живёт в модуле, а не в Pinia: справочник
 * не меняется без перезагрузки страницы, а отдельный store заводить ради
 * него незачем.
 *
 * Кешируется **промис**, а не результат: двадцать карточек, смонтированных
 * одновременно, получают один и тот же запрос, а не двадцать.
 *
 * Отказ сбрасывает кеш: иначе сеть упала бы один раз, и до перезагрузки
 * страницы форма молчала бы без единой попытки повторить.
 */
let tripTypesRequest: Promise<TripTypeList> | null = null

/**
 * GET /api/trips/types
 *
 * Типы похода для чипсов в форме и для подписи на странице: id, код,
 * подпись и ключ иконки. Плюс `defaultTypeId` — тип, который подставляется
 * неофициальному походу (`trip_hiking`, «Пеший поход»).
 */
export function listTripTypes(): Promise<TripTypeList> {
  tripTypesRequest ??= apiFetch<TripTypeList>('/trips/types').catch((problem) => {
    tripTypesRequest = null
    throw problem
  })

  return tripTypesRequest
}

/**
 * Сбросить кеш словаря. Нужен тестам: между ними модуль живёт один,
 * а база моков у каждого своя.
 */
export function resetTripTypesCache(): void {
  tripTypesRequest = null
}

// ───────────────────────────── доступ ─────────────────────────────

/**
 * POST /api/trips/:id/complete — завершить поход (20.11.2026).
 *
 * Заказчик: «Поход заканчивается решением автора, а не по дате». Ответ «Да»
 * на вопрос «Поход состоялся?» и кнопка «Завершить поход» — одно действие:
 * условия (`endsAt` прошёл, все идущие вернулись) проверяет сервер, повтор
 * отвечает 409, отменить завершение нельзя. Ответ — поход целиком, чтобы
 * шапка сразу перестала предлагать правки.
 */
export async function completeTrip(tripId: string): Promise<Trip> {
  return apiFetch<Trip>(`/trips/${tripId}/complete`, { method: 'POST' })
}

/**
 * POST /api/trips/:id/cancel — отменить поход (26.11.2026, §4.6).
 *
 * Отменяет **только организатор**; отменить можно всё, кроме завершённого.
 * Отмена необратима: ручки возврата в строй больше нет, поэтому ответ
 * приходит походом с `cancelledAt`, а экран сразу перечитывает вкладки —
 * правки закрылись, открыты «Дневник», «Бухгалтерия» и альманах.
 */
export async function cancelTrip(tripId: string): Promise<Trip> {
  return apiFetch<Trip>(`/trips/${tripId}/cancel`, { method: 'POST' })
}

/**
 * GET /api/trips/:id/tabs — вкладки и права на правку.
 *
 * Права считает бэкенд по ролям и организатору: фронт не решает, кто завхоз.
 * Гостю (не участнику) приходит только «Гостевая».
 */
export async function fetchTripTabs(tripId: string): Promise<TripTabPermission[]> {
  const response = await apiFetch<{ tabs: TripTabPermission[] }>(`/trips/${tripId}/tabs`)
  return response.tabs
}

/** GET /api/trips/roles — справочник активных ролей. */
export async function fetchRoles(): Promise<RoleOption[]> {
  const response = await apiFetch<{ roles: RoleOption[] }>('/trips/roles')
  return response.roles
}

/**
 * PUT /api/trips/:id/participants/:userId/roles — назначить роли.
 *
 * Присланный список **заменяет** прежние роли. Роли назначают организатор
 * и соорганизатор; сами участники ими не управляют.
 */
export async function setParticipantRoles(
  tripId: string,
  userId: string,
  roleCodes: string[],
  confirmPublicMealCleanup = false,
): Promise<TripParticipant> {
  return apiFetch<TripParticipant>(`/trips/${tripId}/participants/${userId}/roles`, {
    method: 'PUT',
    body: JSON.stringify({ roleCodes, confirmPublicMealCleanup }),
  })
}

/** GET /api/trips/:id/guest — поход глазами гостя. */
export async function fetchGuestTrip(tripId: string): Promise<GuestTrip> {
  return apiFetch<GuestTrip>(`/trips/${tripId}/guest`)
}

// ───────────────────────────── состав ─────────────────────────────

/** GET /api/trips/:id/participants — состав с ролями и статусами. */
export async function listParticipants(tripId: string): Promise<TripParticipant[]> {
  const response = await apiFetch<{ participants: TripParticipant[] }>(
    `/trips/${tripId}/participants`,
  )
  return response.participants
}

/**
 * PATCH /api/trips/:id/participants/me — свой статус участия.
 *
 * `declined` здесь законен и означает «не иду», но человек остаётся
 * в списке состава: состав — это история похода, а не только те, кто
 * в итоге пошёл. Организатору доступно то же: он может организовывать
 * и не идти (решение заказчика 17.11.2026).
 */
export async function setMyStatus(
  tripId: string,
  status: ParticipantStatus,
  eatsSeparately?: boolean,
): Promise<TripParticipant> {
  return apiFetch<TripParticipant>(`/trips/${tripId}/participants/me`, {
    method: 'PATCH',
    body: JSON.stringify(
      eatsSeparately === undefined ? { status } : { status, eatsSeparately },
    ),
  })
}

/**
 * PUT /api/trips/:id/presence/:userId — отметка присутствия (17.11.2026).
 *
 * Отмечает любой идущий: себе и любому другому участнику, включая человека
 * без аккаунта. `none` снимает отметки — исправить ошибочное нажатие можно
 * там же. Ответ — обновлённый участник, чтобы экран заменил одну строку.
 */
export async function setTripPresence(
  tripId: string,
  userId: string,
  status: PresenceAction,
): Promise<TripParticipant> {
  return apiFetch<TripParticipant>(`/trips/${tripId}/presence/${userId}`, {
    method: 'PUT',
    body: JSON.stringify({ status }),
  })
}

/**
 * PATCH /api/trips/:id/participants/:userId/status — перевести в «иду»
 * (20.11.2026).
 *
 * После старта человек сам в «иду» не переходит: состав добирают
 * организатор и соорганизатор. Ручка берёт только `going` — уйти из похода
 * человек по-прежнему может сам, «пока не решил» тоже ставит себе сам.
 * Оба случая — «добавили» и «перевели» — сразу дают отметку «на маршруте».
 */
export async function setParticipantStatus(
  tripId: string,
  userId: string,
  status: 'going',
): Promise<TripParticipant> {
  return apiFetch<TripParticipant>(`/trips/${tripId}/participants/${userId}/status`, {
    method: 'PATCH',
    body: JSON.stringify({ status }),
  })
}

/**
 * PATCH /api/trips/:id/participants/:userId/diet — питание человека
 * без аккаунта (12.11.2026).
 *
 * Два флага из разных мест: «отдельно» — свойство этого похода,
 * «вегетарианец» — свойство человека. Менять может любой идущий участник.
 */
export async function setParticipantDiet(
  tripId: string,
  userId: string,
  body: { eatsSeparately?: boolean; isVegetarian?: boolean },
): Promise<TripParticipant> {
  return apiFetch<TripParticipant>(`/trips/${tripId}/participants/${userId}/diet`, {
    method: 'PATCH',
    body: JSON.stringify(body),
  })
}

/** DELETE /api/trips/:id/participants/:userId — убрать человека. Только организатор. */
export async function removeParticipant(tripId: string, userId: string): Promise<void> {
  await apiFetch<void>(`/trips/${tripId}/participants/${userId}`, { method: 'DELETE' })
}

/**
 * POST /api/trips/:id/participants/virtual — завести человека без аккаунта
 * и сразу добавить в поход (31.10.2026).
 *
 * С 12.11.2026 завести человека может любой идущий участник, не только
 * организатор. Статус — сразу `going`: приглашать некуда, входа у человека
 * нет. Пол необязателен, по умолчанию мужской; он нужен распределению веса.
 */
export async function createVirtualParticipant(
  tripId: string,
  body: { displayName: string; gender?: Gender },
): Promise<TripParticipant> {
  return apiFetch<TripParticipant>(`/trips/${tripId}/participants/virtual`, {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

/**
 * POST /api/trips/:id/participants/virtual/:userId — добавить в поход уже
 * заведённого своего человека без аккаунта.
 *
 * Чужой виртуальный не существует (404), уже в составе — 409. Строка
 * `users` одна на человека, поэтому переименование видно во всех походах.
 */
export async function addVirtualParticipant(
  tripId: string,
  userId: string,
): Promise<TripParticipant> {
  return apiFetch<TripParticipant>(`/trips/${tripId}/participants/virtual/${userId}`, {
    method: 'POST',
  })
}

// ─────────────────────── приглашения и заявки ───────────────────────

/**
 * GET /api/trips/:id/requests — тикеты похода.
 *
 * Организатор видит все, остальные только свои: заявка человека
 * к организатору других не касается.
 */
export async function listRequests(tripId: string): Promise<TripRequest[]> {
  const response = await apiFetch<{ requests: TripRequest[] }>(`/trips/${tripId}/requests`)
  return response.requests
}

/**
 * POST /api/trips/:id/requests — пригласить (`invite`) или попроситься
 * (`apply`). В заявке `userId` не передаётся: им становится владелец токена,
 * и бэкенд лишнее поле отбивает.
 */
export async function createRequest(
  tripId: string,
  body: { direction: RequestDirection; userId?: string; message?: string | null },
): Promise<TripRequest> {
  return apiFetch<TripRequest>(`/trips/${tripId}/requests`, {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

/** POST /api/trips/:id/requests/:userId/accept — «иду» или «пока не решил». */
export async function acceptRequest(
  tripId: string,
  userId: string,
  status: ParticipantDecision,
): Promise<TripParticipant> {
  return apiFetch<TripParticipant>(`/trips/${tripId}/requests/${userId}/accept`, {
    method: 'POST',
    body: JSON.stringify({ status }),
  })
}

/**
 * DELETE /api/trips/:id/requests/:userId — закрыть тикет.
 *
 * Один и тот же вызов для четырёх случаев: отказаться от приглашения,
 * отозвать приглашение, отклонить заявку или отозвать свою. Разница —
 * в том, кто это делает, и решает её бэкенд.
 */
export async function deleteRequest(tripId: string, userId: string): Promise<void> {
  await apiFetch<void>(`/trips/${tripId}/requests/${userId}`, { method: 'DELETE' })
}

// ─────────────────────────── переписка ───────────────────────────

/**
 * GET /api/trips/:id/chats — чаты похода, доступные смотрящему.
 *
 * Гостевой чат видит каждый, кому виден публичный поход; членский — только
 * состав. Фронт не угадывает: спрашивает список и рисует то, что пришло.
 */
export async function listTripChats(tripId: string): Promise<TripChat[]> {
  const response = await apiFetch<{ chats: TripChat[] }>(`/trips/${tripId}/chats`)
  return response.chats
}

/**
 * GET /api/trips/:id/messages — страница сообщений чата.
 *
 * `before` — id самого старого уже загруженного сообщения: листаем вверх
 * по id, а не по дате (id монотонен, дата — нет).
 */
export async function listTripMessages(
  tripId: string,
  kind: ChatKind,
  before?: string,
): Promise<{ messages: TripMessage[]; hasMore: boolean }> {
  const query = new URLSearchParams({ kind })
  if (before) query.set('before', before)

  return apiFetch<{ messages: TripMessage[]; hasMore: boolean }>(
    `/trips/${tripId}/messages?${query.toString()}`,
  )
}

/** POST /api/trips/:id/messages — отправить сообщение в чат. */
export async function sendTripMessage(
  tripId: string,
  kind: ChatKind,
  body: string,
): Promise<TripMessage> {
  return apiFetch<TripMessage>(`/trips/${tripId}/messages`, {
    method: 'POST',
    body: JSON.stringify({ kind, body }),
  })
}

/**
 * POST /api/trips/:id/messages/read — отметить чат похода прочитанным
 * (28.11.2026).
 *
 * Отдельная ручка, а не `/conversations/:id/read`: гость публичного похода
 * читает гостевой чат, но в составе диалога его нет. Отметка закрывает
 * карточку «новое сообщение в этом чате» — пока переписка открыта на экране,
 * уведомление о ней лишнее.
 */
export async function markTripChatRead(
  tripId: string,
  kind: ChatKind,
): Promise<void> {
  await apiFetch<void>(`/trips/${tripId}/messages/read`, {
    method: 'POST',
    body: JSON.stringify({ kind }),
  })
}

/**
 * PATCH /api/trips/:id/messages/:messageId — изменить своё сообщение
 * (25.11.2026).
 *
 * Вид чата здесь не «на всякий случай»: у чата похода нет своего id
 * в адресе экрана, и пара «поход + вид» — единственный способ найти диалог.
 * Чужое и системное сервер не даст (403), как и в личном диалоге.
 */
export async function editTripMessage(
  tripId: string,
  kind: ChatKind,
  messageId: string,
  body: string,
): Promise<TripMessage> {
  return apiFetch<TripMessage>(`/trips/${tripId}/messages/${messageId}`, {
    method: 'PATCH',
    body: JSON.stringify({ kind, body }),
  })
}

/**
 * DELETE /api/trips/:id/messages/:messageId — удалить своё сообщение
 * (25.11.2026).
 *
 * Вид чата — в query: у `DELETE` нет тела, а без него не найти диалог.
 */
export async function deleteTripMessage(
  tripId: string,
  kind: ChatKind,
  messageId: string,
): Promise<void> {
  return apiFetch<void>(`/trips/${tripId}/messages/${messageId}?kind=${kind}`, {
    method: 'DELETE',
  })
}

// ─────────────────────── питание похода ───────────────────────

/** GET /api/trips/:id/meal-plan — раскладка и фасовка целиком. */
export async function fetchMealPlan(tripId: string): Promise<TripMealPlan> {
  return apiFetch<TripMealPlan>(`/trips/${tripId}/meal-plan`)
}

/** Общий путь приёма: `/trips/:id/meals/:day/:kind`. */
function mealPath(tripId: string, dayIndex: number, kind: TripMealKind): string {
  return `/trips/${tripId}/meals/${dayIndex}/${kind}`
}

/** PUT .../form — готовка или перекус. */
export async function setMealForm(
  tripId: string,
  dayIndex: number,
  kind: TripMealKind,
  form: TripMealForm,
): Promise<TripMealPlan> {
  return apiFetch<TripMealPlan>(`${mealPath(tripId, dayIndex, kind)}/form`, {
    method: 'PUT',
    body: JSON.stringify({ form }),
  })
}

/**
 * POST .../dishes — поставить блюдо из книги в приём.
 *
 * `dishId` — id рецепта: сервер скопирует название, заметку и состав
 * в снимок приёма.
 */
export async function addMealDish(
  tripId: string,
  dayIndex: number,
  kind: TripMealKind,
  dishId: string,
): Promise<TripMealPlan> {
  return apiFetch<TripMealPlan>(`${mealPath(tripId, dayIndex, kind)}/dishes`, {
    method: 'POST',
    body: JSON.stringify({ dishId }),
  })
}

/** DELETE .../dishes/:mealDishId — убрать блюдо из приёма. */
export async function removeMealDish(
  tripId: string,
  dayIndex: number,
  kind: TripMealKind,
  mealDishId: string,
): Promise<TripMealPlan> {
  return apiFetch<TripMealPlan>(
    `${mealPath(tripId, dayIndex, kind)}/dishes/${mealDishId}`,
    { method: 'DELETE' },
  )
}

/** PUT .../lines/:productId — ручная строка (абсолютная). */
/**
 * POST .../lines — добавить продукт в приём по названию.
 *
 * Либо `catalogProductId` (продукт справочника копируется в поход), либо
 * `name` (свой продукт этого похода). Ссылки на справочник в плане нет.
 */
export async function addMealLine(
  tripId: string,
  dayIndex: number,
  kind: TripMealKind,
  payload: { amount: number; name?: string; catalogProductId?: number },
): Promise<TripMealPlan> {
  return apiFetch<TripMealPlan>(`${mealPath(tripId, dayIndex, kind)}/lines`, {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export async function setMealLine(
  tripId: string,
  dayIndex: number,
  kind: TripMealKind,
  productId: number,
  amount: number,
): Promise<TripMealPlan> {
  return apiFetch<TripMealPlan>(
    `${mealPath(tripId, dayIndex, kind)}/lines/${productId}`,
    { method: 'PUT', body: JSON.stringify({ amount }) },
  )
}

/** DELETE .../lines/:productId — убрать ручную строку. */
export async function removeMealLine(
  tripId: string,
  dayIndex: number,
  kind: TripMealKind,
  productId: number,
): Promise<TripMealPlan> {
  return apiFetch<TripMealPlan>(
    `${mealPath(tripId, dayIndex, kind)}/lines/${productId}`,
    { method: 'DELETE' },
  )
}

/** DELETE .../ — убрать приём целиком. */
export async function removeMeal(
  tripId: string,
  dayIndex: number,
  kind: TripMealKind,
): Promise<TripMealPlan> {
  return apiFetch<TripMealPlan>(mealPath(tripId, dayIndex, kind), {
    method: 'DELETE',
  })
}

// ─────────────────────── фасовка ───────────────────────

/** POST /api/trips/:id/meal-packages — новый пакет «Пакет N». */
export async function createMealPackage(tripId: string): Promise<TripMealPlan> {
  return apiFetch<TripMealPlan>(`/trips/${tripId}/meal-packages`, {
    method: 'POST',
  })
}

/** PATCH /api/trips/:id/meal-packages/:packageId — имя и/или фактический вес. */
export async function updateMealPackage(
  tripId: string,
  packageId: string,
  patch: { name?: string; weightActualGrams?: number | null },
): Promise<TripMealPlan> {
  return apiFetch<TripMealPlan>(
    `/trips/${tripId}/meal-packages/${packageId}`,
    { method: 'PATCH', body: JSON.stringify(patch) },
  )
}

/** DELETE /api/trips/:id/meal-packages/:packageId — доли уходят каскадом. */
export async function removeMealPackage(
  tripId: string,
  packageId: string,
): Promise<TripMealPlan> {
  return apiFetch<TripMealPlan>(
    `/trips/${tripId}/meal-packages/${packageId}`,
    { method: 'DELETE' },
  )
}

/** PUT .../allocations/:productId — доли строки списком (заменяют прежние). */
export async function setMealAllocations(
  tripId: string,
  dayIndex: number,
  kind: TripMealKind,
  productId: number,
  allocations: MealAllocationInput[],
): Promise<TripMealPlan> {
  return apiFetch<TripMealPlan>(
    `${mealPath(tripId, dayIndex, kind)}/allocations/${productId}`,
    { method: 'PUT', body: JSON.stringify({ allocations }) },
  )
}

/** PUT .../kulek — кулёк приёма: включить или выключить. */
export async function setMealKulek(
  tripId: string,
  dayIndex: number,
  kind: TripMealKind,
  enabled: boolean,
): Promise<TripMealPlan> {
  return apiFetch<TripMealPlan>(`${mealPath(tripId, dayIndex, kind)}/kulek`, {
    method: 'PUT',
    body: JSON.stringify({ enabled }),
  })
}

// ─────────────────────── чек-лист покупок ───────────────────────

/** GET /api/trips/:id/meal-checks — проекция раскладки и отметки. */
export async function fetchMealChecks(tripId: string): Promise<TripMealCheck[]> {
  const response = await apiFetch<{ checks: TripMealCheck[] }>(
    `/trips/${tripId}/meal-checks`,
  )

  return response.checks
}

/** PUT /api/trips/:id/meal-checks/:productId — отметка чек-листа. */
export async function updateMealCheck(
  tripId: string,
  productId: number,
  patch: {
    isBought?: boolean
    isHome?: boolean
    boughtAmount?: number | null
    /**
     * Кто купил (26.11.2026, §5.9 `meals.md`): по умолчанию — текущий
     * аккаунт. Модалка списка общих продуктов даёт выбрать любого участника
     * похода, включая виртуального; сервер проверяет, что он в составе.
     */
    boughtByUserId?: string
  },
): Promise<TripMealCheck[]> {
  const response = await apiFetch<{ checks: TripMealCheck[] }>(
    `/trips/${tripId}/meal-checks/${productId}`,
    { method: 'PUT', body: JSON.stringify(patch) },
  )

  return response.checks
}

/** PUT .../dishes/:mealDishId/exclusions — убрать ингредиенты в этом приёме. */
export async function setMealDishExclusions(
  tripId: string,
  dayIndex: number,
  kind: TripMealKind,
  mealDishId: string,
  productIds: number[],
): Promise<TripMealPlan> {
  return apiFetch<TripMealPlan>(
    `${mealPath(tripId, dayIndex, kind)}/dishes/${mealDishId}/exclusions`,
    { method: 'PUT', body: JSON.stringify({ productIds }) },
  )
}

// ─────────────────────── моя еда: отдельное питание ───────────────────────

/**
 * Личная еда участника, который питается отдельно.
 *
 * Отдельные адреса, а не флаг в общих: сервер всегда берёт владельца из
 * токена, поэтому чужой личный слой попросить нечем. Списков два — общий
 * и свой, — и они не пересекаются.
 */
function myMealPath(
  tripId: string,
  dayIndex: number,
  kind: TripMealKind,
): string {
  return `/trips/${tripId}/my-meals/${dayIndex}/${kind}`
}

/** GET /api/trips/:id/my-meal-plan — личная раскладка и фасовка. */
export async function fetchMyMealPlan(tripId: string): Promise<TripMealPlan> {
  return apiFetch<TripMealPlan>(`/trips/${tripId}/my-meal-plan`)
}

/** POST .../my-meals/:day/:kind/dishes — блюдо из книги в личный приём. */
export async function addMyMealDish(
  tripId: string,
  dayIndex: number,
  kind: TripMealKind,
  dishId: string,
): Promise<TripMealPlan> {
  return apiFetch<TripMealPlan>(`${myMealPath(tripId, dayIndex, kind)}/dishes`, {
    method: 'POST',
    body: JSON.stringify({ dishId }),
  })
}

/** DELETE .../my-meals/:day/:kind/dishes/:mealDishId — убрать блюдо. */
export async function removeMyMealDish(
  tripId: string,
  dayIndex: number,
  kind: TripMealKind,
  mealDishId: string,
): Promise<TripMealPlan> {
  return apiFetch<TripMealPlan>(
    `${myMealPath(tripId, dayIndex, kind)}/dishes/${mealDishId}`,
    { method: 'DELETE' },
  )
}

/** PUT .../my-meals/:day/:kind/dishes/:mealDishId/exclusions — «это я не ем». */
export async function setMyMealDishExclusions(
  tripId: string,
  dayIndex: number,
  kind: TripMealKind,
  mealDishId: string,
  productIds: number[],
): Promise<TripMealPlan> {
  return apiFetch<TripMealPlan>(
    `${myMealPath(tripId, dayIndex, kind)}/dishes/${mealDishId}/exclusions`,
    { method: 'PUT', body: JSON.stringify({ productIds }) },
  )
}

/** POST .../my-meals/:day/:kind/lines — продукт в личный приём. */
export async function addMyMealLine(
  tripId: string,
  dayIndex: number,
  kind: TripMealKind,
  payload: { amount: number; name?: string; catalogProductId?: number },
): Promise<TripMealPlan> {
  return apiFetch<TripMealPlan>(`${myMealPath(tripId, dayIndex, kind)}/lines`, {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

/** DELETE .../my-meals/:day/:kind/lines/:productId — убрать строку. */
export async function removeMyMealLine(
  tripId: string,
  dayIndex: number,
  kind: TripMealKind,
  productId: number,
): Promise<TripMealPlan> {
  return apiFetch<TripMealPlan>(
    `${myMealPath(tripId, dayIndex, kind)}/lines/${productId}`,
    { method: 'DELETE' },
  )
}

/** GET /api/trips/:id/my-meal-checks — мой список покупок. */
export async function fetchMyMealChecks(
  tripId: string,
): Promise<TripMealCheck[]> {
  const response = await apiFetch<{ checks: TripMealCheck[] }>(
    `/trips/${tripId}/my-meal-checks`,
  )

  return response.checks
}

/** PUT /api/trips/:id/my-meal-checks/:productId — отметка личного списка. */
export async function updateMyMealCheck(
  tripId: string,
  productId: number,
  patch: { isBought?: boolean; isHome?: boolean; boughtAmount?: number | null },
): Promise<TripMealCheck[]> {
  const response = await apiFetch<{ checks: TripMealCheck[] }>(
    `/trips/${tripId}/my-meal-checks/${productId}`,
    { method: 'PUT', body: JSON.stringify(patch) },
  )

  return response.checks
}

// ─────────────────────────── трансфер похода ───────────────────────────

/**
 * Все ручки «Трансфера» возвращают вкладку целиком.
 *
 * Так решил бэкенд: на экране занятые места, заявки и состав карточек —
 * числа от двух таблиц, и собирать их из частичного ответа значит однажды
 * показать «3 из 5» там, где «4 из 5». Поэтому ни одна функция здесь
 * не возвращает что-то кроме `TripTransfer`.
 */

/** Общий путь карточки: `/trips/:id/transfer/legs/:legId`. */
function legPath(tripId: string, legId: string): string {
  return `/trips/${tripId}/transfer/legs/${legId}`
}

/** GET /api/trips/:id/transfer — вкладка целиком. */
export async function fetchTripTransfer(tripId: string): Promise<TripTransfer> {
  return apiFetch<TripTransfer>(`/trips/${tripId}/transfer`)
}

/**
 * POST /api/trips/:id/transfer/legs — новая карточка перемещения.
 *
 * Сторона задаётся здесь, а не отдельным адресом: на экране две области,
 * и «Добавить трансфер» в каждой кладёт карточку в свой список.
 */
export async function createTransferLeg(
  tripId: string,
  input: TransferLegInput,
): Promise<TripTransfer> {
  return apiFetch<TripTransfer>(`/trips/${tripId}/transfer/legs`, {
    method: 'POST',
    body: JSON.stringify(input),
  })
}

/** PATCH .../legs/:legId — правка карточки: три состояния поля, как у похода. */
export async function updateTransferLeg(
  tripId: string,
  legId: string,
  patch: Partial<TransferLegInput>,
): Promise<TripTransfer> {
  return apiFetch<TripTransfer>(legPath(tripId, legId), {
    method: 'PATCH',
    body: JSON.stringify(patch),
  })
}

/** DELETE .../legs/:legId — убрать карточку вместе с пассажирами. */
export async function removeTransferLeg(
  tripId: string,
  legId: string,
): Promise<TripTransfer> {
  return apiFetch<TripTransfer>(legPath(tripId, legId), { method: 'DELETE' })
}

/**
 * POST .../legs/:legId/join — присоединиться.
 *
 * На рейс человек попадает в карточку сразу, на чужое ТС — заявкой:
 * принимает владелец. Это решает бэкенд, ответ несёт `joinStatus`.
 */
export async function joinTransferLeg(
  tripId: string,
  legId: string,
): Promise<TripTransfer> {
  return apiFetch<TripTransfer>(`${legPath(tripId, legId)}/join`, { method: 'POST' })
}

/** POST .../passengers — посадить человека: владелец ТС или право вкладки. */
export async function addTransferPassenger(
  tripId: string,
  legId: string,
  userId: string,
): Promise<TripTransfer> {
  return apiFetch<TripTransfer>(`${legPath(tripId, legId)}/passengers`, {
    method: 'POST',
    body: JSON.stringify({ userId }),
  })
}

/** POST .../passengers/:userId/accept — принять заявку. */
export async function acceptTransferPassenger(
  tripId: string,
  legId: string,
  userId: string,
): Promise<TripTransfer> {
  return apiFetch<TripTransfer>(`${legPath(tripId, legId)}/passengers/${userId}/accept`, {
    method: 'POST',
  })
}

/** DELETE .../passengers/:userId — уйти самому или убрать человека. */
export async function removeTransferPassenger(
  tripId: string,
  legId: string,
  userId: string,
): Promise<TripTransfer> {
  return apiFetch<TripTransfer>(`${legPath(tripId, legId)}/passengers/${userId}`, {
    method: 'DELETE',
  })
}

// ───────────────────────────── ночёвки похода ─────────────────────────────

/**
 * Все ручки «Ночёвок» возвращают вкладку целиком — тот же контракт, что
 * у «Трансфера»: на экране ночи, варианты и кто где живёт, а это числа
 * от трёх таблиц. Собрать их из частичного ответа значит однажды показать
 * «3 из 5» там, где «4 из 5».
 */

/** Общий путь вкладки: `/trips/:id/route`. */
function routePath(tripId: string): string {
  return `/trips/${tripId}/route`
}

/** GET /api/trips/:id/route — вкладка «Ночёвки» целиком. Видят участники. */
export async function fetchTripRoute(tripId: string): Promise<TripRoute> {
  return apiFetch<TripRoute>(routePath(tripId))
}

/**
 * PUT /api/trips/:id/route/nights — сохранить таблицу ночей целиком.
 *
 * Уходит не «изменённая ночь», а все ночи по номерам: правила сервер
 * проверяет на ночи целиком, а клиенту не нужно помнить, что удалять.
 * Экран применяет правку на лету (01.11.2026), поэтому этот запрос
 * вызывается на каждое изменение, а не кнопкой «Сохранить».
 * Распределение людей правку переживает: оно висит на палатках.
 */
export async function saveRouteNights(
  tripId: string,
  nights: RouteNightInput[],
): Promise<TripRoute> {
  return apiFetch<TripRoute>(`${routePath(tripId)}/nights`, {
    method: 'PUT',
    body: JSON.stringify({ nights }),
  })
}

/**
 * POST /api/trips/:id/route/sleeping — добавить себе спальник или коврик.
 *
 * Личная секция (01.11.2026): вещь берётся из своего каталога и только
 * типов «Спальник» или «Коврик». Ответ — вкладка целиком.
 */
export async function addRouteSleeping(
  tripId: string,
  gearItemId: string,
): Promise<TripRoute> {
  return apiFetch<TripRoute>(`${routePath(tripId)}/sleeping`, {
    method: 'POST',
    body: JSON.stringify({ gearItemId }),
  })
}

/** DELETE .../route/sleeping/:sleepingId — убрать свою вещь из ночёвки. */
export async function removeRouteSleeping(
  tripId: string,
  sleepingId: string,
): Promise<TripRoute> {
  return apiFetch<TripRoute>(`${routePath(tripId)}/sleeping/${sleepingId}`, {
    method: 'DELETE',
  })
}

/**
 * PUT /api/trips/:id/route/lodgers/:userId — посадить человека в палатку.
 *
 * Заявку или сразу место решает сервер: себя в свою палатку или тому, кто
 * ведёт вкладку, — сразу жить; себя в чужую — заявкой хозяину. Фронт не
 * угадывает, иначе на экране «живёт» появилось бы без согласия хозяина.
 */
export async function lodgeRoute(
  tripId: string,
  userId: string,
  tentGearId: string,
): Promise<TripRoute> {
  return apiFetch<TripRoute>(`${routePath(tripId)}/lodgers/${userId}`, {
    method: 'PUT',
    body: JSON.stringify({ tentGearId }),
  })
}

/** POST .../lodgers/:userId/accept — принять заявку в палатку. */
export async function acceptRouteLodger(
  tripId: string,
  userId: string,
): Promise<TripRoute> {
  return apiFetch<TripRoute>(`${routePath(tripId)}/lodgers/${userId}/accept`, {
    method: 'POST',
  })
}

/** DELETE .../lodgers/:userId — освободить место. Повтор ничего не ломает. */
export async function releaseRouteLodger(
  tripId: string,
  userId: string,
): Promise<TripRoute> {
  return apiFetch<TripRoute>(`${routePath(tripId)}/lodgers/${userId}`, {
    method: 'DELETE',
  })
}

/**
 * PUT /api/trips/:id/photo — поставить или заменить фото похода (06.12.2026).
 *
 * Файл — уже квадрат 400×400 JPEG (`utils/photo.ts`). Право — только автор
 * похода; соорганизатор получит 403 от сервера. Возвращает поход целиком:
 * карточка сразу берёт новый `photoUrl`.
 */
export async function uploadTripPhoto(
  tripId: string,
  file: Blob,
): Promise<Trip> {
  const form = new FormData()
  form.append('file', file, 'photo.jpg')

  return apiFetch<Trip>(`/trips/${tripId}/photo`, {
    method: 'PUT',
    body: form,
  })
}

/** DELETE /api/trips/:id/photo — убрать фото похода. Только автор. */
export async function deleteTripPhoto(tripId: string): Promise<void> {
  return apiFetch<void>(`/trips/${tripId}/photo`, { method: 'DELETE' })
}

// ─────────────────── предложения обложки (12.12.2026) ───────────────────

/**
 * POST /api/trips/:id/cover-proposals — предложить фото обложки.
 *
 * `id` — UUID с устройства: повторная отправка (обрыв, двойной клик)
 * идемпотентна. Ответ — вся секция «Фото похода»: обложка, права и список
 * предложений, чтобы экран не собирал состояние из двух источников.
 */
export async function createCoverProposal(
  tripId: string,
  proposalId: string,
  file: Blob,
): Promise<TripCover> {
  const form = new FormData()
  form.append('id', proposalId)
  form.append('file', file, 'photo.jpg')

  return apiFetch<TripCover>(`/trips/${tripId}/cover-proposals`, {
    method: 'POST',
    body: form,
  })
}

/** DELETE /api/trips/:id/cover-proposals/:id — убрать своё предложение. */
export async function deleteCoverProposal(
  tripId: string,
  proposalId: string,
): Promise<void> {
  return apiFetch<void>(`/trips/${tripId}/cover-proposals/${proposalId}`, {
    method: 'DELETE',
  })
}

/**
 * POST .../cover-proposals/:id/choose — «Это обложка похода».
 *
 * Только автор похода. В той же транзакции сервер ставит `trips.photo_url`
 * и удаляет остальные предложения; ответ — обновлённая секция.
 */
export async function chooseCoverProposal(
  tripId: string,
  proposalId: string,
): Promise<TripCover> {
  return apiFetch<TripCover>(
    `/trips/${tripId}/cover-proposals/${proposalId}/choose`,
    { method: 'POST' },
  )
}

/**
 * POST .../cover-proposals/keep — «Оставить выбранное» (12.12.2026).
 *
 * Только автор похода. Обложка не меняется, предложения на замену
 * удаляются; ответ — обновлённая секция.
 */
export async function keepCoverProposal(tripId: string): Promise<TripCover> {
  return apiFetch<TripCover>(`/trips/${tripId}/cover-proposals/keep`, {
    method: 'POST',
  })
}

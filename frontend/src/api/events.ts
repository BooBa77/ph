import { useAuthStore } from '@/stores/auth'

/**
 * Живые события — Server-Sent Events (06.11.2026; переписка — 24.11.2026).
 *
 * Заказчик: «пришло время SSE. Участники перетасовывают вещи и нужно видеть
 * изменения онлайн». Поток открывает вкладка, пока она на экране; событие —
 * сигнал «перечитай данные», а не сами данные (почему так — в
 * `TripEventsService` и `ConversationEventsService` на бэкенде).
 *
 * **Потоков два вида: поход и переписка.** У похода четыре адреса —
 * «Снаряжение» (`/gear/events`), «Бухгалтерия» (`/finance/events`),
 * «Питание» (`/meals/events`) и «Дневник» (`/diary/events`), — но кадры
 * и права у них общие, поэтому на поход открывается **одно** соединение
 * на все вкладки (см. `subscribeTripEvents`). Второй поток — переписка
 * (`/api/conversations/events`), и он **на человека**: чатов у человека
 * девять, а вкладка одна. Чаты похода едут по нему же: сообщения в них
 * те же самые.
 *
 * **Канал не фильтрует `scope`: фильтрует вкладка.** На бэкенде канал
 * событий один на поход (`TripEventsService`), поэтому в «Снаряжение»
 * прилетают и денежные события, и наоборот. `scope` в кадре и говорит
 * вкладке, её ли это изменение.
 *
 * **Почему `fetch`, а не `EventSource`.** Нативный `EventSource` не умеет
 * заголовки, а вход в проекте — `Authorization: Bearer`: токен пришлось бы
 * класть в query-строку, то есть в логи nginx и историю прокси. `fetch`
 * с телом-стримом умеет и заголовок, и отмену, а разбор кадров SSE —
 * несколько десятков строк ниже.
 *
 * **Почему переподключаемся сами.** `fetch`-поток, в отличие от
 * `EventSource`, не переподключается. Обрыв связи, перезапуск бэкенда
 * в dev и засыпание вкладки — обычное дело, и молча замолчавшая вкладка
 * хуже, чем лишний запрос раз в несколько секунд.
 */

/**
 * Что изменилось: снаряжение, чек-листы, деньги, питание, дневник, ночёвки,
 * трансфер, альманах, фото похода, треки похода или свойства самого похода.
 */
export type TripEventScope =
  | 'gear'
  | 'checklist'
  | 'finance'
  | 'meals'
  | 'diary'
  | 'route'
  | 'transfer'
  | 'almanac'
  | 'photos'
  | 'tracks'
  | 'trip'

/** Адрес потока: у «Снаряжения», «Бухгалтерии», «Питания» и «Дневника» свои контроллеры. */
export type TripEventChannel = 'gear' | 'finance' | 'meals' | 'diary' | 'trip'

export interface TripEvent {
  scope: TripEventScope
  /** Кто изменил: своё действие клиент уже применил и не перечитывает. */
  actorId: string
  at: string
}

/**
 * Событие «Маршрутов» (21.12.2026): правка маршрута, голос, прохождение,
 * трек или изменение списка. Кадр — только сигнал, данные карточка и
 * список перечитывают сами.
 */
export type RouteEventScope = 'route' | 'rating' | 'visits' | 'tracks' | 'list'

export interface RouteEvent {
  scope: RouteEventScope
  actorId: string
  at: string
}

/**
 * Событие топологии «Троп» (22.12.2026): граф пересобран — автор или
 * контролёр перечитывает снимок. Данные в кадре не едут: у каждого свои
 * фильтры и права, а граф один целиком.
 */
export interface TopologyEvent {
  scope: 'graph'
  actorId: string
  at: string
}

/**
 * Сигнал «лента „Анонсы“ могла измениться» (30.11.2026).
 *
 * Заказчик: «Изменения в походах, касающиеся свойств фильтра, генерируют
 * SSE, а фильтр должен реагировать онлайн — даже в режиме редактирования».
 * Кадр без данных: каждый подписчик перечитывает свой `GET /trips`
 * со своим фильтром и своими правами. id похода намеренно не едет: сигнал
 * уходит всем, а поход может быть приватным, и его id рассказал бы
 * постороннему о существовании похода.
 */
export interface AnnouncesEvent {
  kind: 'announces'
  actorId: string
  at: string
}

/**
 * Событие гео-чата (18.12.2026): новое сообщение в открытом объекте.
 *
 * Кадр несёт готовое сообщение: оно одинаково для всех, кто смотрит
 * карточку, поэтому перечитывать весь чат не нужно. Своё сообщение клиент
 * уже поставил из ответа ручки, но и кадр с тем же id просто не дублируется.
 */
export interface GeoEvent {
  /**
   * `message` — новое обычное сообщение; `chat` — чат изменился и его надо
   * перечитать (предложение фото, выбор, отказ, системная строка); `object`
   * — изменились поля или фото объекта; `removed` — объект удалён (отклонён
   * на проверке, снят по запросу и т.п.), карточку надо закрыть, а объект
   * убрать с карты. У `message` есть готовое сообщение, у остальных — только
   * факт изменения.
   */
  kind: 'message' | 'chat' | 'object' | 'removed'
  geoObjectId: string
  actorId: string
  message?: {
    id: string
    body: string
    kind: 'user' | 'system'
    createdAt: string
    author: {
      id: string
      displayName: string
      avatarUrl: string | null
    }
  }
  at: string
}

/**
 * Что произошло в переписке: пришло сообщение, диалог прочитали,
 * сообщение переписали или удалили.
 *
 * `ConversationDto` здесь не едет намеренно: он зависит от смотрящего
 * (`unreadCount`, `peer`, `peerLastReadAt`), и один объект на всех отдал бы
 * чужое непрочитанное. По `conversationId` клиент находит строку и
 * дотягивает её одним `GET /api/conversations/:id`.
 *
 * Исключение — `message_updated` и `message_deleted`: `messageId` в кадре
 * есть (у правки ещё и `body`), потому что сообщение уже лежит в открытом
 * диалоге и менять надо именно эту строку. От смотрящего эти поля
 * не зависят.
 *
 * `notifications` (24.11.2026) — сигнал «перечитай уведомления»: появилась
 * карточка панели, закрылась или ушла в архив. Отдельного потока для
 * уведомлений нет (§14.2 `topics/messages.md`), поэтому вид приезжает сюда,
 * а `conversationId` и `actorId` у него пустые: карточка не всегда привязана
 * к диалогу, а изменила её система, не человек.
 */
export type ConversationEventKind =
  | 'message'
  | 'read'
  | 'message_updated'
  | 'message_deleted'
  | 'notifications'

export interface ConversationEvent {
  conversationId: string
  kind: ConversationEventKind
  /**
   * Кто действовал: своё действие клиент уже применил и не перечитывает.
   * У системного `message_updated` (автосогласие через 72 часа) актора нет —
   * пустая строка; у правки и удаления человеком здесь его id.
   */
  actorId: string
  at: string
  /**
   * Только у `message_updated` и `message_deleted`: какое сообщение
   * изменилось или исчезло. У правки вместе с id едет новый текст.
   */
  messageId?: string
  body?: string
  /**
   * Есть только у гостевого чата публичного похода (27.11.2026).
   *
   * Такой чат видят все, поэтому кадр о сообщении в нём рассылается всем
   * подключённым, а не составу похода. У получателя строки диалога в ленте
   * может не быть (он не участник): по `tripId` стор понимает, что
   * перечитывать ленту незачем, и просто отдаёт кадр открытому чату.
   */
  tripId?: string
}

/** Паузы переподключения по попыткам; последняя повторяется. */
const RECONNECT_MS = [1000, 2000, 5000, 10_000, 15_000]

/**
 * Сколько тишины терпим, прежде чем считать поток мёртвым.
 *
 * Сервер пишет пустой комментарий раз в 25 секунд (`trip-events-stream.ts`),
 * так что минута без единого байта — это уже не «тихо в переписке»,
 * а оборванное соединение. Нужно оно потому, что **обрыв не всегда виден**:
 * 24.11.2026 на живой проверке бэкенд перезапустили посреди потока, а вкладка
 * не получила ни `loadingFailed`, ни конца ответа — dev-прокси Vite держал
 * ответ открытым, и TCP-обрыв до неё не дошёл. Клиент ждал бы вечно, и живое
 * сообщение после перезапуска не приходило бы вовсе. На мобильной сети
 * бывает то же самое: полусгнившее соединение, по которому ничего не идёт.
 */
const IDLE_TIMEOUT_MS = 60_000

/**
 * Разобрать кадр SSE на имя события и данные.
 *
 * Возвращает `null` для всего, что не несёт события: кадров `: ping`,
 * `retry: 3000` и прочих полей. Имя события отдаётся отдельно — какой
 * поток его слушает, решает вызывающий.
 */
function readSseFrame(frame: string): { name: string; data: string } | null {
  const data: string[] = []
  let eventName = ''

  for (const line of frame.split('\n')) {
    if (line === '' || line.startsWith(':')) continue

    const colon = line.indexOf(':')
    const field = colon === -1 ? line : line.slice(0, colon)
    // Один пробел после двоеточия — часть формата, а не данных.
    const value = colon === -1 ? '' : line.slice(colon + 1).replace(/^ /, '')

    if (field === 'event') eventName = value
    else if (field === 'data') data.push(value)
  }

  if (data.length === 0) return null

  return { name: eventName, data: data.join('\n') }
}

/**
 * Разобрать кадр известного потока.
 *
 * `eventName` проверяется, чтобы будущий `event: chat` не притворился
 * изменением снаряжения, а кадр переписки не был принят за событие
 * вкладки. Пустое имя допускается: так сервер писал до 12.11.2026,
 * и такие кадры должны продолжать работать.
 */
function parseFrame<T>(
  frame: string,
  eventName: string,
  isEvent: (value: unknown) => value is T,
): T | null {
  const read = readSseFrame(frame)

  if (!read) return null
  if (read.name !== '' && read.name !== eventName) return null

  try {
    const parsed: unknown = JSON.parse(read.data)

    return isEvent(parsed) ? parsed : null
  } catch {
    return null
  }
}

/**
 * Разобрать один кадр события вкладки (`event: trip`/`data: …` до пустой
 * строки).
 *
 * Возвращает `null` для всего, что не является событием вкладки: кадров
 * `: ping`, `retry: 3000`, неизвестных имён и битого JSON.
 */
export function parseSseFrame(frame: string): TripEvent | null {
  return parseFrame(frame, 'trip', isTripEvent)
}

/**
 * Разобрать один кадр события переписки (`event: conversation`).
 *
 * Отдельная функция, а не параметр у `parseSseFrame`: у потоков разная
 * проверка данных, и общий парсер пришлось бы учить обоим видам событий —
 * тогда кадр похода мог бы вернуться как событие переписки.
 */
export function parseConversationFrame(frame: string): ConversationEvent | null {
  return parseFrame(frame, 'conversation', isConversationEvent)
}

/**
 * Разобрать один кадр потока ленты «Анонсы» (`event: announces`).
 *
 * Кадр — только сигнал: `kind` защищает от чужого имени события, а данные
 * состоят из id похода, автора и времени. Ошибка в кадре не должна
 * перезапрашивать ленту, поэтому разбор строгий.
 */
export function parseAnnouncesFrame(frame: string): AnnouncesEvent | null {
  return parseFrame(frame, 'announces', isAnnouncesEvent)
}

/** Разобрать кадр потока гео-чата (`event: geo`). */
export function parseGeoFrame(frame: string): GeoEvent | null {
  return parseFrame(frame, 'geo', isGeoEvent)
}

/** Разобрать кадр потока «Маршрутов» (`event: route`). */
export function parseRouteFrame(frame: string): RouteEvent | null {
  return parseFrame(frame, 'route', isRouteEvent)
}

/** Разобрать кадр потока топологии (`event: topology`). */
export function parseTopologyFrame(frame: string): TopologyEvent | null {
  return parseFrame(frame, 'topology', isTopologyEvent)
}

/**
 * Известный ли это scope.
 *
 * `diary` добавлен 19.11.2026: тип его знал, а проверка нет — кадры дневника
 * молча выбрасывались, и подписка «Дневника» была мёртвой. `trip` —
 * свойства похода для шапки страницы. `transfer` — вкладка «Трансфер»
 * (10.12.2026): та же ошибка, что с дневником, только в другую сторону —
 * `scope` не было ни в типе, ни в подписке. `almanac` — общий текст
 * «Гостевой» (11.12.2026): правка в одном окне не появлялась у другого
 * участника без перезагрузки. `photos` — секция «Фото похода»
 * (12.12.2026): предложения обложки и её выбор. `tracks` — секция «Треки»
 * (12.12.2026): участник добавил трек или автор похода его оставил.
 */
const TRIP_EVENT_SCOPES: readonly TripEventScope[] = [
  'gear',
  'checklist',
  'finance',
  'meals',
  'diary',
  'route',
  'transfer',
  'almanac',
  'photos',
  'tracks',
  'trip',
]

function isTripEvent(value: unknown): value is TripEvent {
  if (typeof value !== 'object' || value === null) return false

  const event = value as Partial<TripEvent>

  return (
    TRIP_EVENT_SCOPES.includes(event.scope as TripEventScope) &&
    typeof event.actorId === 'string' &&
    typeof event.at === 'string'
  )
}

const ROUTE_EVENT_SCOPES: readonly RouteEventScope[] = [
  'route',
  'rating',
  'visits',
  'tracks',
  'list',
]

function isRouteEvent(value: unknown): value is RouteEvent {
  if (typeof value !== 'object' || value === null) return false

  const event = value as Partial<RouteEvent>

  return (
    ROUTE_EVENT_SCOPES.includes(event.scope as RouteEventScope) &&
    typeof event.actorId === 'string' &&
    typeof event.at === 'string'
  )
}

/** Кадр топологии: только сигнал «перечитай граф». */
function isTopologyEvent(value: unknown): value is TopologyEvent {
  if (typeof value !== 'object' || value === null) return false

  const event = value as Partial<TopologyEvent>

  return (
    event.scope === 'graph' &&
    typeof event.actorId === 'string' &&
    typeof event.at === 'string'
  )
}

/** Виды событий переписки: всё остальное — не наше. */
const CONVERSATION_EVENT_KINDS: readonly ConversationEventKind[] = [
  'message',
  'read',
  'message_updated',
  'message_deleted',
  'notifications',
]

function isConversationEvent(value: unknown): value is ConversationEvent {
  if (typeof value !== 'object' || value === null) return false

  const event = value as Partial<ConversationEvent>

  const base =
    typeof event.conversationId === 'string' &&
    CONVERSATION_EVENT_KINDS.includes(event.kind as ConversationEventKind) &&
    typeof event.actorId === 'string' &&
    typeof event.at === 'string'

  if (!base) return false

  /**
   * Правка и удаление без id сообщения бесполезны: заменить в открытом
   * диалоге нечего, а лента перечитает строку и так. Такой кадр — ошибка.
   * У правки нужен и текст: `message_deleted` тела не несёт.
   */
  if (event.kind !== 'message_updated' && event.kind !== 'message_deleted') {
    return true
  }

  if (typeof event.messageId !== 'string') return false

  return event.kind !== 'message_updated' || typeof event.body === 'string'
}

/**
 * Кадр ленты «Анонсы»: вид, автор и время. Строгая проверка — ленту
 * перезапрашивает только осмысленный сигнал.
 */
function isAnnouncesEvent(value: unknown): value is AnnouncesEvent {
  if (typeof value !== 'object' || value === null) return false

  const event = value as Partial<AnnouncesEvent>

  return (
    event.kind === 'announces' &&
    typeof event.actorId === 'string' &&
    typeof event.at === 'string'
  )
}

/** Кадр гео-чата: вид, объект, автор и само сообщение. */
function isGeoEvent(value: unknown): value is GeoEvent {
  if (typeof value !== 'object' || value === null) return false

  const event = value as Partial<GeoEvent>
  const base =
    (event.kind === 'message' ||
      event.kind === 'chat' ||
      event.kind === 'object' ||
      event.kind === 'removed') &&
    typeof event.geoObjectId === 'string' &&
    typeof event.actorId === 'string' &&
    typeof event.at === 'string'

  if (!base) return false
  if (event.kind !== 'message') return true

  const message = event.message

  return (
    typeof message === 'object' &&
    message !== null &&
    typeof message.id === 'string' &&
    typeof message.body === 'string' &&
    typeof message.createdAt === 'string' &&
    typeof message.author === 'object' &&
    message.author !== null &&
    typeof message.author.id === 'string'
  )
}

/**
 * Открыть поток и отдавать разобранные кадры — общий низ для всех потоков.
 *
 * Здесь всё, что не зависит от того, чьи это события: `Bearer`-заголовок,
 * refresh при 401, разбор кадров по пустой строке, отмена и
 * переподключение с паузами. Адрес, разбор кадра и обработчик приходят
 * снаружи — раньше это было одним `subscribeTripEvents`, и второй поток
 * (переписка) завёл бы вторую копию переподключения.
 *
 * Возвращает функцию отписки: она обрывает соединение и отменяет
 * запланированное переподключение. Вызывать обязательно при уходе
 * с экрана — иначе браузер держит поток до закрытия страницы, а сервер
 * продолжает писать в него.
 */
function openSseStream<T>(options: {
  url: string
  /** Разобрать кадр; `null` — кадр не нашего вида. */
  parse: (frame: string) => T | null
  onEvent: (event: T) => void
}): () => void {
  const controller = new AbortController()
  let attempt = 0
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null

  /** Один запрос потока с текущим токеном из store. */
  async function request(token: string | null): Promise<Response> {
    const headers = new Headers({ Accept: 'text/event-stream' })
    if (token) headers.set('Authorization', `Bearer ${token}`)

    return fetch(options.url, {
      headers,
      credentials: 'include',
      signal: controller.signal,
    })
  }

  async function connect(): Promise<void> {
    if (controller.signal.aborted) return

    try {
      let response = await request(useAuthStore().accessToken)

      /**
       * Access-токен живёт 30 минут, а поток — дольше. Отказ по `401`
       * лечится тем же refresh, что у `apiFetch`, но один раз: если и
       * после обновления 401, значит сессии нет — переподключаться
       * бессмысленно, вход покажет следующий экран.
       */
      if (response.status === 401) {
        const refreshed = await useAuthStore().refreshAccessToken()

        if (!refreshed.accessToken) return
        response = await request(refreshed.accessToken)

        if (response.status === 401) return
      }

      if (!response.ok || !response.body) {
        throw new Error(`Поток событий ответил ${response.status}`)
      }

      // Соединение установилось — следующая пауза снова начинается с 1 с.
      attempt = 0
      await readStream(response.body)
    } catch {
      // Сеть, обрыв, отмена — всё лечится переподключением. Ошибку
      // на экран не выносим: живые обновления — удобство, а не данные,
      // и красить вкладку красным из-за них незачем.
    }

    scheduleReconnect()
  }

  async function readStream(body: ReadableStream<Uint8Array>): Promise<void> {
    const reader = body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    let idle: ReturnType<typeof setTimeout> | null = null

    /**
     * Сторож тишины: любой байт (в том числе `: ping`) сдвигает срок.
     * Когда срок вышел, отменяем чтение — это закрывает поток, и
     * `connect()` штатно уходит в переподключение.
     */
    const armIdle = (): void => {
      if (idle !== null) clearTimeout(idle)

      idle = setTimeout(() => {
        idle = null
        void reader.cancel().catch(() => undefined)
      }, IDLE_TIMEOUT_MS)
    }

    armIdle()

    try {
      for (;;) {
        const { value, done } = await reader.read()
        if (done) return

        // Байты пришли — поток жив, даже если это только heartbeat.
        armIdle()

        // Кадры разделяются пустой строкой. CRLF приводим к LF сразу:
        // сервер пишет `\n`, но прокси вправе переписать перевод строки.
        buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n')

        let boundary = buffer.indexOf('\n\n')
        while (boundary !== -1) {
          const event = options.parse(buffer.slice(0, boundary))
          buffer = buffer.slice(boundary + 2)
          if (event) options.onEvent(event)

          boundary = buffer.indexOf('\n\n')
        }
      }
    } finally {
      if (idle !== null) clearTimeout(idle)
      reader.releaseLock()
    }
  }

  function scheduleReconnect(): void {
    if (controller.signal.aborted || reconnectTimer !== null) return

    const delay = RECONNECT_MS[Math.min(attempt, RECONNECT_MS.length - 1)]
    attempt += 1

    reconnectTimer = setTimeout(() => {
      reconnectTimer = null
      void connect()
    }, delay)
  }

  void connect()

  return () => {
    controller.abort()
    if (reconnectTimer !== null) {
      clearTimeout(reconnectTimer)
      reconnectTimer = null
    }
  }
}

/** Подписчики одного похода и их общее соединение. */
interface TripEventStream {
  listeners: Set<(event: TripEvent) => void>
  stop: () => void
}

/**
 * По походу — **одно** соединение, сколько бы вкладок его ни слушало.
 *
 * Почему так (24.11.2026). На бэкенде канал событий один на поход
 * (`TripEventsService`): `/gear/events`, `/finance/events`, `/meals/events`
 * и `/diary/events` отличаются только проверкой доступа, а кадры отдают
 * одни и те же, с `scope` внутри. Значит `GET /finance/events` рядом
 * с `GET /gear/events` — это два одинаковых потока с одинаковыми кадрами.
 *
 * Раньше каждый экран открывал свой: шапка похода — «Снаряжение», вкладка —
 * свой канал, и на «Снаряжении» в сети висели **два** `gear/events`. Поток
 * SSE — это занятое соединение HTTP/1.1, а браузер держит их к одному хосту
 * шесть на профиль. Ссылка на поход, открытая во второй вкладке, занимала
 * все шесть, и тогда **любой** запрос вставал в очередь браузера навсегда:
 * кнопка оставалась занятой, а в сети запроса не было. Поэтому соединение
 * одно на поход, а вкладки подписываются на него и разбирают кадры по
 * `scope` сами.
 *
 * Адрес берётся у **первого** подписчика: все каналы отдают одно и то же,
 * а проверка доступа у них общая — участник похода.
 */
const tripStreams = new Map<string, TripEventStream>()

/**
 * Подписаться на изменения похода.
 *
 * `channel` выбирает адрес соединения (у «Снаряжения», «Бухгалтерии»,
 * «Питания» и «Дневника» свои контроллеры), но кадры получают все
 * подписчики похода: вкладка сама смотрит на `scope`. Отписка последнего
 * закрывает поток — держать соединение без слушателей незачем.
 *
 * **Канал `trip` открыт и гостю** (28.11.2026): `GET /api/trips/:id/events`
 * проверяет видимость похода, а не участие. До этого шапка подписывалась
 * на «Снаряжение» только для состава, и у гостя смена дат, цели или
 * состава не появлялась без перезагрузки.
 */
export function subscribeTripEvents(
  tripId: string,
  onEvent: (event: TripEvent) => void,
  channel: TripEventChannel = 'gear',
): () => void {
  let stream = tripStreams.get(tripId)

  if (stream === undefined) {
    // Слушатели копятся в наборе, а поток один: кадр отдаётся всем, кто
    // подписан на поход сейчас (копия — чтобы отписка внутри обработчика
    // не сломала обход).
    const listeners = new Set<(event: TripEvent) => void>()

    const created: TripEventStream = {
      listeners,
      stop: () => undefined,
    }

    const url =
      channel === 'trip'
        ? `/api/trips/${tripId}/events`
        : `/api/trips/${tripId}/${channel}/events`

    created.stop = openSseStream({
      url,
      parse: parseSseFrame,
      onEvent: (event) => {
        for (const listener of [...listeners]) listener(event)
      },
    })

    tripStreams.set(tripId, created)
    stream = created
  }

  const shared = stream
  shared.listeners.add(onEvent)

  return () => {
    shared.listeners.delete(onEvent)

    // Ушли не все — соединение живо: вкладка сменилась, шапка осталась.
    if (shared.listeners.size > 0) return

    if (tripStreams.get(tripId) === shared) tripStreams.delete(tripId)
    shared.stop()
  }
}

/** Подписчики потока переписки: соединение на человека одно на приложение. */
interface ConversationEventStream {
  listeners: Set<(event: ConversationEvent) => void>
  stop: () => void
}

let conversationStream: ConversationEventStream | null = null

/**
 * Подписаться на события переписки — один поток на человека.
 *
 * Адрес без id: сервер берёт человека из токена, подписаться на чужой
 * поток нечем. С 24.11.2026 поток открывают **два стора** — переписка
 * (`stores/conversations.ts`, пока экран диалога держит ленту) и панель
 * уведомлений (`stores/notifications.ts`), — и кадр `notifications` едет
 * по тому же соединению (§14.2). Второй `openSseStream` был бы вторым
 * занятым соединением HTTP/1.1 из шести, которые держит браузер; поэтому
 * соединение здесь одно, а подписчики копятся в наборе — так же, как
 * у `subscribeTripEvents` на поход.
 *
 * Отписка последнего закрывает поток: держать соединение без слушателей
 * незачем.
 */
export function subscribeConversationEvents(
  onEvent: (event: ConversationEvent) => void,
): () => void {
  if (conversationStream === null) {
    const listeners = new Set<(event: ConversationEvent) => void>()

    const created: ConversationEventStream = {
      listeners,
      stop: () => undefined,
    }

    created.stop = openSseStream({
      url: '/api/conversations/events',
      parse: parseConversationFrame,
      // Копия набора: отписка внутри обработчика не должна ломать обход.
      onEvent: (event) => {
        for (const listener of [...listeners]) listener(event)
      },
    })

    conversationStream = created
  }

  const shared = conversationStream
  shared.listeners.add(onEvent)

  return () => {
    shared.listeners.delete(onEvent)

    // Ушёл не весь поток — соединение живо: другой стор ещё смотрит.
    if (shared.listeners.size > 0) return

    if (conversationStream === shared) conversationStream = null
    shared.stop()
  }
}

/** Подписчики потока ленты «Анонсы»: одно соединение на приложение. */
interface AnnouncesEventStream {
  listeners: Set<(event: AnnouncesEvent) => void>
  stop: () => void
}

let announcesStream: AnnouncesEventStream | null = null

/**
 * Подписаться на изменения ленты «Анонсы» (30.11.2026).
 *
 * Канал один на всех и не несёт данных: сервер шлёт «перечитай», а страница
 * сама решает, что перечитать. Подписка живёт, пока открыта «Анонсы», —
 * в том числе **когда раскрыт редактор**: там живой предпросмотр, и он
 * должен обновляться так же, как лента.
 *
 * Соединение одно на приложение: если страницу откроют в двух местах,
 * второй `openSseStream` занял бы ещё один слот HTTP/1.1 из шести.
 */
export function subscribeGeoEvents(
  objectId: string,
  onEvent: (event: GeoEvent) => void,
): () => void {
  const controller = { stop: (): void => undefined }
  controller.stop = openSseStream({
    url: `/api/geo/objects/${encodeURIComponent(objectId)}/events`,
    parse: parseGeoFrame,
    onEvent,
  })
  return () => controller.stop()
}

interface RouteEventStream {
  listeners: Set<(event: RouteEvent) => void>
  stop: () => void
}

const routeStreams = new Map<string, RouteEventStream>()

/**
 * Подписаться на изменения одного маршрута (21.12.2026).
 *
 * Одно соединение на маршрут, как у похода: карточка, голос, прохождения
 * и треки получают один поток и сами решают, что перечитать по `scope`.
 * Отписка последнего закрывает соединение.
 */
export function subscribeRouteEvents(
  routeId: string,
  onEvent: (event: RouteEvent) => void,
): () => void {
  let stream = routeStreams.get(routeId)

  if (stream === undefined) {
    const listeners = new Set<(event: RouteEvent) => void>()
    const created: RouteEventStream = {
      listeners,
      stop: () => undefined,
    }

    created.stop = openSseStream({
      url: `/api/routes/${encodeURIComponent(routeId)}/events`,
      parse: parseRouteFrame,
      onEvent: (event) => {
        for (const listener of [...listeners]) listener(event)
      },
    })

    routeStreams.set(routeId, created)
    stream = created
  }

  const shared = stream
  shared.listeners.add(onEvent)

  return () => {
    shared.listeners.delete(onEvent)
    if (shared.listeners.size > 0) return

    if (routeStreams.get(routeId) === shared) routeStreams.delete(routeId)
    shared.stop()
  }
}

interface RouteListStream {
  listeners: Set<(event: RouteEvent) => void>
  stop: () => void
}

let routeListStream: RouteListStream | null = null

/** Общий поток списка «Маршрутов»: одно соединение на приложение. */
export function subscribeRouteListEvents(
  onEvent: (event: RouteEvent) => void,
): () => void {
  if (routeListStream === null) {
    const listeners = new Set<(event: RouteEvent) => void>()
    const created: RouteListStream = {
      listeners,
      stop: () => undefined,
    }

    created.stop = openSseStream({
      url: '/api/routes/events',
      parse: parseRouteFrame,
      onEvent: (event) => {
        for (const listener of [...listeners]) listener(event)
      },
    })

    routeListStream = created
  }

  const shared = routeListStream
  shared.listeners.add(onEvent)

  return () => {
    shared.listeners.delete(onEvent)
    if (shared.listeners.size > 0) return

    if (routeListStream === shared) routeListStream = null
    shared.stop()
  }
}

interface TopologyEventStream {
  listeners: Set<(event: TopologyEvent) => void>
  stop: () => void
}

let topologyStream: TopologyEventStream | null = null

/** Общий поток топологии: граф один на приложение — одно соединение. */
export function subscribeTopologyEvents(
  onEvent: (event: TopologyEvent) => void,
): () => void {
  if (topologyStream === null) {
    const listeners = new Set<(event: TopologyEvent) => void>()
    const created: TopologyEventStream = {
      listeners,
      stop: () => undefined,
    }

    created.stop = openSseStream({
      url: '/api/topology/events',
      parse: parseTopologyFrame,
      onEvent: (event) => {
        for (const listener of [...listeners]) listener(event)
      },
    })

    topologyStream = created
  }

  const shared = topologyStream
  shared.listeners.add(onEvent)

  return () => {
    shared.listeners.delete(onEvent)
    if (shared.listeners.size > 0) return

    if (topologyStream === shared) topologyStream = null
    shared.stop()
  }
}

export function subscribeAnnouncesEvents(
  onEvent: (event: AnnouncesEvent) => void,
): () => void {
  if (announcesStream === null) {
    const listeners = new Set<(event: AnnouncesEvent) => void>()

    const created: AnnouncesEventStream = {
      listeners,
      stop: () => undefined,
    }

    created.stop = openSseStream({
      url: '/api/trips/announces/events',
      parse: parseAnnouncesFrame,
      // Копия набора: отписка внутри обработчика не должна ломать обход.
      onEvent: (event) => {
        for (const listener of [...listeners]) listener(event)
      },
    })

    announcesStream = created
  }

  const shared = announcesStream
  shared.listeners.add(onEvent)

  return () => {
    shared.listeners.delete(onEvent)

    if (shared.listeners.size > 0) return

    if (announcesStream === shared) announcesStream = null
    shared.stop()
  }
}

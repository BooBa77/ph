/**
 * Типы и словари походов на фронте.
 *
 * Значения словарей — ровно те строки, что принимает и отдаёт бэкенд
 * (`trip.types.ts` на бэкенде). Русские подписи живут только здесь:
 * бэкенд отдаёт значения, а как их назвать человеку — дело интерфейса.
 * Меняешь набор значений — правь оба места, иначе форма предложит то,
 * что база отвергнет.
 */

import type { ProductUnit } from '@/types/meals'

/** Видимость похода. */
export const TRIP_VISIBILITIES = ['public', 'private'] as const
export type TripVisibility = (typeof TRIP_VISIBILITIES)[number]

export const TRIP_VISIBILITY_LABELS: Record<TripVisibility, string> = {
  public: 'Виден всем',
  private: 'Только участникам',
}

/**
 * Готовность похода.
 *
 * «Мечта» — это не «черновик»: поход-желание, элемент вишлиста, у которого
 * может не быть даты вовсе. «Планирую» — решение уже принято, но срок
 * ещё плавает («следующим летом»). «Решено» — конкретные даты, и только
 * здесь они обязательны: по ним считается, идёт поход сейчас или прошёл.
 *
 * От готовности зависит **способ ввода дат**, а не только подсказка:
 * у мечты и плана это месяцы или число плюс продолжительность, у решения —
 * начало и конец.
 */
export const TRIP_STATUSES = ['idea', 'planning', 'decided'] as const
export type TripStatus = (typeof TRIP_STATUSES)[number]

export const TRIP_STATUS_LABELS: Record<TripStatus, string> = {
  idea: 'Мечта',
  planning: 'Планирую',
  decided: 'Решено',
}

/**
 * Пять флажков секции «Готовность» в шаблоне фильтра (30.11.2026).
 *
 * Заказчик: «в настройках шаблона Анонса секция Готовность, нужны флаги:
 * „Мечта“, „Планируемые“, „Решённые“, „Завершённые“, „Отменённые“».
 *
 * Три первых — готовность подготовки (`trips.status`), последние два —
 * итоги жизни похода (`completed_at`, `cancelled_at`), которые статус
 * не затирают. Подписи во множественном числе — потому что это флажки
 * подборки («покажи решённые»), а не состояние одного похода в форме.
 *
 * Значения складываются по «ИЛИ», и поход попадает ровно в один флажок:
 * «решённые» на сервере — это `decided` без завершения и без отмены.
 */
export const TRIP_FILTER_STATUSES = [
  ...TRIP_STATUSES,
  'completed',
  'cancelled',
] as const

export type TripFilterStatus = (typeof TRIP_FILTER_STATUSES)[number]

export const TRIP_FILTER_STATUS_LABELS: Record<TripFilterStatus, string> = {
  idea: 'Мечта',
  planning: 'Планируемые',
  decided: 'Решённые',
  completed: 'Завершённые',
  cancelled: 'Отменённые',
}

/**
 * Что значит «когда» в фильтре ленты — значения бэкенда (`TRIP_WHEN_VALUES`).
 *
 * Это не то же самое, что готовность: «Решено» с датой в прошлом — прошедший
 * поход, а «Мечта» без дат — бездатный. Готовность человек выбирает сам,
 * «когда» вычисляется из дат и факта.
 *
 * `weekend` — следующие выходные: ближайшие суббота и воскресенье, которые
 * ещё не начались (в сами выходные — уже следующие за ними). Считается
 * на бэкенде в поясе Прибайкалья, а не в поясе браузера.
 *
 * Порядок здесь — порядок пунктов в списке: «Следующие выходные» первыми,
 * потому что это самый частый вопрос к ленте анонсов.
 */
export const TRIP_WHEN_VALUES = [
  'weekend',
  'past_weekend',
  'ongoing',
  'upcoming',
  'past',
  'undated',
] as const
export type TripWhen = (typeof TRIP_WHEN_VALUES)[number]

export const TRIP_WHEN_LABELS: Record<TripWhen, string> = {
  weekend: 'Следующие выходные',
  past_weekend: 'Прошедшие выходные',
  ongoing: 'Идёт сейчас',
  upcoming: 'Впереди',
  past: 'Прошёл',
  undated: 'Без дат',
}

/** Месяцы для выбора «когда-нибудь»: индекс — номер месяца от единицы. */
export const MONTH_SHORT_NAMES = [
  'янв',
  'фев',
  'мар',
  'апр',
  'май',
  'июн',
  'июл',
  'авг',
  'сен',
  'окт',
  'ноя',
  'дек',
] as const

/** Автор объекта: только то, что нужно карточке. */
export interface GeoObjectAuthor {
  id: string
  displayName: string
  avatarUrl: string | null
}

/** Объект справочника — цель похода. */
export interface GeoObject {
  id: string
  name: string
  /**
   * Имя с ударением для показа (04.12.2026): «Хабара́й». Почти всегда
   * `null`; карточка показывает его в скобках рядом с рабочим именем,
   * чтобы поиск и сверка работали по имени без ударения.
   */
  nameStressed?: string | null
  type: string
  url: string | null
  /**
   * Координаты WGS 84; `null` — у источника их нет. Необязательны, потому
   * что `GeoObject` собирают и локально (например, уже выбранная цель
   * похода), а не только читают из ответа API.
   */
  latitude?: number | null
  longitude?: number | null
  /** `exact` — GPS-точка сайта, `scheme` — пересчёт со схемы (приближение). */
  coordSource?: 'exact' | 'scheme' | null
  /**
   * Зум карты nakarte.me (04.12.2026). `null` — правило карточки:
   * 13 для точных, 12 для приближённых. У озёр — 13 по умолчанию.
   */
  mapScale?: number | null
  parentId: string | null
  parentName: string | null
  /**
   * Автор объекта (05.12.2026). `null` — объект импортирован
   * с nature.baikal.ru; у такого карточка показывает ссылку на сайт,
   * а координаты уточняет картограф. Если автор есть, правит и удаляет
   * только он.
   */
  author?: GeoObjectAuthor | null
  /** Дата создания; `null` — объект был в справочнике до 05.12.2026. */
  createdAt?: string | null
  /** Мягко удалён (22.12.2026): в витринах не показывается, в истории остаётся. */
  deletedAt?: string | null
}

/**
 * Как объект подписан в списке выбора.
 *
 * С родителем, потому что имена в справочнике повторяются: на «Природе
 * Байкала» есть разные объекты с одним названием, и выбирать из списка,
 * где написано просто «Черепаха», невозможно.
 */
export function geoObjectLabel(object: GeoObject): string {
  return object.parentName ? `${object.name} · ${object.parentName}` : object.name
}

// ───────────────────── походы и люди вокруг объекта (03.12.2026) ─────────────────────

/**
 * Поход, в чьём маршруте есть объект.
 *
 * Это строка списка, а не карточка ленты: участников, короткого маршрута
 * и дат хватает, чтобы понять «кто, как и когда». Цель в строке
 * не показывается — под объектом она почти всегда совпадает с его именем
 * (замечание заказчика 03.12.2026), поэтому `title` остался только
 * запасным именем строки.
 *
 * Список — только завершённые неотменённые походы; `completedAt` поэтому
 * всегда заполнен, а поля отмены здесь нет.
 */
export interface ObjectRelationTripParticipant {
  id: string
  displayName: string
}

export interface ObjectRelationTrip {
  id: string
  title: string
  participants: ObjectRelationTripParticipant[]
  routePreview: string | null
  startsAt: string | null
  endsAt: string | null
  completedAt: string | null
}

/**
 * Человек, побывавший у объекта (04.12.2026).
 *
 * `source` говорит, откуда он здесь: завершённый поход (`trip`) или своя
 * ручная отметка «я здесь был» (`manual`). У похода дата в `lastTripAt`,
 * у ручной — частями: можно помнить только год, год и месяц или полную
 * дату, а можно не помнить вовсе (все три `null` — такие в конце списка).
 *
 * `canCancel` — у своей ручной строки: поход отменить нельзя, он факт.
 */
export interface ObjectRelationPerson {
  id: string
  displayName: string
  avatarUrl: string | null
  source: 'trip' | 'manual'
  lastTripAt: string | null
  visitYear: number | null
  visitMonth: number | null
  visitDay: number | null
  canCancel: boolean
}

/**
 * Ответ `GET /api/objects/:id/relations`.
 *
 * `total` — сколько нашлось всего. Список на сервере ограничен, поэтому
 * «Показать все (N)» берёт число отсюда, а не из длины `items`: иначе
 * кнопка обещала бы больше строк, чем пришло.
 *
 * `sharePercent` — доля бывалых от всех живых аккаунтов: «2 БЫВАЛЫХ (50,01%
 * от всех)». Считает сервер; `viewerVisited` — смотрящий уже отмечен
 * (походом или сам), и тогда кнопку «Я здесь был» показывать не надо.
 */
export interface ObjectRelations {
  trips: { items: ObjectRelationTrip[]; total: number }
  people: {
    items: ObjectRelationPerson[]
    total: number
    usersTotal: number
    sharePercent: number
    viewerVisited: boolean
  }
}

/**
 * Вариант дат — прогноз.
 *
 * Одна запись = один возможный старт. «Месяц без числа» — это «когда-нибудь
 * в июне», и это законный вариант: у мечты дата может быть не определена
 * вовсе. Продолжительность задаётся минимумом и запасом вверх: «2–3 дня» —
 * это `durationDays: 2`, `durationDelta: 1`.
 */
export interface TripDateVariantInput {
  year?: number | null
  month?: number | null
  day?: number | null
  durationDays?: number | null
  durationDelta?: number
}

/**
 * Месяц конкретного года.
 *
 * Год здесь не для красоты: «июнь» без года — это и ближайший июнь,
 * и следующий, и через пять лет, а мечта обычно про «этим летом или
 * следующим». Поэтому в примерном периоде месяц выбирается вместе
 * с годом, а не сам по себе.
 */
export interface DatePeriod {
  year: number
  month: number
}

/**
 * Черновик варианта дат в форме.
 *
 * Отличается от `TripDateVariantInput` тем, что это то, что человек видит
 * на экране: строки из полей ввода, режим («примерный период» или «точное
 * число») и прокликанные месяцы с годами. «Прокликать месяцы» — это
 * отдельный вариант на каждый выбранный месяц, поэтому здесь они лежат
 * массивом, а в запрос уезжают отдельными записями.
 */
export interface DateVariantDraft {
  id: number
  mode: 'periods' | 'exact'
  periods: DatePeriod[]
  year: string
  month: string
  day: string
  durationDays: string
  durationDelta: string
}

/** Пустой вариант: всё не заполнено, режим — примерный период. */
export function emptyVariantDraft(id: number): DateVariantDraft {
  return {
    id,
    mode: 'periods',
    periods: [],
    year: '',
    month: '',
    day: '',
    durationDays: '',
    durationDelta: '',
  }
}

/** Тело `POST /api/trips`. Организатором становится владелец токена. */ export interface CreateTripRequest {
  goalObjectId: number
  /** Короткий текст-анонс. Имя похода — это цель, а не это поле. */
  announcement?: string | null
  routeText?: string
  requirementsText?: string | null
  /** Будет ли гитара. По умолчанию нет: «не указано» и «не будет» — одно. */
  hasGuitar?: boolean
  visibility?: TripVisibility
  status?: TripStatus
  activityTypeIds?: number[]
  startsAt?: string | null
  endsAt?: string | null
  isCommercial?: boolean
  /** Официальный поход: зачётный выход по правилам. */
  isOfficial?: boolean
  /**
   * Открытое участие: участники приглашают своих и заводят людей без
   * аккаунта. По умолчанию включено.
   */
  openParticipation?: boolean
  priceRub?: number | null
  priceNote?: string | null
  /** Залог участия, рублей с человека. В балансы и «Движение денег» не входит. */
  depositRub?: number | null
  dateVariants?: TripDateVariantInput[]
  /**
   * Маршрут-основа (21.12.2026): создание похода с карточки маршрута.
   * Описание и объекты приходят в `routeText`, треки сервер копирует сам.
   */
  routeId?: string
}

/**
 * Тело `PATCH /api/trips/:id`.
 *
 * Все поля необязательны, и **отсутствие поля — не то же самое, что `null`**:
 * без поля значение остаётся прежним, а `null` его стирает. Поэтому патч
 * собирается сравнением с походом (`buildTripPatch`), а не отправкой формы
 * целиком: полная форма затёрла бы то, чего человек не касался.
 *
 * Это не `Partial<CreateTripRequest>`: у правки есть поля, которых нет
 * при создании, — факт выхода и возвращения (его отмечают после похода)
 * и «набор закрыт» (его переключают, когда он закрылся).
 */
export interface UpdateTripRequest {
  goalObjectId?: number
  announcement?: string | null
  routeText?: string
  requirementsText?: string | null
  hasGuitar?: boolean
  visibility?: TripVisibility
  status?: TripStatus
  startsAt?: string | null
  endsAt?: string | null
  /** Набор закрыт: заявки не принимаются. */
  isRecruitmentClosed?: boolean
  isCommercial?: boolean
  /** Официальный поход: зачётный выход по правилам. */
  isOfficial?: boolean
  /**
   * Открытое участие: участники приглашают своих и заводят людей без
   * аккаунта. Выключено — обе секции видит только организатор.
   */
  openParticipation?: boolean
  priceRub?: number | null
  priceNote?: string | null
  /** Залог участия, рублей с человека. `null` — залога нет. */
  depositRub?: number | null
  activityTypeIds?: number[]
  dateVariants?: TripDateVariantInput[]
}

/**
 * Поход в том виде, в каком его отдаёт API.
 *
 * `id` и `goalObjectId` — строки: в базе это `bigint`, и `node-postgres`
 * отдаёт его строкой, чтобы значения больше 2^53 не теряли точность.
 */
export interface Trip {
  id: string
  organizerUserId: string
  /**
   * Имя организатора. Заполняет лента походов — из него собирается строка
   * предпросмотра фильтра «даты · цель · организатор». В остальных ответах
   * `null` (связь не подгружается), поэтому поле необязательное: в старой
   * офлайн-копии его тоже нет.
   */
  organizerName?: string | null
  goalObjectId: string
  goalObject: {
    id: string
    name: string
    type: string
    url: string | null
  } | null
  announcement: string | null
  /**
   * Фото похода — квадрат 400×400 (06.12.2026): обложка Альманаха
   * и карточка в списках. `null` — заглушка. Необязательное: в офлайн-копии
   * лежат ответы, записанные до обновления.
   */
  photoUrl?: string | null
  routeText: string
  /** Маршрут-основа похода (`trips.route_id`), если поход создан по нему. */
  routeId?: string | null
  requirementsText: string | null
  /** Будет ли гитара. */
  hasGuitar: boolean
  visibility: TripVisibility
  isRecruitmentClosed: boolean
  activityTypeIds: number[]
  status: TripStatus
  startsAt: string | null
  endsAt: string | null
  /**
   * Прогноз дат. Нужен форме правки: без него смена готовности с «Мечты»
   * на «Планирую» показывала бы пустую продолжительность и стирала её
   * при сохранении.
   */
  dateVariants: TripDateVariantInput[]
  isCommercial: boolean
  /** Официальный поход: зачётный выход по правилам. */
  isOfficial: boolean
  /**
   * Открытое участие: участники приглашают своих и заводят людей без
   * аккаунта. `false` — секции «Пригласить» и «Люди без аккаунта» видит
   * только организатор.
   */
  openParticipation: boolean
  priceRub: number | null
  priceNote: string | null
  /**
   * Залог участия, рублей с человека. `null` — залога нет, и блок залога
   * в «Бухгалтерии» не рисуется. В балансы похода не входит.
   *
   * Необязательное в типе намеренно: в офлайн-копии на устройстве лежат
   * ответы, записанные до 17.11.2026, и в них поля нет. Новый код читает
   * отсутствие как «залога нет», а не падает на старой копии.
   */
  depositRub?: number | null
  /**
   * Поход завершён решением автора (20.11.2026). `null` — не завершён.
   * Отметка ставится один раз и не снимается: завершение необратимо.
   * После неё правится только «Дневник» и «Бухгалтерия» (новые чеки).
   *
   * Необязательное в типе по той же причине, что `depositRub`: в копиях
   * на устройстве лежат ответы без этого поля.
   */
  completedAt?: string | null
  /**
   * Пора спросить автора «поход состоялся?» — и можно завершить поход.
   *
   * Считает сервер: только автор, только после `endsAt`, только когда все
   * идущие отметили «вернулся» и поход ещё не завершён. Фронт по этому
   * флагу показывает и вопрос при входе, и кнопку «Завершить поход».
   */
  canComplete?: boolean
  /** Когда поход отменён. В ленту отменённые не попадают, но по id видны. */
  cancelledAt: string | null
  createdAt: string
  updatedAt: string
}

/**
 * Порядок ленты (30.11.2026): `starts` — сначала ближайшие, `edited` —
 * по последнему редактированию свойств, которые наблюдаются фильтрами.
 */
export const TRIP_LIST_SORTS = ['starts', 'edited'] as const
export type TripListSort = (typeof TRIP_LIST_SORTS)[number]

/**
 * Фильтры `GET /api/trips`.
 *
 * Все необязательны, и **отсутствие параметра — это не то же самое, что
 * `false`**: без `isCommercial` вернутся и коммерческие, и нет, а с
 * `isCommercial=false` — только некоммерческие. Поэтому «любое значение»
 * в интерфейсе означает «не отправлять параметр», а не `false`.
 *
 * `mine` — три состояния: `true` — только мои, `false` — только чужие,
 * без параметра — все видимые.
 */
export interface TripListQuery {
  /**
   * Объект справочника: поход, у которого это цель **или** который
   * упоминает его в маршруте. Один параметр, а не два: человеку, который
   * ищет походы про Витязь, не важно, целью он был или пунктом маршрута.
   */
  objectId?: number
  activityTypeId?: number
  status?: TripStatus
  isCommercial?: boolean
  isOfficial?: boolean
  /**
   * «Когда». Массив — для шаблона фильтра: значения складываются по «ИЛИ».
   * Одиночное значение осталось ради старых ссылок.
   */
  when?: TripWhen | TripWhen[]
  mine?: boolean
  organizerUserId?: string
  /**
   * Только походы, которые хранятся на устройстве: решённые, ещё
   * не закончившиеся и где я иду. Считает сервер (`TripListQueryDto.offline`),
   * потому что «иду» — это статус участия, а его в DTO похода нет.
   */
  offline?: boolean
  limit?: number
  offset?: number

  // ── многозначные свойства шаблона (28.11.2026) ──────────────────────────
  /** Типы активности: «ИЛИ» внутри свойства. */
  activityTypeIds?: number[]
  /** Готовность: пять состояний, «ИЛИ» внутри свойства. */
  statuses?: TripFilterStatus[]
  /**
   * Порядок ленты: `starts` — сначала ближайшие (у «Моих походов»),
   * `edited` — по последнему редактированию свойств, которые наблюдаются
   * фильтрами (у «Анонсов» и уведомлений).
   */
  sort?: TripListSort
  /** Цели: цель похода или упоминание в маршруте, «ИЛИ». */
  goalObjectIds?: string[]
  /** Произвольные диапазоны дат `ГГГГ-ММ-ДД..ГГГГ-ММ-ДД`. */
  range?: string[]
  /** Люди, которые идут в походе («хотя бы один»). */
  interestingUserIds?: string[]
  /** Люди, походы с которыми скрываются; сильнее «интересных». */
  excludedUserIds?: string[]
  /** Открытое участие (чекбокс заказчика). */
  openParticipation?: boolean
  /** Есть ли в походе хоть одна ночёвка. */
  hasOvernight?: boolean
}

/** Ответ `GET /api/trips`: страница ленты и сколько всего подходит. */
export interface TripListResponse {
  trips: Trip[]
  total: number
}

// ───────────────────── шаблоны фильтра ленты (28.11.2026) ─────────────────────

/**
 * Даты фильтра: три пресета заказчика и произвольный диапазон.
 *
 * Значения одного свойства складываются по «ИЛИ»: «следующие выходные
 * **или** первая неделя июля». Коды пресетов совпадают с `when` ленты,
 * поэтому шаблон разворачивается в те же параметры без перевода.
 */
export const TRIP_FILTER_DATE_PRESETS = ['weekend', 'past_weekend', 'ongoing'] as const
export type TripFilterDatePreset = (typeof TRIP_FILTER_DATE_PRESETS)[number]

export interface TripFilterDatePresetValue {
  kind: TripFilterDatePreset
}

export interface TripFilterDateRange {
  kind: 'range'
  /** Первый день, `ГГГГ-ММ-ДД`. */
  from: string
  /** Последний день, `ГГГГ-ММ-ДД`, включительно. */
  to: string
}

export type TripFilterDate = TripFilterDatePresetValue | TripFilterDateRange

/**
 * Значения шаблона. `null` и пустой массив — «любое»: параметр в запрос
 * не уходит (это не то же самое, что `false`).
 */
export interface TripFilterValues {
  isCommercial: boolean | null
  isOfficial: boolean | null
  /** Чекбокс «открытое участие». */
  openParticipation: boolean | null
  /** Есть ли в походе хоть одна ночёвка. */
  hasOvernight: boolean | null
  activityTypeIds: number[]
  goalObjectIds: string[]
  statuses: TripFilterStatus[]
  dates: TripFilterDate[]
  interestingUserIds: string[]
  excludedUserIds: string[]
}

/** Человек в шаблоне: чипсу нужны имя и аватарка. */
export interface TripFilterPerson {
  id: string
  displayName: string
  avatarUrl: string | null
}

/** Шаблон фильтра в ответе API. */
export interface TripFilter {
  id: string
  name: string
  values: TripFilterValues
  notify: boolean
  interestingUsers: TripFilterPerson[]
  excludedUsers: TripFilterPerson[]
  createdAt: string
  updatedAt: string
}

/**
 * Текущий фильтр человека (30.11.2026).
 *
 * Живёт в БД, а не в памяти устройства: одна строка на человека, поэтому
 * правка, применённая на одном устройстве, видна на другом. `baseFilterId` —
 * шаблон, из которого пришли значения; `null` — фильтр собран без шаблона.
 */
export interface TripFilterState {
  values: TripFilterValues
  baseFilterId: string | null
  notify: boolean
  interestingUsers: TripFilterPerson[]
  excludedUsers: TripFilterPerson[]
  updatedAt: string
}

/**
 * Секция правой колонки «походы по шаблону» (30.11.2026).
 *
 * Заказчик: «Этот функционал о шаблонах, у которых указан флаг „Уведомлять
 * о походах по этому фильтру“». Секция — не карточка уведомления: в ней нет
 * события, только сколько походов подходит под шаблон и первые пять строк.
 * Поэтому она живёт отдельным списком, а не в `GET /api/notifications`:
 * карточки закрываются и архивируются, а счётчик по шаблону — нет.
 *
 * `key` — `watch-<id шаблона>` или `watch-draft` для черновика редактора;
 * он же ключ свёрнутости в `localStorage` и `data-test`.
 */
export interface FilterWatchSection {
  key: string
  /** Шаблон-исходник; `null` — фильтр собран без шаблона. */
  filterId: string | null
  name: string
  /** Сколько походов нашлось всего (не только показанные). */
  total: number
  /** Первые пять строк: больше в колонку не помещается. */
  trips: Trip[]
  /** Адрес «Анонсов» с этим фильтром — кнопка «Открыть список походов». */
  query: Record<string, string | string[]>
  /** Значения из открытого редактора, а не сохранённый шаблон. */
  draft: boolean
}

/** Курсор свежести одного чата: id последнего сообщения. */
export interface TripChatCursor {
  kind: ChatKind
  lastMessageId: string | null
}

/**
 * Ответ `GET /api/trips/:id/cache-state` — «насколько свежа копия».
 *
 * Не данные похода: только отметка для сверки кэша. `contentRevision` —
 * строка, потому что в базе `bigint`; сравнивается как строка, чтобы
 * не терять точность на больших значениях.
 */
export interface TripCacheState {
  contentRevision: string
  contentUpdatedAt: string
  chats: TripChatCursor[]
}

/**
 * Тип похода — строка общего справочника активностей из группы «Туризм».
 *
 * Отдельного словаря у похода нет: «Пеший поход», «Альпинизм», «Велосипед»
 * лежат там же, где активности календаря, и место сужает `scope` группы
 * (см. `docs/ph/trip-tabs.md`). Фронт получает готовый список с
 * `GET /api/trips/types` — с подписями и ключами иконок, а не одни id.
 */
export interface TripTypeOption {
  id: number
  /** Машинный код: по нему узнаём тип по умолчанию, не глядя на порядок. */
  code: string
  label: string
  /** Ключ иконки из `assets/activity-icons.ts`. */
  icon: string
}

/** Ответ `GET /api/trips/types`. */
export interface TripTypeList {
  types: TripTypeOption[]
  /**
   * Тип, который подставляется неофициальному походу. Считает бэкенд:
   * «пеший поход по умолчанию» — правило домена, а не разметки чипсов.
   * `null` — в справочнике нет `trip_hiking`, и подставлять нечего.
   */
  defaultTypeId: number | null
}

/**
 * Вкладки страницы похода и права ролей на них (Ф6).
 *
 * Порядок и коды — как в бэкенде (`backend/src/trips/trip-tabs.ts`).
 * Русские подписи живут только здесь.
 *
 * **Права — на правку, а не на просмотр:** вкладки видят все участники
 * (решение заказчика 21.10.2026), гость — «Гостевую». Отдельной вкладки
 * «Инфо» нет: информация живёт в «Гостевой», она одна для всех, правка —
 * кнопкой «Редактировать» в шапке.
 */
export const TRIP_TABS = [
  'guest',
  'members',
  'sport',
  'transfer',
  'route',
  'meals',
  'gear',
  'firstAid',
  'finance',
  'diary',
] as const

export type TripTabCode = (typeof TRIP_TABS)[number]

/**
 * Подписи вкладок.
 *
 * Два кода подписям не соответствуют, и это осознанно: заказчик переименовал
 * вкладки 29.10.2026, а коды остались прежними — они записаны в
 * `role_tab_permissions` и в CHECK-е этой таблицы. `route` на экране —
 * «Ночёвки» (табор: где спим), `sport` — «Выпуск» (выпуск группы
 * на маршрут, зачётный выход по правилам Федерации). «Выпуск» приходит
 * с бэкенда только у официального похода — фронт его не дофильтровывает.
 */
export const TRIP_TAB_LABELS: Record<TripTabCode, string> = {
  guest: 'Гостевая',
  members: 'Участники',
  sport: 'Выпуск',
  transfer: 'Трансфер',
  route: 'Ночёвки',
  meals: 'Питание',
  gear: 'Снаряжение',
  firstAid: 'Аптечка',
  finance: 'Бухгалтерия',
  diary: 'Дневник',
}

/** Вкладка с правом правки: считает бэкенд по ролям и организатору. */
export interface TripTabPermission {
  code: TripTabCode
  canEdit: boolean
}

/**
 * Поход глазами гостя — вкладка «Гостевая», одна для всех.
 *
 * С 21.10.2026 информации о походе одна: состав участников и даты (решение
 * и факт) здесь тоже есть — это важная часть анонса. Места сбора нет:
 * «где встречаемся» уехало в «Трансфер».
 */
export interface GuestTrip {
  id: string
  goalObject: { id: string; name: string; type: string; url: string | null } | null
  announcement: string | null
  routeText: string
  requirementsText: string | null
  status: TripStatus
  startsAt: string | null
  endsAt: string | null
  /** Когда поход завершён: в «Гостевой» появляется секция «Альманах». */
  completedAt: string | null
  /** Когда поход отменён: номер дня не считается. */
  cancelledAt: string | null
  /** Состав: кто идёт, с ролями и статусами. */
  participants: TripParticipant[]
  isCommercial: boolean
  priceRub: number | null
  priceNote: string | null
  isOfficial: boolean
  isRecruitmentClosed: boolean
}

/** Роль из справочника: код для API, название для человека. */
export interface RoleOption {
  code: string
  name: string
}

// ─────────────────────────── переписка ───────────────────────────

/**
 * Виды чатов похода: гостевой видят все, остальные — только состав.
 *
 * Чат — тема вкладки (решение 21.10.2026): гостевой живёт на «Гостевой»,
 * членский — на «Участниках», питания — в «Питании», трансфера —
 * в «Трансфере», табора — в «Ночёвках» (29.10.2026), снаряжения —
 * в «Снаряжении» (06.11.2026), аптечки — в «Аптечке» (09.11.2026),
 * бухгалтерии — в «Бухгалтерии» (09.11.2026).
 */
export const CHAT_KINDS = [
  'trip_guest',
  'trip_members',
  'trip_meals',
  'trip_transfer',
  'trip_route',
  'trip_gear',
  'trip_first_aid',
  'trip_finance',
] as const
export type ChatKind = (typeof CHAT_KINDS)[number]

export const CHAT_KIND_LABELS: Record<ChatKind, string> = {
  trip_guest: 'Гостевой чат',
  trip_members: 'Чат участников',
  trip_meals: 'Чат питания',
  trip_transfer: 'Чат трансфера',
  trip_route: 'Чат табора',
  trip_gear: 'Чат снаряжения',
  trip_first_aid: 'Чат аптечки',
  trip_finance: 'Чат бухгалтерии',
}

/**
 * Действие в сообщении: кнопка «Подтверждаю» и поле обратной связи.
 * Ответ один — «получено»; `disputed` остался только у старых строк.
 *
 * Состояние живёт на сервере в `message_actions`; сообщение лишь ссылается
 * на действие. `canRespond` и `canRecheck` посчитаны для того, кто читает:
 * кнопки видны адресату и отправителю по разным правилам, и решает это
 * сервер, а не шаблон.
 */
export interface MessageAction {
  id: string
  /**
   * `money_received` — денежное подтверждение; `payment_request` — просьба
   * организатора зайти в «Бухгалтерию» (24.11.2026); `virtual_claim` —
   * предложение принять историю человека без аккаунта (30.11.2026),
   * у него кнопки «ОК» / «Не знаю такого». У просьбы `canRespond` всегда
   * `false`: отвечать нечем, кнопка у неё — «Перейти».
   */
  kind: string
  targetUserId: string
  state: 'pending' | 'confirmed' | 'disputed'
  payload: Record<string, unknown>
  canRespond: boolean
  canRecheck: boolean
  createdAt: string
  respondedAt: string | null
}

/** Кто упомянут в системном сообщении: имя, аватарка и ссылка. */
export interface SystemChatUser {
  id: string
  name: string
  avatarUrl: string | null
  gender: 'm' | 'f' | null
  /** Человек без аккаунта: у него нет страницы `/people/:id`. */
  isVirtual: boolean
}

/** Кусок текста: обычный или имя человека, которое станет ссылкой. */
export interface SystemChatSegment {
  text: string
  userId?: string
}

/**
 * Структура системного сообщения чата (28.11.2026).
 *
 * Заказчик просил кликабельные имена с аватаркой при наведении; из плоского
 * `body` этого не сделать — в походе бывают две Анны. `body` остаётся
 * читаемым текстом для уведомлений и старых строк без структуры.
 */
export interface SystemChatData {
  kind: string
  actorId?: string
  invitees?: string[]
  users: SystemChatUser[]
  segments: SystemChatSegment[]
}

/** Сообщение чата похода. `senderId === null` — системное. */
export interface TripMessage {
  id: string
  senderId: string | null
  senderName: string | null
  senderAvatarUrl: string | null
  body: string
  isSystem: boolean
  createdAt: string
  /** Структура системного сообщения: имена-ссылки и люди. */
  system?: SystemChatData | null
  /** Действие в сообщении. null — обычное сообщение. */
  action?: MessageAction | null
}

/** Чат похода, доступный смотрящему. */
export interface TripChat {
  id: string
  kind: ChatKind
  title: string
  canWrite: boolean
  lastMessage: TripMessage | null
  /** Уведомления заглушены: галочка под чатом стоит снятой. `null` — галочки нет. */
  muted: boolean | null
  /**
   * Когда чат читал кто-то, кроме меня (02.12.2026).
   *
   * По ней подвал сообщения решает, можно ли ещё править своё: прочитал хоть
   * один — текст зафиксирован. `null` — кроме меня, не читал никто.
   */
  othersLastReadAt: string | null
}

/**
 * Участие в походе.
 *
 * `invited` — пригласили и человек ещё не ответил; `declined` — не идёт
 * по любой причине, включая «организую, но сам не пойду». `helping` —
 * «помогаю, но не иду»: вернулся 20.11.2026, потому что соорганизатор
 * может быть `helping` и `maybe` ([lifecycle.md](../../../docs/ph/lifecycle.md)
 * §4.5). Отдельного «удалён из состава» нет: убранного человека в списке
 * просто нет.
 */
export const PARTICIPANT_STATUSES = [
  'invited',
  'going',
  'maybe',
  'helping',
  'declined',
] as const
export type ParticipantStatus = (typeof PARTICIPANT_STATUSES)[number]

export const PARTICIPANT_STATUS_LABELS: Record<ParticipantStatus, string> = {
  invited: 'Приглашён',
  going: 'Идёт',
  maybe: 'Пока не решил',
  helping: 'Помогаю, но не иду',
  declined: 'Не идёт',
}

/**
 * Чем можно ответить на приглашение: «иду» или «пока не решил».
 * Отказ — не ответ, а закрытие тикета: он убирает человека из состава.
 */
export const PARTICIPANT_DECISIONS = ['going', 'maybe'] as const
export type ParticipantDecision = (typeof PARTICIPANT_DECISIONS)[number]

/** Роль участника: код для логики, название для человека. */
export interface TripRole {
  code: string
  name: string
}

/**
 * Присутствие на маршруте (17.11.2026).
 *
 * Это перекличка, а не «факт похода»: даты похода не меняются, и «вернулся»
 * при идущем походе — норма. `none` — не отметился; подпись зависит от дат
 * похода, и это решает экран.
 */
export const PRESENCE_STATUSES = ['route', 'returned', 'none'] as const
export type PresenceStatus = (typeof PRESENCE_STATUSES)[number]

/** Подписи присутствия в «Участниках» и «Гостевой». */
export const PRESENCE_STATUS_LABELS: Record<PresenceStatus, string> = {
  route: 'На маршруте',
  returned: 'Вернулся',
  none: 'Не отметился',
}

/** Что ставим отметкой: `none` снимает обе. */
export type PresenceAction = PresenceStatus

/** Кто поставил отметку: сам (self) или другой идущий (other). */
export type PresenceSource = 'self' | 'other'

/** Участник похода: кто, как участвует и какие у него роли. */
export interface TripParticipant {
  userId: string
  displayName: string
  avatarUrl: string | null
  status: ParticipantStatus
  roles: TripRole[]
  /** Автор похода: его нельзя убрать из состава. */
  isOrganizer: boolean
  /**
   * Человек без аккаунта (31.10.2026): его завёл организатор, войти он
   * не может, каталога снаряжения у него нет.
   *
   * Нужен в двух местах: пометка «без аккаунта» в составе и выбор хозяина
   * при ручном добавлении вещи — там список «я + виртуальные похода».
   */
  isVirtual: boolean
  createdAt: string
  updatedAt: string
  /**
   * Присутствие: когда отметил выход и возвращение. В офлайн-копии,
   * записанной до 17.11.2026, полей нет — отсутствие читается как «не
   * отметился».
   */
  startedAt?: string | null
  returnedAt?: string | null
  presenceStatus?: PresenceStatus
  /** Кто поставил отметку: по нему на экране «отметил Сергей». */
  presenceUpdatedByUserId?: string | null
  presenceSource?: PresenceSource | null
}

/** Направление тикета: приглашение (организатор → человек) или заявка. */
export type RequestDirection = 'invite' | 'apply'

/** Тикет: кого позвали или кто попросился. */
export interface TripRequest {
  userId: string
  displayName: string
  avatarUrl: string | null
  direction: RequestDirection
  message: string | null
  /**
   * Кто завёл тикет (13.11.2026). У заявки — сам заявитель, у приглашения —
   * организатор или участник похода: по этому полю пригласивший видит своё
   * приглашение и может его отозвать.
   */
  createdByUserId: string
  createdAt: string
}

// ─────────────────────── питание похода ───────────────────────

/** Приёмы пищи: три в день, больше нельзя (`meals.md` §5.4). */
export const TRIP_MEAL_KINDS = ['breakfast', 'lunch', 'dinner'] as const
export type TripMealKind = (typeof TRIP_MEAL_KINDS)[number]

export const TRIP_MEAL_LABELS: Record<TripMealKind, string> = {
  breakfast: 'Завтрак',
  lunch: 'Обед',
  dinner: 'Ужин',
}

/** Время приёма: 08 / 13 / 19. Края дня подрезаются по времени заезда. */
export const TRIP_MEAL_TIMES: Record<TripMealKind, string> = {
  breakfast: '08:00',
  lunch: '13:00',
  dinner: '19:00',
}

/** Буква приёма в коде дня: «1з», «2о», «3у». */
export const TRIP_MEAL_CODES: Record<TripMealKind, string> = {
  breakfast: 'з',
  lunch: 'о',
  dinner: 'у',
}

export const TRIP_MEAL_FORMS = ['cook', 'snack'] as const
export type TripMealForm = (typeof TRIP_MEAL_FORMS)[number]

export const TRIP_MEAL_FORM_LABELS: Record<TripMealForm, string> = {
  cook: 'Готовка',
  snack: 'Перекус',
}

export const TRIP_MEAL_PACKAGE_KINDS = ['normal', 'kulek'] as const
export type TripMealPackageKind = (typeof TRIP_MEAL_PACKAGE_KINDS)[number]

/** Едок: идущий участник с диетическими пометками. */
export interface TripEater {
  userId: string
  displayName: string
  avatarUrl: string | null
  gender: 'm' | 'f'
  isVegetarian: boolean
  /**
   * Человек без аккаунта: его питание отмечает участник похода, а не он сам.
   * С 12.11.2026 такие галочки есть в секции «Я буду питаться отдельно».
   */
  isVirtual: boolean
  allergies: string | null
  eatsSeparately: boolean
}

export interface TripEaters {
  /** Едоков всего — без тех, кто питается отдельно. */
  total: number
  men: number
  women: number
  vegetarians: number
  /** Идущие, включая тех, кто ест отдельно. */
  people: TripEater[]
}

/** Доля строки раскладки в пакете. */
export interface TripMealAllocation {
  packageId: string
  /** У эластичной «всё» — остаток. */
  amount: number
  isElastic: boolean
}

/** Доля, которую отправляют на сервер: не больше одной эластичной. */
export interface MealAllocationInput {
  packageId: string
  amount: number
  isElastic?: boolean
}

/** Ингредиент блюда в раскладке — на человека. */
export interface TripMealDishIngredient {
  productId: number
  name: string
  unit: ProductUnit
  amount: number
  /** Вес на человека: количество × вес единицы продукта похода. */
  grams: number
  isMeat: boolean
}

/**
 * Блюдо в приёме — снимок рецепта на человека (14.12.2026).
 *
 * `id` — строка снимка: по нему блюдо убирают из приёма и правят
 * исключения. Правка и удаление рецепта в книге снимок не меняют.
 */
export interface TripMealDish {
  id: string
  /** Id рецепта в книге; null — рецепт удалён, снимок остался. */
  sourceDishId: string | null
  title: string
  /** Заметка из рецепта на момент добавления. */
  note: string | null
  ingredients: TripMealDishIngredient[]
  /** Ингредиенты, убранные в этом приёме; рецепт не меняется. */
  excludedProductIds: number[]
}

/** Строка раскладки: продукт в приёме, рецептовая и ручная части. */
export interface TripMealProduct {
  productId: number
  name: string
  unit: ProductUnit
  weightPerUnitGrams: number
  recipeAmount: number
  manualAmount: number
  amount: number
  isMeat: boolean
  fromDishes: string[]
  allocations: TripMealAllocation[]
}

export interface TripMeal {
  id: string
  dayIndex: number
  kind: TripMealKind
  form: TripMealForm
  dishes: TripMealDish[]
  products: TripMealProduct[]
  weightGrams: number
}

export interface TripMealPackageItem {
  mealId: string
  dayIndex: number
  kind: TripMealKind
  productId: number
  name: string
  amount: number
  isElastic: boolean
  weightGrams: number
}

export interface TripMealPackage {
  id: string
  name: string
  kind: TripMealPackageKind
  mealId: string | null
  weightActualGrams: number | null
  weightActualStale: boolean
  weightEstimatedGrams: number
  items: TripMealPackageItem[]
}

/** Раскладка и фасовка похода целиком. */
export interface TripHiddenMeal {
  dayIndex: number
  kind: TripMealKind
  /** В скрытом приёме есть данные: у дня показываем пометку. */
  hasData: boolean
}

export interface TripMealPlan {
  dayCount: number
  eaters: TripEaters
  meals: TripMeal[]
  packages: TripMealPackage[]
  /** В походе назначен завхоз: публичный слой отдаётся только при нём. */
  quartermasterAssigned: boolean
  /** Смотрящий может назначить завхоза (организатор/соорганизатор). */
  canAssignQuartermaster: boolean
  /** Приёмы на краях похода скрыты, данные сохранены. */
  hiddenMeals: TripHiddenMeal[]
}

// ─────────────────────────── трансфер похода ───────────────────────────

/**
 * Сторона: туда или обратно.
 *
 * Раньше сторона выводилась из точек маршрута, и это оказалось хрупко:
 * обратный выезд бывает без точек вовсе. Теперь это поле, а на экране —
 * две области со своими кнопками «Добавить трансфер».
 */
export const TRANSFER_DIRECTIONS = ['there', 'back'] as const
export type TransferDirection = (typeof TRANSFER_DIRECTIONS)[number]

export const TRANSFER_DIRECTION_LABELS: Record<TransferDirection, string> = {
  there: 'Туда',
  back: 'Обратно',
}

/*
 * Заброска — это рейс с флагом `isStage`.
 *
 * «Этап — это рейс, заброска, одна карточка, а не группа»: отдельной
 * сущности нет, и цепочек тоже — флаг отвечает ровно за то, в какой
 * секции экрана показать строку.
 */

/**
 * Типы транспорта, сгруппированные для выпадающего списка.
 *
 * Группа — это только порядок и подпись в интерфейсе, в базе её нет.
 * «Пешком» убрано 27.10.2026: пеший переход — это маршрут, а не заброска.
 * Велосипед убран 28.10.2026: в «Снаряжении» он остаётся, а группу
 * с вещами не возит, и этапом заброски не бывает.
 */
export const TRANSFER_MODE_GROUPS = [
  {
    code: 'land',
    label: 'Земля',
    modes: [
      'car',
      'suv',
      'truck',
      'tractor',
      'crawler',
      'bus',
      'train',
      'motorcycle',
      'snowmobile',
      'horses',
      'atv',
    ],
  },
  { code: 'water', label: 'Вода', modes: ['boat', 'ship', 'airboat'] },
  { code: 'air', label: 'Воздух', modes: ['helicopter'] },
  { code: 'other', label: 'Другое', modes: ['other'] },
] as const

export const TRANSFER_MODES = TRANSFER_MODE_GROUPS.flatMap((group) => group.modes)
export type TransferMode = (typeof TRANSFER_MODE_GROUPS)[number]['modes'][number]

export const TRANSFER_MODE_LABELS: Record<TransferMode, string> = {
  car: 'Автомобиль',
  suv: 'Внедорожник',
  truck: 'Грузовик',
  tractor: 'Трактор',
  crawler: 'Вездеход',
  bus: 'Автобус',
  train: 'Ж/д',
  motorcycle: 'Мотоцикл',
  snowmobile: 'Снегоход',
  horses: 'Кони',
  atv: 'Квадроцикл',
  boat: 'Лодка',
  ship: 'Корабль',
  airboat: 'Аэролодка',
  helicopter: 'Вертолёт',
  other: 'Другое',
}

/**
 * Рейсы: автобус, ж/д, корабль, вертолёт. У них не бывает «нашего ТС»
 * и владельца, зато бывает цена билета; общий расход — наоборот, только
 * у своего транспорта.
 */
export const TRANSFER_PUBLIC_MODES = ['bus', 'train', 'ship', 'helicopter'] as const

/**
 * Компенсация расходов.
 *
 * `free` — безвозмездно; `ticket` — цена билета (только рейсы);
 * `shared` — общий расход; `sharedPerPassenger` — общий расход на пассажиров.
 *
 * «Туда-обратно» от вида компенсации не зависит (28.10.2026): флаг про
 * трансфер и про деньги одновременно, а не про вид оплаты.
 */
export const TRANSFER_COMPENSATIONS = [
  'free',
  'ticket',
  'shared',
  'sharedPerPassenger',
] as const
export type TransferCompensation = (typeof TRANSFER_COMPENSATIONS)[number]

export const TRANSFER_COMPENSATION_LABELS: Record<TransferCompensation, string> = {
  free: 'Безвозмездно',
  ticket: 'Цена билета',
  shared: 'Общий расход',
  sharedPerPassenger: 'Общий расход на пассажиров',
}

/**
 * Статус пассажира.
 *
 * `requested` — попросился на чужое ТС и ждёт владельца; `accepted` — едет.
 * На рейсах заявок нет: билет куплен, спрашивать некого.
 */
export const TRANSFER_PASSENGER_STATUSES = ['requested', 'accepted'] as const
export type TransferPassengerStatus = (typeof TRANSFER_PASSENGER_STATUSES)[number]

export const TRANSFER_PASSENGER_STATUS_LABELS: Record<TransferPassengerStatus, string> = {
  requested: 'Просится',
  accepted: 'Едет',
}

/** Человек, которого можно посадить в карточку. */
export interface TripTransferPerson {
  userId: string
  displayName: string
}

/** Пассажир карточки: едет или ещё просится. */
export interface TripTransferPassenger extends TripTransferPerson {
  status: TransferPassengerStatus
}

/**
 * Рейс — одна часть группы едет одним способом.
 *
 * Машины отдельной сущностью больше нет: тип транспорта, места, владелец
 * и компенсация — свойства рейса. Пять человек в одной машине и трое
 * в другой — это два рейса в одной области.
 */
export interface TripTransferLeg {
  id: string
  direction: TransferDirection
  /** Порядок внутри своей стороны. */
  position: number
  /** Этап заброски: строка показывается в секции «Заброска». */
  isStage: boolean
  mode: TransferMode
  /** Выезд: обязателен, поэтому здесь всегда дата. */
  departsAt: string
  fromPlace: string
  toPlace: string
  /** «Наше ТС»: транспорт группы, а не рейс. */
  isOwnVehicle: boolean
  ownerUserId: string | null
  ownerName: string | null
  seats: number | null
  /** Транспорт из каталога участника, если выбрали из списка. */
  vehicleId: string | null
  vehicleTitle: string | null
  /** Госномер техники из каталога — чтобы найти машину. */
  vehiclePlate: string | null
  /** Исходный рейс пары «туда-обратно»: заполнено — это зеркало. */
  sourceLegId: string | null
  /** Сколько мест занято принятыми пассажирами. Считает бэкенд. */
  occupied: number
  compensation: TransferCompensation
  compensationAmountRub: number | null
  isRoundTrip: boolean
  note: string | null
  /** Правит ли смотрящий рейс: право вкладки или владелец этого ТС. */
  canEdit: boolean
  /**
   * Что будет, если смотрящий присоединится: `accepted` — сразу едет,
   * `requested` — заявка владельцу, `null` — уже в рейсе или нельзя.
   */
  joinStatus: TransferPassengerStatus | null
  passengers: TripTransferPassenger[]
}

/** Вкладка «Трансфер» целиком (`GET /api/trips/:id/transfer`). */
export interface TripTransfer {
  /** Может ли смотрящий создавать любые карточки — считает бэкенд. */
  canEdit: boolean
  /** Кого можно посадить: участники, которые идут. */
  travelers: TripTransferPerson[]
  legs: TripTransferLeg[]
}

/** Что уходит на сервер при создании рейса. */
export interface TransferLegInput {
  direction: TransferDirection
  /** Этап заброски: строка попадёт в секцию «Заброска». */
  isStage?: boolean
  mode: TransferMode
  departsAt: string
  fromPlace: string
  toPlace: string
  isOwnVehicle?: boolean
  ownerUserId?: string | null
  seats?: number | null
  /** Транспорт из каталога: тип и места берутся оттуда. */
  vehicleId?: number | null
  compensation: TransferCompensation
  compensationAmountRub?: number | null
  isRoundTrip?: boolean
  note?: string | null
}

// ───────────────────────────── ночёвки похода ─────────────────────────────

/**
 * Как ночуем — словарь вкладки «Ночёвки» (`route`).
 *
 * Порядок ровно тот, в котором заказчик перечислил варианты, «в пути» —
 * в конце (29.10.2026). Подписи — его слова: «изба», а не «зимовьё».
 *
 * Списки совпадают с `NIGHT_KINDS` бэкенда (`trip-route.types.ts`): код
 * варианта — контракт базы (CHECK), поэтому новый вариант появляется здесь
 * и в миграции, а не «договоримся на словах».
 */
export const NIGHT_KINDS = ['tent', 'hotel', 'hut', 'car', 'allnight', 'transit'] as const
export type NightKind = (typeof NIGHT_KINDS)[number]

export const NIGHT_KIND_LABELS: Record<NightKind, string> = {
  tent: 'Палатка',
  hotel: 'Гостиница',
  hut: 'Изба',
  car: 'Машина',
  allnight: 'Идём всю ночь',
  transit: 'В пути',
}

/** Способ готовки в эту ночь: `null` — не готовим или вопрос не задан. */
export const COOKING_KINDS = ['fire', 'stove', 'both'] as const
export type CookingKind = (typeof COOKING_KINDS)[number]

export const COOKING_KIND_LABELS: Record<CookingKind, string> = {
  fire: 'Костёр',
  stove: 'Горелка',
  both: 'Костёр+Горелка',
}

/**
 * Готовку спрашиваем только там, где готовятся ужин и завтрак (заказчик
 * 29.10.2026: «Готовка у „Изба“, „Машина“, „Палатка“. В гостишках обычно
 * есть кухня»). Список «кому нужно», а не «кому нет»: новая баня или кафе
 * попадут в него осознанно.
 */
export const COOKING_NIGHT_KINDS: readonly NightKind[] = ['tent', 'hut', 'car']

/**
 * Место ночёвки есть у всех вариантов с ночлегом. У «в пути» и «идём всю
 * ночь» места нет — там не останавливаются (заказчик 30.10.2026).
 */
export const PLACE_NIGHT_KINDS: readonly NightKind[] = ['tent', 'hotel', 'hut', 'car']

/**
 * Ночёвка, при которой человеку нужны спальник и коврик: палатка, изба,
 * машина. Заказчик 01.11.2026: секция видна «при всех вариантах ночёвки
 * кроме „Гостиница“, „Идём всю ночь“ и „В пути“» — в гостинице постель
 * своя, а в дороге спать негде.
 */
export const SLEEPING_NIGHT_KINDS: readonly NightKind[] = ['tent', 'hut', 'car']

/**
 * Статус «кто где живёт».
 *
 * `accepted` — человек живёт в этой палатке, `requested` — попросился
 * и ждёт хозяина: в чужую палатку не садятся молча.
 */
export const ROUTE_LODGER_STATUSES = ['requested', 'accepted'] as const
export type RouteLodgerStatus = (typeof ROUTE_LODGER_STATUSES)[number]

export const ROUTE_LODGER_STATUS_LABELS: Record<RouteLodgerStatus, string> = {
  requested: 'Просится',
  accepted: 'Живёт',
}

/** Кого можно распределять: участник, который идёт. */
export interface RouteTraveler {
  userId: string
  displayName: string
}

/**
 * Кто где живёт — **одно место на весь поход** (решение заказчика 31.10.2026).
 *
 * Ночей здесь нет намеренно: человек не переезжает каждую ночь, и таблица
 * ночёвок показывает это же место в каждой ночи.
 */
export interface RouteLodger extends RouteTraveler {
  tentGearId: string
  status: RouteLodgerStatus
}

/**
 * Личная вещь ночёвки — спальник или коврик **смотрящего** (01.11.2026).
 *
 * Секция личная: `GET /route` отдаёт только свои строки, у каждого
 * участника своё содержимое. Вещь — предмет личного каталога, поэтому
 * название и вес приходят из него, а не копией в походе.
 */
export interface RouteSleeping {
  id: string
  /** Предмет личного каталога снаряжения. */
  gearItemId: string
  /** Код типа: `sleeping_bag` или `mat`. */
  typeCode: string
  /** Название вещи — то, по чему владелец её узнаёт. */
  title: string
  /** Вес в граммах; `null` — не указан. */
  weightGrams: number | null
}

/**
 * Ночь похода: номер, район, дата и **один вариант** (01.11.2026).
 *
 * До этого шага варианты были списком и комбинировались; заказчик отменил
 * это: «На одну ночь один вариант ночёвки». `kind = null` — вариант
 * не выбрали, на экране это «идём всю ночь». Ссылок на палатку и машину
 * больше нет: распределение по палаткам действует на весь поход, а машины
 * с «Трансфером» не связаны.
 */
export interface RouteNight {
  id: string
  position: number
  /** Дата ночи `ГГГГ-ММ-ДД`; `null` — дат у похода нет. */
  date: string | null
  /** Район ночёвки; `null` — не записали. */
  place: string | null
  /** Как ночуем; `null` — не выбрали. */
  kind: NightKind | null
  /** Способ готовки; `null` — не готовим или вопрос не задан. */
  cooking: CookingKind | null
}

/** Вкладка «Ночёвки» целиком (`GET /api/trips/:id/route`). */
export interface TripRoute {
  /** Может ли смотрящий править таблицу — считает бэкенд. */
  canEdit: boolean
  /**
   * Право вкладки «Снаряжение» (06.11.2026): по нему пилюли «Ночёвок»
   * показывают выбор «Берём / не берём». Необязательное — старые фикстуры
   * тестов и ответы без поля читаются как «права нет».
   */
  canEditGear?: boolean
  nights: RouteNight[]
  /** Личные вещи смотрящего: спальники и коврики. */
  sleeping: RouteSleeping[]
  lodgers: RouteLodger[]
  travelers: RouteTraveler[]
}

/**
 * Ночь в запросе: опознаётся по номеру, а не по id.
 *
 * Таблица правится целиком, поэтому клиент присылает «ночь 1, ночь 2, …»,
 * а сервер заменяет набор в одной транзакции.
 */
export interface RouteNightInput {
  position: number
  date?: string | null
  place?: string | null
  kind?: NightKind | null
  cooking?: CookingKind | null
}

/** Вся таблица ночёвок: экран правится целиком. */
export interface SaveRouteNightsInput {
  nights: RouteNightInput[]
}

/**
 * Типы личной техники — раздел «Моя техника» в «Снаряжении».
 *
 * Это не типы транспорта: у транспорта есть рейсы (автобус, поезд, корабль,
 * вертолёт), а личная техника — то, что человек держит сам. Велосипед
 * в каталоге остался, но этапом заброски не бывает: `transferModeOfVehicle`
 * для него вернёт `null`.
 */
export const VEHICLE_KINDS = ['car', 'bicycle', 'snowmobile', 'atv', 'motorcycle', 'boat'] as const
export type VehicleKind = (typeof VEHICLE_KINDS)[number]

export const VEHICLE_KIND_LABELS: Record<VehicleKind, string> = {
  car: 'Автомобиль',
  snowmobile: 'Снегоход',
  atv: 'Квадроцикл',
  motorcycle: 'Мотоцикл',
  bicycle: 'Велосипед',
  boat: 'Лодка',
}

/** Какая личная техника возит группу и годится в этап заброски. */
export const TRANSFER_VEHICLE_KINDS = ['car', 'snowmobile', 'atv', 'motorcycle', 'boat'] as const
export type TransferVehicleKind = (typeof TRANSFER_VEHICLE_KINDS)[number]

/** Во что превращается тип техники в карточке перемещения. */
export const VEHICLE_KIND_TO_MODE: Record<TransferVehicleKind, TransferMode> = {
  car: 'car',
  snowmobile: 'snowmobile',
  atv: 'atv',
  motorcycle: 'motorcycle',
  boat: 'boat',
}

/** Тип техники → тип транспорта; `null` — эта техника в заброску не идёт. */
export function transferModeOfVehicle(kind: VehicleKind): TransferMode | null {
  return (TRANSFER_VEHICLE_KINDS as readonly string[]).includes(kind)
    ? VEHICLE_KIND_TO_MODE[kind as TransferVehicleKind]
    : null
}

/**
 * Личная техника участника.
 *
 * Поля учёта: тип, марка, госномер и вместимость. Вместимость в «Снаряжении»
 * не показывается (28.10.2026): места считаются у карточки перемещения,
 * потому что одна и та же машина едет то с вещами, то без, а каталог —
 * это «что у меня есть», а не «сколько сегодня влезет». Поле в API
 * осталось, экран его не спрашивает.
 */
export interface Vehicle {
  id: string
  kind: VehicleKind
  brand: string
  plate: string | null
  seats: number | null
  createdAt: string
}

/** Тело создания и правки техники в каталоге. */
export interface VehicleInput {
  kind: VehicleKind
  brand: string
  plate?: string | null
  seats?: number | null
}

/** Строка чек-листа покупок: продукт раскладки и его отметки. */
export interface TripMealCheck {
  productId: number
  name: string
  unit: ProductUnit
  weightPerUnitGrams: number
  /** Сколько надо по раскладке. */
  needAmount: number
  needGrams: number
  isBought: boolean
  /** Домашнее: покупать не нужно, но строка остаётся. */
  isHome: boolean
  boughtAmount: number | null
  boughtByName: string | null
  /**
   * Id купившего: снять «куплено» может только он (13.11.2026). `null` —
   * отметку поставили до этого правила, снимает любой.
   */
  boughtByUserId: string | null
  boughtAt: string | null
  /** Продукт ушёл из раскладки, но куплен — строка осталась. */
  isOrphaned: boolean
}

/**
 * Предложение обложки похода (12.12.2026).
 *
 * Владелец: фото предлагает любой участник, кроме отказавшегося
 * и приглашённого гостя, а выбирает одно автор похода. Предложения
 * временные: после выбора остаётся только победитель.
 */
export interface CoverProposal {
  /** UUID предложения, выданный устройством. */
  id: string
  url: string
  author: {
    userId: string
    displayName: string
    avatarUrl: string | null
  }
  /** Когда предложение стало обложкой; `null` — ещё не выбрано. */
  chosenAt: string | null
  /** Убрать предложение может только его автор. */
  canDelete: boolean
}

/**
 * Секция «Фото похода»: итоговая обложка, права и предложения.
 *
 * Гостю предложения не отдаются: `photoUrl` — единственное, что он видит.
 */
export interface TripCover {
  photoUrl: string | null
  canPropose: boolean
  canChoose: boolean
  proposals: CoverProposal[]
}

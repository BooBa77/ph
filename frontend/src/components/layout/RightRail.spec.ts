import { createPinia, setActivePinia } from 'pinia'
import { flushPromises, mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import RightRail from '@/components/layout/RightRail.vue'
import type { Conversation } from '@/types/conversations'
import type { AppNotification, NotificationSectionDto } from '@/types/notifications'
import type { Trip, TripFilterValues } from '@/types/trips'

const {
  listNotifications,
  readAllNotifications,
  subscribeConversationEvents,
  subscribeAnnouncesEvents,
  listTrips,
  listTripFilters,
  getTripFilterState,
  listConversations,
  markConversationRead,
  setConversationHidden,
} = vi.hoisted(() => ({
  listNotifications: vi.fn(),
  readAllNotifications: vi.fn(),
  subscribeConversationEvents: vi.fn(),
  subscribeAnnouncesEvents: vi.fn(),
  listTrips: vi.fn(),
  listTripFilters: vi.fn(),
  getTripFilterState: vi.fn(),
  listConversations: vi.fn(),
  markConversationRead: vi.fn(),
  setConversationHidden: vi.fn(),
}))

vi.mock('vue-router', () => ({
  useRouter: () => ({ push: vi.fn() }),
  // Секция «по шаблону» импортирует RouterLink напрямую: в моке он должен
  // быть (то же у `NotificationCard.spec.ts`).
  RouterLink: {
    name: 'RouterLink',
    props: ['to'],
    template: '<a><slot /></a>',
  },
}))
vi.mock('@/api/notifications', () => ({
  listNotifications,
  readAllNotifications,
  closeNotification: vi.fn(),
}))
vi.mock('@/api/events', () => ({
  subscribeConversationEvents,
  subscribeAnnouncesEvents,
}))
vi.mock('@/api/trips', () => ({ listTrips }))
vi.mock('@/api/tripFilters', () => ({
  listTripFilters,
  getTripFilterState,
  saveTripFilterState: vi.fn(),
  createTripFilter: vi.fn(),
  updateTripFilter: vi.fn(),
  removeTripFilter: vi.fn(),
}))
vi.mock('@/api/conversations', () => ({
  getConversation: vi.fn(),
  listConversations,
  listConversationMessages: vi.fn(),
  sendConversationMessage: vi.fn(),
  markConversationRead,
  setConversationHidden,
}))
vi.mock('@/api/finance', () => ({ confirmTripCompensation: vi.fn() }))

function card(overrides: Partial<AppNotification> = {}): AppNotification {
  return {
    id: '1',
    kind: 'money_transfer',
    title: 'Денежный перевод',
    announce: 'Анна перевела тебе 1 000 ₽ за поход «Хамар-Дабан».',
    body: 'Анна перевела тебе 1 000 ₽ за поход «Хамар-Дабан».',
    conversationId: '1268',
    tripId: '193',
    geoObjectId: null,
    compensationId: '55',
    subjectUserId: null,
    subjectName: null,
    subjectAvatarUrl: null,
    unreadCount: null,
    viewerDeclined: null,
    preview: [],
    createdAt: '2026-11-24T10:00:00.000Z',
    updatedAt: '2026-11-24T10:00:00.000Z',
    ...overrides,
  }
}

/** Личный чат раздела «Сообщения»: у строки свой счётчик непрочитанных. */
function directChat(overrides: Partial<Conversation> = {}): Conversation {
  return {
    id: '7',
    kind: 'direct',
    tripId: null,
    title: 'Борис',
    tripTitle: null,
    peer: { id: 'peer', displayName: 'Борис', avatarUrl: null },
    lastMessage: {
      id: '10',
      senderId: 'peer',
      senderName: 'Борис',
      senderAvatarUrl: null,
      body: 'Собираемся в шесть',
      isSystem: false,
      createdAt: '2026-11-24T09:00:00.000Z',
      action: null,
    },
    lastMessagePreview: 'Собираемся в шесть',
    unreadCount: 2,
    muted: false,
    hidden: false,
    peerLastReadAt: null,
    othersLastReadAt: null,
    myLastReadAt: null,
    ...overrides,
  }
}

function section(
  tripId: string,
  items: AppNotification[],
  tripName = 'Хамар-Дабан',
): NotificationSectionDto {
  return { tripId, tripName, startsAt: null, items }
}

function answer(sections: NotificationSectionDto[], personalList: AppNotification[]) {
  listNotifications.mockResolvedValue({
    sections,
    personal: personalList,
    tripCount: sections.length,
    personalCount: personalList.length,
    total:
      sections.reduce((sum, item) => sum + item.items.length, 0) + personalList.length,
  })
}

let wrapper: VueWrapper | null = null

/** Поход для секции «по шаблону»: колонке нужны только даты, цель и автор. */
const WATCH_TRIP: Trip = {
  id: '7',
  organizerUserId: 'u-1',
  organizerName: 'Сергей',
  goalObjectId: '10',
  goalObject: { id: '10', name: 'Витязь', type: 'скальник', url: null },
  announcement: '',
  routeText: '',
  requirementsText: null,
  hasGuitar: false,
  visibility: 'public',
  isRecruitmentClosed: false,
  activityTypeIds: [],
  status: 'decided',
  startsAt: '2027-05-05T00:00:00.000Z',
  endsAt: null,
  dateVariants: [],
  isCommercial: false,
  isOfficial: false,
  openParticipation: true,
  priceRub: null,
  priceNote: null,
  cancelledAt: null,
  createdAt: '2026-10-14T10:00:00.000Z',
  updatedAt: '2026-10-14T10:00:00.000Z',
}

const WEEKEND: TripFilterValues = {
  isCommercial: null,
  isOfficial: null,
  openParticipation: null,
  hasOvernight: null,
  activityTypeIds: [],
  goalObjectIds: [],
  statuses: [],
  dates: [{ kind: 'weekend' }],
  interestingUserIds: [],
  excludedUserIds: [],
}

async function mountRail() {
  wrapper = mount(RightRail)
  await flushPromises()
  return wrapper
}

beforeEach(() => {
  vi.clearAllMocks()
  setActivePinia(createPinia())
  // Свёрнутость секций живёт в localStorage: иначе тест «берёт из хранилища»
  // менял бы поведение следующим.
  window.localStorage.clear()
  subscribeConversationEvents.mockReturnValue(() => undefined)
  subscribeAnnouncesEvents.mockReturnValue(() => undefined)
  // Секции «по шаблону» (30.11.2026): без флагов их нет, но стор всё равно
  // спрашивает шаблоны и текущий фильтр — отвечаем пустым.
  listTripFilters.mockResolvedValue([])
  getTripFilterState.mockResolvedValue({
    values: {
      isCommercial: null,
      isOfficial: null,
      openParticipation: null,
      hasOvernight: null,
      activityTypeIds: [],
      goalObjectIds: [],
      statuses: [],
      dates: [],
      interestingUserIds: [],
      excludedUserIds: [],
    },
    baseFilterId: null,
    notify: false,
    interestingUsers: [],
    excludedUsers: [],
    updatedAt: '2026-11-30T10:00:00.000Z',
  })
  listTrips.mockResolvedValue({ trips: [], total: 0 })
  readAllNotifications.mockResolvedValue({ closed: 1, left: 1 })
  listConversations.mockResolvedValue({ conversations: [directChat()] })
  markConversationRead.mockResolvedValue(undefined)
  setConversationHidden.mockResolvedValue(undefined)
  answer([section('193', [card()])], [])
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
})

describe('RightRail — секции по походам', () => {
  it('рисует секции походов и «Сообщения» последней, без общего заголовка', async () => {
    answer(
      [section('193', [card()]), section('810', [card({ id: '3', tripId: '810' })])],
      [],
    )
    const rail = await mountRail()

    const sections = rail.findAll('[data-test^="rail-section-"]')
    expect(sections.map((item) => item.attributes('data-test'))).toEqual([
      'rail-section-trip-193',
      'rail-section-trip-810',
      'rail-section-messages',
    ])
    // Заголовок секции — «поход {цель}», префикс добавляет клиент.
    expect(rail.get('[data-test="rail-toggle-trip-193"]').text()).toContain(
      'Поход «Хамар-Дабан»',
    )
    expect(rail.get('[data-test="rail-count-trip-193"]').text()).toBe('1')
    expect(rail.get('[data-test="rail-count-trip-810"]').text()).toBe('1')
    // «Сообщения» — раздел «конвертик»: счётчик непрочитанных чатов.
    expect(rail.get('[data-test="rail-toggle-messages"]').text()).toContain('Сообщения')
    expect(rail.get('[data-test="rail-count-messages"]').text()).toBe('1')
    expect(rail.find('[data-test="rail-chat-7"]').exists()).toBe(true)
    // Общего заголовка и сводного счётчика больше нет.
    expect(rail.find('[data-test="rail-total"]').exists()).toBe(false)
  })

  /**
   * Пустая секция не рисуется (§1.1): карточка есть только там, где есть
   * событие, и секция без событий не появляется вовсе.
   */
  /**
   * Секции «по шаблону» (30.11.2026): между походами и «Сообщениями»,
   * со своим счётчиком и строками походов. Карточек у них нет.
   */
  it('рисует секцию «по шаблону» между походами и «Сообщениями»', async () => {
    listTripFilters.mockResolvedValue([
      {
        id: 'f-1',
        name: 'Следующие выходные',
        values: WEEKEND,
        notify: true,
        interestingUsers: [],
        excludedUsers: [],
        createdAt: '2026-11-28T10:00:00.000Z',
        updatedAt: '2026-11-28T10:00:00.000Z',
      },
    ])
    getTripFilterState.mockResolvedValue({
      values: WEEKEND,
      baseFilterId: 'f-1',
      notify: false,
      interestingUsers: [],
      excludedUsers: [],
      updatedAt: '2026-11-30T10:00:00.000Z',
    })
    listTrips.mockResolvedValue({ trips: [WATCH_TRIP], total: 6 })

    const rail = await mountRail()

    expect(
      rail.findAll('[data-test^="rail-section-"]').map((item) => item.attributes('data-test')),
    ).toEqual([
      'rail-section-trip-193',
      'rail-section-watch-f-1',
      'rail-section-messages',
    ])
    expect(rail.get('[data-test="rail-toggle-watch-f-1"]').text()).toContain(
      'Следующие выходные',
    )
    expect(rail.get('[data-test="rail-count-watch-f-1"]').text()).toBe('6')
    expect(rail.get('[data-test="rail-watch-trip"]').text()).toContain('Витязь')
  })

  /**
   * Свёрнутость секции «по шаблону» — свой ключ в `localStorage`,
   * а не общий с походами.
   */
  it('секция «по шаблону» сворачивается и помнит это', async () => {
    listTripFilters.mockResolvedValue([
      {
        id: 'f-1',
        name: 'Следующие выходные',
        values: WEEKEND,
        notify: true,
        interestingUsers: [],
        excludedUsers: [],
        createdAt: '2026-11-28T10:00:00.000Z',
        updatedAt: '2026-11-28T10:00:00.000Z',
      },
    ])
    listTrips.mockResolvedValue({ trips: [WATCH_TRIP], total: 6 })

    const rail = await mountRail()

    await rail.get('[data-test="rail-toggle-watch-f-1"]').trigger('click')

    expect(rail.find('[data-test="rail-watch-trip"]').exists()).toBe(false)
    expect(window.localStorage.getItem('ph.notifications.watch.f-1.open')).toBe('0')
  })

  it('секцию без уведомлений не показывает, а без чатов — и «Сообщения»', async () => {
    listConversations.mockResolvedValue({ conversations: [] })
    answer([section('193', [card()])], [])

    const rail = await mountRail()

    expect(rail.find('[data-test="rail-section-trip-193"]').exists()).toBe(true)
    expect(rail.find('[data-test="rail-section-messages"]').exists()).toBe(false)
  })

  it('без уведомлений и чатов не рисует ни секций, ни заглушки', async () => {
    listConversations.mockResolvedValue({ conversations: [] })
    answer([], [])

    const rail = await mountRail()

    // «Пока тихо» убрано по замечанию заказчика 28.11.2026: пустая
    // колонка — не сообщение, а место, которое ничего не сообщает.
    expect(rail.find('[data-test="rail-empty"]').exists()).toBe(false)
    expect(rail.findAll('[data-test^="rail-section-"]')).toHaveLength(0)
  })

  it('раскрыто всегда одно уведомление: выбор другого сворачивает прежнее', async () => {
    answer(
      [section('193', [card(), card({ id: '3', title: 'Запрос платежа', kind: 'payment_request' })])],
      [],
    )

    const rail = await mountRail()

    await rail.get('[data-test="rail-card-1"] button').trigger('click')
    expect(rail.find('[data-test="rail-confirm"]').exists()).toBe(true)

    await rail.get('[data-test="rail-card-3"] button').trigger('click')

    // У первой карточки действий нет: она свёрнута.
    expect(rail.find('[data-test="rail-confirm"]').exists()).toBe(false)
    expect(rail.find('[data-test="rail-go-finance"]').exists()).toBe(true)
  })

  it('повторный клик по раскрытой карточке сворачивает её', async () => {
    const rail = await mountRail()

    await rail.get('[data-test="rail-card-1"] button').trigger('click')
    await rail.get('[data-test="rail-card-1"] button').trigger('click')

    expect(rail.find('[data-test="rail-confirm"]').exists()).toBe(false)
  })

  it('секции сворачиваются независимо и помнят это в localStorage', async () => {
    const rail = await mountRail()

    await rail.get('[data-test="rail-toggle-trip-193"]').trigger('click')

    // Свернули поход — карточки скрыты, счётчик цел.
    expect(rail.find('[data-test="rail-card-1"]').exists()).toBe(false)
    expect(rail.get('[data-test="rail-count-trip-193"]').text()).toBe('1')
    // «Сообщения» остались открытыми: секции не зависят друг от друга.
    expect(rail.find('[data-test="rail-chat-7"]').exists()).toBe(true)
    expect(window.localStorage.getItem('ph.notifications.trip.193.open')).toBe('0')
    expect(window.localStorage.getItem('ph.notifications.section.messages.open')).toBeNull()

    await rail.get('[data-test="rail-toggle-trip-193"]').trigger('click')
    expect(rail.find('[data-test="rail-card-1"]').exists()).toBe(true)
    expect(window.localStorage.getItem('ph.notifications.trip.193.open')).toBe('1')
  })

  it('свёрнутость берёт из localStorage при создании', async () => {
    window.localStorage.setItem('ph.notifications.trip.193.open', '0')

    const rail = await mountRail()

    expect(rail.find('[data-test="rail-card-1"]').exists()).toBe(false)
    expect(rail.find('[data-test="rail-chat-7"]').exists()).toBe(true)
  })

  /**
   * «Сообщения» — раздел, а не карточки уведомлений (02.12.2026):
   * все p2p, включая прочитанные; счётчик — непрочитанные чаты.
   */
  it('«Сообщения» показывает прочитанный чат, скрывает свёрнутое и считает чаты', async () => {
    listConversations.mockResolvedValue({
      conversations: [
        directChat({ id: '1', unreadCount: 4 }),
        directChat({ id: '2', title: 'Анна', unreadCount: 0 }),
        directChat({ id: '3', title: 'Михаил', unreadCount: 0, hidden: true }),
      ],
    })

    const rail = await mountRail()

    // Оба видимых чата на месте, скрытый прочитанный — нет.
    expect(rail.find('[data-test="rail-chat-1"]').exists()).toBe(true)
    expect(rail.find('[data-test="rail-chat-2"]').exists()).toBe(true)
    expect(rail.find('[data-test="rail-chat-3"]').exists()).toBe(false)
    // Счётчик секции — один непрочитанный чат, у строки — четыре сообщения.
    expect(rail.get('[data-test="rail-count-messages"]').text()).toBe('1')
    expect(rail.get('[data-test="rail-chat-unread-1"]').text()).toBe('4')

    await rail.get('[data-test="rail-toggle-messages"]').trigger('click')

    expect(rail.find('[data-test="rail-chat-1"]').exists()).toBe(false)
    expect(window.localStorage.getItem('ph.notifications.section.messages.open')).toBe('0')
  })

  /**
   * Двойная галочка (§1.3): кнопка не рисуется, если закрывать нечего;
   * клик зовёт ручку и перечитывает панель.
   */
  it('двойная галочка есть только когда есть что закрывать', async () => {
    answer([section('193', [card()])], [])
    const onlyMoney = await mountRail()
    expect(onlyMoney.find('[data-test="rail-read-all-trip-193"]').exists()).toBe(false)

    onlyMoney.unmount()
    wrapper = null
    const list = vi.mocked(listNotifications)
    list.mockResolvedValue({
      sections: [section('193', [card(), card({ id: '4', kind: 'almanac_changed' })])],
      personal: [],
      tripCount: 1,
      personalCount: 0,
      total: 2,
    })

    const withAlmanac = await mountRail()
    expect(withAlmanac.find('[data-test="rail-read-all-trip-193"]').exists()).toBe(true)

    await withAlmanac.get('[data-test="rail-read-all-trip-193"]').trigger('click')
    await flushPromises()

    expect(readAllNotifications).toHaveBeenCalledWith('193')
  })

  it('ошибку загрузки показывает вместо списка', async () => {
    listNotifications.mockRejectedValue(new Error('сеть'))

    const rail = await mountRail()

    expect(rail.get('[data-test="rail-error"]').text()).toBe(
      'Не удалось загрузить уведомления',
    )
  })
})

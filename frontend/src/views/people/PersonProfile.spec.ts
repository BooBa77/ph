import { createPinia } from 'pinia'
import { flushPromises, mount } from '@vue/test-utils'
import { enableAutoUnmount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter, type Router } from 'vue-router'

import { ApiError } from '@/api/errors'
import type {
  PublicActivityTrip,
  PublicProfileSections,
  PublicProfileTrip,
  PublicTraces,
  PublicUser,
} from '@/api/users'
import type { SportExperience } from '@/types/sportExperience'
import { useConversationsStore } from '@/stores/conversations'
import type { Conversation } from '@/types/conversations'
import PersonProfile from '@/views/people/PersonProfile.vue'

/**
 * Тесты публичного профиля.
 *
 * Проверяем две вещи: что показывается только публичное (имя, город,
 * «на сайте с») и что удалённый или несуществующий человек не превращается
 * в пустую страницу — 404 объясняется словами.
 *
 * Плюс переписка (01.12.2026; переделана 02.12.2026): в профиле больше нет
 * второго полного чата. Осталась кнопка **«Переписка»** со счётчиком
 * непрочитанных в углу; она ведёт на `/messages/:id`, а при отсутствии
 * диалога заводит его идемпотентным `POST /conversations/direct`. Поведение
 * самой ленты проверяет `ConversationThread.spec.ts` — здесь важно место
 * и переход.
 *
 * **Публичные разделы (02.12.2026).** Профиль умеет показывать «Походы»,
 * «Общие походы» и «Одногруппников» — раздел берётся из маршрута
 * (`meta.personSection`), данные приходят вторым запросом. Здесь важно,
 * что нужный ответ попал в нужный раздел, а разметку списков проверяют
 * `PersonTripList.spec.ts` и `PersonTripMates.spec.ts`.
 */
vi.mock('@/api/users', () => ({
  getPublicUser: vi.fn(),
  getPublicProfileSections: vi.fn(),
}))

vi.mock('@/api/conversations', () => ({
  openDirectConversation: vi.fn(),
}))

/**
 * Объекты человека (06.12.2026) грузятся своим запросом, а не вместе
 * с публичными разделами: раздел «Объекты» должен открываться и тогда,
 * когда походы с достижениями не пришли.
 */
vi.mock('@/api/objects', () => ({
  listObjectsByAuthor: vi.fn(),
}))

/**
 * Кулинарная книга чужого человека (14.12.2026) грузится своим запросом,
 * как и объекты: она не входит в `public-sections`.
 */
vi.mock('@/api/meals', () => ({
  listUserDishes: vi.fn(),
  copyDish: vi.fn(),
}))

import * as conversationsApi from '@/api/conversations'
import * as mealsApi from '@/api/meals'
import * as objectsApi from '@/api/objects'
import * as api from '@/api/users'

const mocked = vi.mocked(api)
const opened = vi.mocked(conversationsApi)
const objects = vi.mocked(objectsApi)
const meals = vi.mocked(mealsApi)

/**
 * Строка ленты — минимум полей, которые читает профиль.
 *
 * Полный `Conversation` здесь не нужен: профиль смотрит только `kind`,
 * `peer.id` и `unreadCount`, а остальное рисует правая колонка.
 */
function feedRow(overrides: Partial<Conversation> = {}): Conversation {
  return {
    id: '42',
    kind: 'direct',
    tripId: null,
    title: 'Иван',
    peer: { id: 'u-1', displayName: 'Иван', avatarUrl: null },
    lastMessage: null,
    lastMessagePreview: null,
    action: null,
    unreadCount: 0,
    tripTitle: null,
    muted: false,
    hidden: false,
    peerLastReadAt: null,
    othersLastReadAt: null,
    myLastReadAt: null,
    ...overrides,
  } as Conversation
}

function makePerson(overrides: Partial<PublicUser> = {}): PublicUser {
  return {
    id: 'u-1',
    displayName: 'Иван',
    avatarUrl: null,
    location: 'Иркутск',
    createdAt: '2026-03-01T10:00:00.000Z',
    isSelf: false,
    hasSharedTrip: false,
    ...overrides,
  }
}

function makeTrip(overrides: Partial<PublicProfileTrip> = {}): PublicProfileTrip {
  return {
    id: '1674',
    goalObjectId: '716',
    goalName: 'Витязь',
    goalType: 'скальник',
    startsAt: '2026-07-10T01:00:00.000Z',
    endsAt: '2026-07-12T10:00:00.000Z',
    status: 'decided',
    completedAt: null,
    isOrganizer: false,
    isCommercial: false,
    ...overrides,
  }
}

function makeSections(overrides: Partial<PublicProfileSections> = {}): PublicProfileSections {
  return {
    trips: [],
    sharedTrips: [],
    tripMates: [],
    sportExperience: null,
    activityTrips: [],
    traces: { total: 0, routes: [], districts: [] },
    ...overrides,
  }
}

/** Завершённый поход в «Активности»: по умолчанию открыт и с целью. */
function makeActivity(overrides: Partial<PublicActivityTrip> = {}): PublicActivityTrip {
  return {
    id: '900',
    goalName: 'Хамар-Дабан',
    startsAt: '2026-09-12T01:00:00.000Z',
    endsAt: '2026-09-14T10:00:00.000Z',
    completedAt: '2026-09-14T12:00:00.000Z',
    canOpen: true,
    activityTypes: ['Пеший поход'],
    ...overrides,
  }
}

/** Пустой спортивный опыт: тесты заполняют только нужные поля. */
function makeExperience(): SportExperience {
  return {
    alpinism: {
      rank: null,
      maxParticipation: null,
      maxLeadership: null,
      rescueToken: false,
      instructorMethodist: null,
      instructorGuide: null,
      instructorGuideLicense: null,
      youthTourismOrganizer: false,
      youthTourismInstructor: false,
      achievements: [],
    },
    skyrunning: { rank: null },
    sportTourism: {
      rank: null,
      maxCategories: {
        hiking: null,
        mountain: null,
        ski: null,
        water: null,
        caving: null,
        bicycle: null,
        horse: null,
        sailing: null,
        autoMoto: null,
      },
      disciplines: {
        nordicWalking: null,
        distanceHiking: null,
        distanceSki: null,
        distanceWater: null,
        distanceCaving: null,
      },
      achievements: [],
    },
  }
}

async function open(
  path = '/people/u-1',
): Promise<{ wrapper: ReturnType<typeof mount>; router: Router }> {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/people', name: 'people', component: { template: '<div />' } },
      {
        path: '/people/:id/achievements',
        name: 'person-achievements',
        component: PersonProfile,
        meta: { personSection: 'achievements' },
      },
      {
        path: '/people/:id/trips',
        name: 'person-trips',
        component: PersonProfile,
        meta: { personSection: 'trips' },
      },
      {
        path: '/people/:id/shared-trips',
        name: 'person-shared-trips',
        component: PersonProfile,
        meta: { personSection: 'shared-trips' },
      },
      {
        path: '/people/:id/trip-mates',
        name: 'person-trip-mates',
        component: PersonProfile,
        meta: { personSection: 'trip-mates' },
      },
      {
        path: '/people/:id/objects',
        name: 'person-objects',
        component: PersonProfile,
        meta: { personSection: 'objects' },
      },
      {
        path: '/people/:id/dishes',
        name: 'person-dishes',
        component: PersonProfile,
        meta: { personSection: 'dishes' },
      },
      {
        path: '/people/:id',
        name: 'person',
        component: PersonProfile,
        meta: { personSection: 'profile' },
      },
      { path: '/profile/personal', name: 'profile-personal', component: { template: '<div />' } },
      // Строка созданного объекта ведёт в карточку раздела «Объекты»:
      // маршрут нужен роутеру теста, иначе ссылка не разрешится.
      { path: '/objects', name: 'objects', component: { template: '<div />' } },
      { path: '/messages/:id', name: 'messages', component: { template: '<div />' } },
      { path: '/trips/:id', name: 'trip', component: { template: '<div />' } },
    ],
  })
  await router.push(path)
  await router.isReady()

  const wrapper = mount(PersonProfile, {
    global: { plugins: [router, createPinia()] },
  })
  await flushPromises()

  return { wrapper, router }
}

describe('PersonProfile', () => {
  enableAutoUnmount(afterEach)

  beforeEach(() => {
    vi.clearAllMocks()
    mocked.getPublicUser.mockResolvedValue(makePerson())
    mocked.getPublicProfileSections.mockResolvedValue(makeSections())
    objects.listObjectsByAuthor.mockResolvedValue([])
    opened.openDirectConversation.mockResolvedValue(feedRow({ id: '42' }))
    meals.listUserDishes.mockResolvedValue({ groups: [] })
  })

  it('показывает имя, город и «на сайте с»', async () => {
    const { wrapper } = await open()

    expect(wrapper.find('[data-test="person-name"]').text()).toBe('Иван')
    expect(wrapper.find('[data-test="person-location"]').text()).toBe('Иркутск')
    expect(wrapper.find('[data-test="person-since"]').text()).toContain('март')
    expect(wrapper.find('[data-test="person-since"]').text()).toContain('2026')
  })

  it('пустой город не рисует строку', async () => {
    mocked.getPublicUser.mockResolvedValue(makePerson({ location: null }))

    const { wrapper } = await open()

    expect(wrapper.find('[data-test="person-location"]').exists()).toBe(false)
  })

  it('свой профиль предлагает открыть настройки профиля', async () => {
    mocked.getPublicUser.mockResolvedValue(makePerson({ isSelf: true }))

    const { wrapper } = await open()

    expect(wrapper.find('[data-test="person-self-link"]').exists()).toBe(true)
  })

  it('чужой профиль ссылки «это вы» не показывает', async () => {
    const { wrapper } = await open()

    expect(wrapper.find('[data-test="person-self-link"]').exists()).toBe(false)
  })

  it('под карточкой — одна кнопка «Переписка», без второго чата', async () => {
    const { wrapper } = await open()

    expect(wrapper.get('[data-test="person-chat-open"]').text()).toContain('Переписка')
    // Полная переписка живёт только на `/messages/:id`: в профиле её больше нет.
    expect(wrapper.find('[data-test="conversation-thread-stub"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="message-list"]').exists()).toBe(false)
  })

  it('у своего профиля переписки нет', async () => {
    mocked.getPublicUser.mockResolvedValue(makePerson({ isSelf: true }))

    const { wrapper } = await open()

    expect(wrapper.find('[data-test="person-chat"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="person-chat-open"]').exists()).toBe(false)
  })

  it('счётчик непрочитанных сообщений стоит в углу кнопки', async () => {
    const { wrapper } = await open()

    const feed = useConversationsStore()
    feed.rows.push(feedRow({ unreadCount: 3 }))

    await flushPromises()

    expect(wrapper.get('[data-test="person-chat-unread"]').text()).toBe('3')
    // Счётчик — сообщения, а не чаты: три сообщения в одном диалоге.
    expect(wrapper.get('[data-test="person-chat-open"]').attributes('aria-label')).toContain(
      'непрочитанных сообщений: 3',
    )
  })

  it('кнопка ведёт в существующий диалог на /messages/:id', async () => {
    const { wrapper, router } = await open()

    const feed = useConversationsStore()
    feed.rows.push(feedRow())

    await wrapper.get('[data-test="person-chat-open"]').trigger('click')
    await flushPromises()

    expect(opened.openDirectConversation).not.toHaveBeenCalled()
    expect(router.currentRoute.value.path).toBe('/messages/42')
  })

  it('без диалога кнопка заводит его и уводит на /messages/:id', async () => {
    const { wrapper, router } = await open()

    await wrapper.get('[data-test="person-chat-open"]').trigger('click')
    await flushPromises()

    expect(opened.openDirectConversation).toHaveBeenCalledWith('u-1')
    expect(router.currentRoute.value.path).toBe('/messages/42')
  })

  it('404 объясняется словами, а не пустой страницей', async () => {
    mocked.getPublicUser.mockRejectedValue(new ApiError(404, 'Пользователь не найден', null))

    const { wrapper } = await open()

    expect(wrapper.find('[data-test="person-error"]').text()).toContain('Человек не найден')
  })

  it('на разделе «Походы» показывает походы человека, а не переписку', async () => {
    mocked.getPublicProfileSections.mockResolvedValue(
      makeSections({ trips: [makeTrip({ id: '1', goalName: 'Витязь' })] }),
    )

    const { wrapper } = await open('/people/u-1/trips')

    expect(wrapper.get('[data-test="person-section-title"]').text()).toBe('Походы')
    expect(wrapper.findAll('[data-test="person-trip"]')).toHaveLength(1)
    expect(wrapper.get('[data-test="person-trip-goal"]').text()).toContain('Витязь')
    expect(wrapper.find('[data-test="person-chat"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="person-chat-open"]').exists()).toBe(false)
  })

  it('раздел «Общие походы» берёт общие походы, а не все', async () => {
    mocked.getPublicProfileSections.mockResolvedValue(
      makeSections({
        trips: [makeTrip({ id: '1', goalName: 'Мой' })],
        sharedTrips: [makeTrip({ id: '2', goalName: 'Общий' })],
      }),
    )

    const { wrapper } = await open('/people/u-1/shared-trips')

    expect(wrapper.get('[data-test="person-section-title"]').text()).toBe('Общие походы')
    const cards = wrapper.findAll('[data-test="person-trip-goal"]')
    expect(cards).toHaveLength(1)
    expect(cards[0]?.text()).toContain('Общий')
  })

  it('раздел «Одногруппники» показывает людей, с кем человек ходил', async () => {
    mocked.getPublicProfileSections.mockResolvedValue(
      makeSections({
        tripMates: [
          {
            userId: 'u-2',
            displayName: 'Анна',
            avatarUrl: null,
            tripsCount: 2,
            lastTripAt: '2026-09-14T10:00:00.000Z',
          },
        ],
      }),
    )

    const { wrapper } = await open('/people/u-1/trip-mates')

    expect(wrapper.get('[data-test="person-section-title"]').text()).toBe('Одногруппники')
    expect(wrapper.get('[data-test="person-mate-name"]').text()).toBe('Анна')
    expect(wrapper.get('[data-test="person-mate-trips"]').text()).toContain('2 похода')
  })

  it('пустые разделы объясняются словами, а не пустым местом', async () => {
    const { wrapper } = await open('/people/u-1/trip-mates')

    expect(wrapper.get('[data-test="person-mates-empty"]').text()).toContain(
      'Одногруппников пока нет',
    )
  })

  it('падение раздела не закрывает профиль: человек и повтор запроса на месте', async () => {
    mocked.getPublicProfileSections.mockRejectedValue(new ApiError(500, 'Ошибка', null))

    const { wrapper } = await open('/people/u-1/trips')

    expect(wrapper.get('[data-test="person-name"]').text()).toBe('Иван')
    expect(wrapper.get('[data-test="person-sections-error"]').text()).toContain(
      'Не удалось загрузить разделы',
    )
    expect(wrapper.find('[data-test="person-sections-retry"]').exists()).toBe(true)
  })

  /**
   * «Достижения» в гостевом режиме (02.12.2026).
   *
   * Заказчик: раздел доступен гостю, но показывает только заполненное.
   * Пустая секция не рисуется вовсе — проверяем это на примере туризма,
   * у которого ничего не заполнено.
   */
  it('раздел «Достижения» показывает заполненное и скрывает пустую секцию', async () => {
    const experience = makeExperience()
    experience.alpinism.rank = 'КМС'
    experience.alpinism.achievements = ['Золотой ледоруб']

    mocked.getPublicProfileSections.mockResolvedValue(makeSections({ sportExperience: experience }))

    const { wrapper } = await open('/people/u-1/achievements')

    expect(wrapper.get('[data-test="person-section-title"]').text()).toBe('Достижения')
    expect(wrapper.get('[data-test="person-achievements-alpinism"]').text()).toContain(
      'Альпинизм и скайраннинг',
    )
    expect(wrapper.text()).toContain('КМС')
    expect(wrapper.text()).toContain('Золотой ледоруб')
    expect(wrapper.text()).toContain('Особое достижение')
    // Подпись «Заполненное человеком…» убрана замечанием 03.12.2026.
    expect(wrapper.text()).not.toContain('Заполненное человеком')

    // У туризма не заполнено ничего — секции нет, как и пустых строк.
    expect(wrapper.find('[data-test="person-achievements-tourism"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="person-achievements-empty"]').exists()).toBe(false)
    expect(wrapper.text()).not.toContain('— нет —')
  })

  it('пустые «Достижения» объясняются словами, а не пустым местом', async () => {
    const { wrapper } = await open('/people/u-1/achievements')

    expect(wrapper.get('[data-test="person-achievements-empty"]').text()).toContain(
      'Достижений пока нет',
    )
    expect(wrapper.find('[data-test="person-achievements-alpinism"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="person-achievements-tourism"]').exists()).toBe(false)
    // Походов тоже нет — «Активности» на экране не появляется.
    expect(wrapper.find('[data-test="person-achievements-activity"]').exists()).toBe(false)
  })

  /**
   * «Активность в PeakHunter» (03.12.2026).
   *
   * Заказчик: в «Достижения» попадают завершённые походы; закрытый поход
   * не прячет участие, но прячет цель. Карточка без ссылки — потому что
   * открыть закрытый поход гостю всё равно нельзя.
   */
  it('показывает завершённые походы: тип, даты, цель', async () => {
    mocked.getPublicProfileSections.mockResolvedValue(
      makeSections({ activityTrips: [makeActivity()] }),
    )

    const { wrapper } = await open('/people/u-1/achievements')

    const card = wrapper.get('[data-test="achievement-trip"]')
    expect(card.attributes('data-open')).toBe('true')
    expect(card.get('[data-test="achievement-trip-types"]').text()).toBe('Пеший поход')
    expect(card.get('[data-test="achievement-trip-dates"]').text()).toContain('2026')
    expect(card.get('[data-test="achievement-trip-goal"]').text()).toBe('Хамар-Дабан')
  })

  it('закрытый поход остаётся в активности, но с «цель скрыта»', async () => {
    mocked.getPublicProfileSections.mockResolvedValue(
      makeSections({
        activityTrips: [makeActivity({ canOpen: false, goalName: null })],
      }),
    )

    const { wrapper } = await open('/people/u-1/achievements')

    const card = wrapper.get('[data-test="achievement-trip"]')
    expect(card.attributes('data-open')).toBe('false')
    expect(card.get('[data-test="achievement-trip-types"]').text()).toBe('Пеший поход')
    expect(card.get('[data-test="achievement-trip-dates"]').text()).toContain('2026')
    expect(card.get('[data-test="achievement-trip-goal-hidden"]').text()).toBe('цель скрыта')
    expect(card.element.tagName).not.toBe('A')
  })

  it('секции «Достижений» сворачиваются, состояние помнится', async () => {
    const experience = makeExperience()
    experience.alpinism.rank = 'КМС'

    mocked.getPublicProfileSections.mockResolvedValue(makeSections({ sportExperience: experience }))

    const { wrapper } = await open('/people/u-1/achievements')

    const details = wrapper.get('[data-test="person-achievements-alpinism-details"]')
    expect((details.element as HTMLDetailsElement).open).toBe(true)

    ;(details.element as HTMLDetailsElement).open = false
    await details.trigger('toggle')

    expect(
      JSON.parse(window.localStorage.getItem('ph.achievements.sections.open') ?? '{}'),
    ).toMatchObject({ alpinism: false })
  })

  /**
   * «Объекты» человека (06.12.2026).
   *
   * Заказчик: в чужом профиле — раздел «Объекты» с тем же списком, что
   * «Мои объекты» в разделе: строка {дата создания + район + тип + название}.
   * Список грузится своим запросом, поэтому раздел обязан открыться и тогда,
   * когда публичные разделы (походы, достижения) упали.
   */
  it('раздел «Объекты»: строка из даты, района, типа и названия', async () => {
    objects.listObjectsByAuthor.mockResolvedValue([
      {
        id: '5001',
        name: 'Пик Черского',
        type: 'вершина',
        url: null,
        latitude: 51.51881,
        longitude: 103.6336,
        coordSource: 'exact',
        parentId: '4001',
        parentName: 'Олхинское плато',
        createdAt: '2026-12-05T10:15:00.000Z',
      },
    ])

    const { wrapper } = await open('/people/u-1/objects')

    expect(objects.listObjectsByAuthor).toHaveBeenCalledWith('u-1')
    expect(wrapper.get('[data-test="person-section-title"]').text()).toBe('Объекты')

    const row = wrapper.get('[data-test="created-object"]')
    expect(row.get('[data-test="created-object-date"]').text()).toContain('2026')
    expect(row.get('[data-test="created-object-district"]').text()).toBe('Олхинское плато')
    expect(row.get('[data-test="created-object-type"]').text()).toBe('вершина')
    expect(row.get('[data-test="created-object-name"]').text()).toBe('Пик Черского')
    // Под списком не должно быть пустой подписи «Одногруппников»: общая ветка
    // публичных разделов не рисуется для «Объектов» (поймано живьём 05.12.2026).
    expect(wrapper.text()).not.toContain('Одногруппников пока нет')
  })

  it('раздел «Объекты» открывается, даже если публичные разделы упали', async () => {
    mocked.getPublicProfileSections.mockRejectedValue(new ApiError(500, 'Сервер недоступен'))
    objects.listObjectsByAuthor.mockResolvedValue([
      {
        id: '5001',
        name: 'Пик Черского',
        type: 'вершина',
        url: null,
        latitude: null,
        longitude: null,
        coordSource: null,
        parentId: '4001',
        parentName: 'Олхинское плато',
        createdAt: '2026-12-05T10:15:00.000Z',
      },
    ])

    const { wrapper } = await open('/people/u-1/objects')

    expect(wrapper.find('[data-test="created-object"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="person-sections-error"]').exists()).toBe(false)
  })

  /**
   * «Кулинарная книга» (14.12.2026).
   *
   * Публичный раздел, но со своим запросом: книга не входит в
   * `public-sections`, поэтому обязана открываться, даже если походы
   * и достижения не пришли. Показываем только непустые группы.
   */
  it('раздел «Кулинарная книга» показывает опубликованные рецепты по группам', async () => {
    meals.listUserDishes.mockResolvedValue({
      groups: [
        {
          id: 1,
          name: 'Каши',
          templateCode: 'porridge',
          dishes: [
            {
              id: 'd1',
              title: 'Гречневая каша',
              note: 'варить 15 минут',
              groupId: 1,
              ingredients: [
                {
                  id: 'i1',
                  product: { id: 1, name: 'Гречка', unit: 'g', weightPerUnitGrams: 1, isMeat: false },
                  amount: 200,
                  grams: 200,
                  isMeat: false,
                },
              ],
              totalGrams: 200,
              isPublished: true,
              publishedAt: '2026-12-10T08:00:00.000Z',
              rating: 5,
              isDownloaded: false,
              isDisliked: false,
              createdAt: '2026-12-10T08:00:00.000Z',
            },
          ],
        },
        { id: 2, name: 'Супы', templateCode: 'soup', dishes: [] },
      ],
    })

    const { wrapper } = await open('/people/u-1/dishes')

    expect(meals.listUserDishes).toHaveBeenCalledWith('u-1')
    expect(wrapper.get('[data-test="person-section-title"]').text()).toBe('Кулинарная книга')
    expect(wrapper.findAll('[data-test="person-dishes-group"]')).toHaveLength(1)
    expect(wrapper.get('[data-test="dish-result-title"]').text()).toBe('Гречневая каша')
    expect(wrapper.find('[data-test="dish-result-copy"]').exists()).toBe(true)
  })

  it('книга открывается, даже если публичные разделы упали', async () => {
    mocked.getPublicProfileSections.mockRejectedValue(new ApiError(500, 'Сервер недоступен'))
    meals.listUserDishes.mockResolvedValue({
      groups: [
        {
          id: 4,
          name: 'Напитки',
          templateCode: 'drink',
          dishes: [
            {
              id: 'd2',
              title: 'Компот',
              note: null,
              groupId: 4,
              ingredients: [],
              totalGrams: 0,
              isPublished: true,
              publishedAt: '2026-12-11T08:00:00.000Z',
              rating: 0,
              isDownloaded: false,
              isDisliked: false,
              createdAt: '2026-12-11T08:00:00.000Z',
            },
          ],
        },
      ],
    })

    const { wrapper } = await open('/people/u-1/dishes')

    expect(wrapper.find('[data-test="dish-result-title"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="person-sections-error"]').exists()).toBe(false)
  })

  /**
   * «Следы» гостю (05.12.2026): видны, когда есть; пустую секцию гость
   * не видит — это правило «гость видит только заполненное».
   */
  it('показывает «Следы» в «Достижениях» гостя', async () => {
    mocked.getPublicProfileSections.mockResolvedValue(
      makeSections({ traces: makeTraces() }),
    )

    const { wrapper } = await open('/people/u-1/achievements')

    const section = wrapper.get('[data-test="person-traces"]')
    expect(section.get('[data-test="person-traces-district-name"]').text()).toBe('Хамар-Дабан')
    expect(section.get('[data-test="person-traces-object"]').text()).toBe(
      'Пик Черского (12.06.2012)',
    )
  })

  it('без следов секции «Следы» у гостя нет', async () => {
    const { wrapper } = await open('/people/u-1/achievements')

    expect(wrapper.find('[data-test="person-traces"]').exists()).toBe(false)
  })
})

/** «Следы» с одной ручной отметкой — самый короткий настоящий случай. */
function makeTraces(): PublicTraces {
  return {
    total: 1,
    routes: [],
    districts: [
      {
        id: '1',
        name: 'Хамар-Дабан',
        total: 1,
        types: [
          {
            type: 'вершина',
            objects: [
              {
                id: '102',
                name: 'Пик Черского',
                type: 'вершина',
                source: 'manual',
                startsAt: null,
                endsAt: null,
                visitYear: 2012,
                visitMonth: 6,
                visitDay: 12,
              },
            ],
          },
        ],
      },
    ],
  }
}

import { createPinia, setActivePinia } from 'pinia'
import { flushPromises, mount } from '@vue/test-utils'
import { describe, expect, it, vi, beforeEach } from 'vitest'

import { ApiError } from '@/api/errors'
import type { GuestTrip } from '@/types/trips'
import GuestTripView from '@/views/trips/GuestTripView.vue'

/**
 * Тесты «Гостевой» вкладки.
 *
 * Главное — что гость видит обзор, но **не видит** того, что решено
 * скрыть: места сбора и состава. Первое обеспечивается DTO на бэкенде
 * (e2e `access.e2e-spec.ts`), второе — тем, что экран рисует ровно
 * гостевые поля.
 */
const auth = vi.hoisted(() => ({
  user: null as { id: string; displayName: string } | null,
}))

vi.mock('@/stores/auth', () => ({ useAuthStore: () => auth }))

vi.mock('@/api/trips', () => ({
  fetchGuestTrip: vi.fn(),
  listTripMessages: vi.fn(),
  sendTripMessage: vi.fn(),
  listTripChats: vi.fn(),
  markTripChatRead: vi.fn(),
  listRequests: vi.fn(),
  createRequest: vi.fn(),
  deleteRequest: vi.fn(),
}))
vi.mock('@/api/objects', () => ({ listObjectsByIds: vi.fn() }))

/**
 * Поток похода: «Гостевая» слушает его с 28.11.2026. `subscribeConversationEvents`
 * нужен чату похода внутри секции — без заглушки он открывал бы сеть.
 */
const events = vi.hoisted(() => ({
  subscribeTripEvents: vi.fn(),
  subscribeConversationEvents: vi.fn(),
}))
vi.mock('@/api/events', () => events)
vi.mock('@/api/diary', () => ({
  getTripAlmanac: vi.fn(),
  createAlmanacEntry: vi.fn(),
  updateAlmanacEntry: vi.fn(),
  deleteAlmanacEntry: vi.fn(),
  // «Впечатления» (12.12.2026): секция под альманахом.
  getTripImpressions: vi.fn(async () => ({
    tripId: '7',
    canWrite: false,
    canManage: false,
    snapshotBuiltAt: null,
    mine: null,
  })),
  saveTripImpression: vi.fn(),
  buildTripAlmanac: vi.fn(),
}))
vi.mock('@/api/tracks', () => ({
  getTripTracks: vi.fn(),
}))

import * as api from '@/api/trips'
import * as objects from '@/api/objects'
import * as diary from '@/api/diary'
import * as tracks from '@/api/tracks'

const mocked = vi.mocked(api)
const mockedObjects = vi.mocked(objects)
const mockedDiary = vi.mocked(diary)
const mockedTracks = vi.mocked(tracks)

function makeGuest(overrides: Partial<GuestTrip> = {}): GuestTrip {
  return {
    id: '7',
    goalObject: { id: '10', name: 'Витязь', type: 'скальник', url: null },
    announcement: 'Идём на майские',
    routeText: 'Подход от станции',
    requirementsText: 'Свои кошки',
    status: 'decided',
    startsAt: '2027-05-05T00:00:00.000Z',
    endsAt: '2027-05-09T00:00:00.000Z',
    completedAt: null,
    cancelledAt: null,
    participants: [],
    isCommercial: true,
    priceRub: 5000,
    priceNote: 'Заброска и питание',
    isOfficial: false,
    isRecruitmentClosed: false,
    ...overrides,
  }
}

async function mountView(tripId = '7'): Promise<ReturnType<typeof mount>> {
  /**
   * Чат похода (`TripChat`) берёт `useAuthStore` в setup, поэтому «Гостевой»
   * без Pinia не монтируется: Vue ловит ошибку стора, и секции чата в дереве
   * не оказывается. Тесты секций обязаны давать приложению тот же контекст,
   * что даёт `App.vue`.
   */
  const wrapper = mount(GuestTripView, {
    props: { tripId },
    global: { plugins: [createPinia()] },
  })
  await flushPromises()

  return wrapper
}

describe('GuestTripView', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    setActivePinia(createPinia())
    window.localStorage.clear()
    auth.user = null
    mocked.fetchGuestTrip.mockResolvedValue(makeGuest())
    mocked.listTripMessages.mockResolvedValue({ messages: [], hasMore: false })
    mocked.listTripChats.mockResolvedValue([])
    mocked.markTripChatRead.mockResolvedValue(undefined)
    mocked.listRequests.mockResolvedValue([])
    events.subscribeTripEvents.mockReturnValue(() => {})
    events.subscribeConversationEvents.mockReturnValue(() => {})
    mockedObjects.listObjectsByIds.mockResolvedValue([])
    mockedDiary.getTripAlmanac.mockResolvedValue({
      tripId: '7',
      completedAt: '2026-11-18T10:00:00.000Z',
      canWrite: false,
      canManage: false,
      entries: [],
      photoCount: 0,
      photoLimit: 10,
      canPropose: false,
      coverProposals: [],
      snapshot: null,
      canBuild: false,
    })
    mockedTracks.getTripTracks.mockResolvedValue({
      tripId: '7',
      phase: 'result',
      canAdd: false,
      canManage: false,
      showDownloadHint: false,
      // Гость видит итоговую секцию только с картой (12.12.2026).
      mapUrl: 'https://nakarte.me/#min=2/1/1/1&nktj=abc',
      tracks: [],
    })
  })

  it('показывает обзор: цель, даты, статус, рамку, маршрут и требования', async () => {
    const wrapper = await mountView()

    expect(wrapper.find('[data-test="guest-goal"]').text()).toContain('Витязь')
    expect(wrapper.find('[data-test="guest-dates"]').text()).toContain('2027')
    expect(wrapper.find('[data-test="guest-status"]').text()).toBe('Решено')
    expect(wrapper.find('[data-test="guest-frame"]').text()).toContain('коммерческий')
    expect(wrapper.find('[data-test="guest-route"]').text()).toContain('Подход')
    expect(wrapper.find('[data-test="guest-requirements"]').text()).toContain('кошки')
  })

  /**
   * Замечание заказчика 28.11.2026: «Админ меняет свойства похода — даты,
   * цель, состав, — а гостевые других пользователей не реагируют».
   * «Гостевая» слушает общий канал похода (`channel = trip`, доступен гостю)
   * и перечитывает свой запрос без перезагрузки.
   */
  it('перечитывает обзор по событию похода, без «Загружаем…»', async () => {
    const wrapper = await mountView()

    expect(events.subscribeTripEvents).toHaveBeenCalledWith(
      '7',
      expect.any(Function),
      'trip',
    )
    expect(wrapper.find('[data-test="guest-dates"]').text()).toContain('мая')

    mocked.fetchGuestTrip.mockResolvedValue(
      makeGuest({
        startsAt: '2027-06-01T00:00:00.000Z',
        endsAt: '2027-06-05T00:00:00.000Z',
      }),
    )

    const onEvent = events.subscribeTripEvents.mock.calls[0]?.[1] as (event: {
      scope: string
    }) => void
    onEvent({ scope: 'trip' })
    await flushPromises()

    expect(wrapper.find('[data-test="guest-dates"]').text()).toContain('июня')
    expect(wrapper.find('[data-test="guest-loading"]').exists()).toBe(false)
  })

  /**
   * Замечания заказчика к шагу 09.11.2026: подпись «Когда» — это «Даты»,
   * готовность вынесена в отдельную строку «Статус», а информация
   * по стоимости скрыта из-за юридических вопросов.
   */
  it('подписи «Даты» и «Статус», а не «Когда» со статусом в одной строке', async () => {
    const wrapper = await mountView()
    const labels = wrapper.findAll('dt').map((label) => label.text())

    expect(labels).toContain('Даты')
    expect(labels).toContain('Статус')
    expect(labels).not.toContain('Когда')
    expect(wrapper.find('[data-test="guest-dates"]').text()).not.toContain('Решено')
  })

  it('стоимости на «Гостевой» нет: ни блока, ни суммы', async () => {
    const wrapper = await mountView()

    expect(wrapper.text()).not.toContain('Что входит в стоимость')
    expect(wrapper.text()).not.toContain('Заброска и питание')
    expect(wrapper.text()).not.toContain('5000')
    expect(wrapper.find('[data-test="guest-frame"]').text()).not.toContain('₽')
  })

  it('у мечты без дат написано «не заданы», а не статус вместо даты', async () => {
    mocked.fetchGuestTrip.mockResolvedValue(
      makeGuest({ status: 'idea', startsAt: null, endsAt: null, isCommercial: false }),
    )

    const wrapper = await mountView()

    expect(wrapper.find('[data-test="guest-dates"]').text()).toBe('не заданы')
    expect(wrapper.find('[data-test="guest-status"]').text()).toBe('Мечта')
  })

  it('значения обзора и имена в составе — полужирные', async () => {
    mocked.fetchGuestTrip.mockResolvedValue(
      makeGuest({
        participants: [
          {
            userId: 'u-1',
            displayName: 'Анна',
            avatarUrl: null,
            status: 'going',
            roles: [],
            isOrganizer: false,
            isVirtual: false,
            createdAt: '2026-10-14T10:00:00.000Z',
            updatedAt: '2026-10-14T10:00:00.000Z',
          },
        ],
      }),
    )

    const wrapper = await mountView()

    // font-semibold — слова заказчика «оформи жирным шрифтом покрупнее».
    expect(wrapper.find('[data-test="guest-goal"]').classes()).toContain('font-semibold')
    expect(wrapper.find('[data-test="guest-dates"]').classes()).toContain('font-semibold')
    expect(wrapper.find('[data-test="guest-status"]').classes()).toContain('font-semibold')
    expect(wrapper.find('[data-test="guest-participants"] span').classes()).toContain(
      'font-semibold',
    )
  })

  it('места сбора на обзоре нет', async () => {
    const wrapper = await mountView()

    expect(wrapper.text()).not.toContain('Место сбора')
  })

  it('состав виден всем: имя, роль и статус', async () => {
    // С 21.10.2026 «Гостевая» одна для всех: состав — часть анонса.
    mocked.fetchGuestTrip.mockResolvedValue(
      makeGuest({
        participants: [
          {
            userId: 'u-1',
            displayName: 'Ваня',
            avatarUrl: null,
            status: 'going',
            roles: [
              { code: 'organizer', name: 'Организатор' },
              { code: 'quartermaster', name: 'Завхоз' },
            ],
            isOrganizer: true,
            isVirtual: false,
            createdAt: '2026-10-14T10:00:00.000Z',
            updatedAt: '2026-10-14T10:00:00.000Z',
          },
        ],
      }),
    )

    const wrapper = await mountView()
    const list = wrapper.find('[data-test="guest-participants"]')

    expect(list.exists()).toBe(true)
    expect(list.text()).toContain('Ваня')
    expect(list.text()).toContain('организатор')
    // Роль «Организатор» не дублируется: её заменяет подпись выше.
    expect(list.text()).not.toContain('Организатор')
    expect(list.text()).toContain('Завхоз')
    expect(list.text()).toContain('Идёт')
  })

  it('присутствие видно гостю: «на маршруте», «вернулся», «не отметился»', async () => {
    mocked.fetchGuestTrip.mockResolvedValue(
      makeGuest({
        // Поход уже начался: только тогда «не отметился» — факт, а не шум.
        startsAt: '2026-11-16T00:00:00.000Z',
        participants: [
          {
            userId: 'u-1',
            displayName: 'Сергей',
            avatarUrl: null,
            status: 'going',
            roles: [],
            isOrganizer: true,
            isVirtual: false,
            createdAt: '2026-10-14T10:00:00.000Z',
            updatedAt: '2026-10-14T10:00:00.000Z',
            presenceStatus: 'route',
          },
          {
            userId: 'u-2',
            displayName: 'Марина',
            avatarUrl: null,
            status: 'going',
            roles: [],
            isOrganizer: false,
            isVirtual: false,
            createdAt: '2026-10-14T10:00:00.000Z',
            updatedAt: '2026-10-14T10:00:00.000Z',
            presenceStatus: 'returned',
          },
          {
            userId: 'u-3',
            displayName: 'Пётр',
            avatarUrl: null,
            status: 'going',
            roles: [],
            isOrganizer: false,
            isVirtual: false,
            createdAt: '2026-10-14T10:00:00.000Z',
            updatedAt: '2026-10-14T10:00:00.000Z',
            presenceStatus: 'none',
          },
        ],
      }),
    )

    const wrapper = await mountView()
    const list = wrapper.get('[data-test="guest-participants"]')

    expect(list.text()).toContain('На маршруте')
    expect(list.text()).toContain('Вернулся')
    expect(list.text()).toContain('Не отметился')
  })

  it('404 объясняется словами «закрыт», а не пустой страницей', async () => {
    mocked.fetchGuestTrip.mockRejectedValue(new ApiError(404, 'Поход не найден', null))

    const wrapper = await mountView()

    expect(wrapper.find('[data-test="guest-error"]').text()).toContain('закрыт')
  })

  /**
   * Решение заказчика 22.11.2026: «обе секции „гостевой чат“ и „Альманах“
   * сделать сворачиваемыми, как Снаряжение и Питание. Гостевая должна
   * помнить состояние при переходах между закладками».
   *
   * Замечание 27.11.2026: «в новом походе свёрнут гостевой чат… должно быть
   * у каждого похода своё значение». Ключ и раньше был на поход, но у похода
   * без записи секция была закрыта — человек принимал это за чужое значение
   * из другого похода. Теперь «открыт» — умолчание, «свернул» — запись.
   */
  it('гостевой чат открыт у похода без записи, своё «свернул» помнится на поход', async () => {
    const first = await mountView()
    const section = first.get('[data-test="guest-chat-section"]')

    expect(section.element.hasAttribute('open')).toBe(true)

    // Свернул сам: закрываем секцию и сообщаем об этом, как браузер.
    ;(section.element as HTMLDetailsElement).open = false
    await section.trigger('toggle')
    expect(JSON.parse(window.localStorage.getItem('ph.tripGuestView.open.7') ?? '{}')).toMatchObject({
      chat: false,
    })

    const second = await mountView()
    expect(second.get('[data-test="guest-chat-section"]').element.hasAttribute('open')).toBe(false)

    // Соседний поход не наследует ни открытость, ни свёрнутость.
    const other = await mountView('9')
    expect(other.get('[data-test="guest-chat-section"]').element.hasAttribute('open')).toBe(true)
  })

  it('альманах — секция «Гостевой» только у завершённого; треки — у открытого и завершённого', async () => {
    const planned = await mountView()
    expect(planned.find('[data-test="trip-almanac"]').exists()).toBe(false)
    // С 14.12.2026 у открытого похода есть секция планируемых треков.
    expect(planned.find('[data-test="tracks-section"]').exists()).toBe(true)

    mocked.fetchGuestTrip.mockResolvedValue(
      makeGuest({ completedAt: '2026-11-18T10:00:00.000Z' }),
    )

    const completed = await mountView()
    expect(completed.find('[data-test="trip-almanac"]').exists()).toBe(true)
    expect(completed.find('[data-test="tracks-section"]').exists()).toBe(true)
    expect(mockedDiary.getTripAlmanac).toHaveBeenCalledWith('7')
    expect(mockedTracks.getTripTracks).toHaveBeenCalledWith('7')

    /**
     * Живая правка альманаха (11.12.2026): кадр `scope = 'almanac'`
     * перечитывает только альманах. Шапку похода не трогаем — у неё
     * своё событие `trip`.
     */
    mockedDiary.getTripAlmanac.mockClear()
    mocked.fetchGuestTrip.mockClear()

    const onEvent = events.subscribeTripEvents.mock.calls.at(-1)?.[1] as (event: {
      scope: string
      actorId?: string
    }) => void
    onEvent({ scope: 'almanac' })
    await flushPromises()

    expect(mockedDiary.getTripAlmanac).toHaveBeenCalledWith('7')
    expect(mocked.fetchGuestTrip).not.toHaveBeenCalled()

    /**
     * Секция «Фото похода» (12.12.2026): кадр `scope = 'photos'` — чужое
     * предложение обложки — тоже перечитывает только альманах.
     */
    mockedDiary.getTripAlmanac.mockClear()
    onEvent({ scope: 'photos', actorId: 'u-boris' })
    await flushPromises()

    expect(mockedDiary.getTripAlmanac).toHaveBeenCalledWith('7')
    expect(mocked.fetchGuestTrip).not.toHaveBeenCalled()

    /**
     * Секция «Треки» (12.12.2026): кадр `scope = 'tracks'` перечитывает
     * только треки — альманах и шапка похода остаются при своих событиях.
     */
    mockedDiary.getTripAlmanac.mockClear()
    mockedTracks.getTripTracks.mockClear()
    onEvent({ scope: 'tracks', actorId: 'u-boris' })
    await flushPromises()

    expect(mockedTracks.getTripTracks).toHaveBeenCalledWith('7')
    expect(mockedDiary.getTripAlmanac).not.toHaveBeenCalled()
    expect(mocked.fetchGuestTrip).not.toHaveBeenCalled()

    // Своё действие трек не перечитывает: ответ ручки уже применён.
    auth.user = { id: 'u-anna', displayName: 'Анна' }
    mockedTracks.getTripTracks.mockClear()
    onEvent({ scope: 'tracks', actorId: 'u-anna' })
    await flushPromises()

    expect(mockedTracks.getTripTracks).not.toHaveBeenCalled()

    // Отменённому походу альманах и треки не нужны — даже по кнопке
    // (решение заказчика 12.12.2026).
    mocked.fetchGuestTrip.mockResolvedValue(
      makeGuest({ cancelledAt: '2026-11-26T10:00:00.000Z' }),
    )

    const cancelled = await mountView()
    expect(cancelled.find('[data-test="trip-almanac"]').exists()).toBe(false)
    expect(cancelled.find('[data-test="tracks-section"]').exists()).toBe(false)
  })

  /**
   * Заявка на участие с «Гостевой» (28.11.2026).
   *
   * Заказчик: «не вижу у Анны кнопки запроса на участие». Гость видит
   * только «Гостевую», а кнопка «Хочу с вами» жила на «Участниках» — куда
   * его не пускают. Теперь заявка подаётся прямо из обзора.
   */
  it('гость видит «Хочу с вами» и подаёт заявку', async () => {
    auth.user = { id: 'u-anna', displayName: 'Анна' }
    mocked.createRequest.mockResolvedValue({
      userId: 'u-anna',
      displayName: 'Анна',
      avatarUrl: null,
      direction: 'apply',
      message: null,
      createdByUserId: 'u-anna',
      createdAt: '2026-11-27T03:00:00.000Z',
    })

    const wrapper = await mountView()

    expect(wrapper.find('[data-test="guest-apply"]').exists()).toBe(true)

    await wrapper.find('[data-test="guest-apply"]').trigger('click')
    await flushPromises()

    expect(mocked.createRequest).toHaveBeenCalledWith('7', { direction: 'apply' })
    expect(wrapper.find('[data-test="guest-apply"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="guest-my-request"]').text()).toContain(
      'Заявка отправлена',
    )
  })

  it('висящая заявка показывается вместо кнопки, её можно отозвать', async () => {
    auth.user = { id: 'u-anna', displayName: 'Анна' }
    mocked.listRequests.mockResolvedValue([
      {
        userId: 'u-anna',
        displayName: 'Анна',
        avatarUrl: null,
        direction: 'apply',
        message: null,
        createdByUserId: 'u-anna',
        createdAt: '2026-11-27T03:00:00.000Z',
      },
    ])
    mocked.deleteRequest.mockResolvedValue(undefined)

    const wrapper = await mountView()

    expect(wrapper.find('[data-test="guest-apply"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="guest-my-request"]').exists()).toBe(true)

    await wrapper.find('[data-test="guest-withdraw-apply"]').trigger('click')
    await flushPromises()

    expect(mocked.deleteRequest).toHaveBeenCalledWith('7', 'u-anna')
  })

  it('приглашённому не показывает «Заявка отправлена» — его позвали, а не он просился', async () => {
    auth.user = { id: 'u-anna', displayName: 'Анна' }
    mocked.fetchGuestTrip.mockResolvedValue(
      makeGuest({
        participants: [
          {
            userId: 'u-anna',
            displayName: 'Анна',
            avatarUrl: null,
            status: 'invited',
            roles: [],
            isOrganizer: false,
            isVirtual: false,
            createdAt: '2026-10-14T10:00:00.000Z',
            updatedAt: '2026-10-14T10:00:00.000Z',
          },
        ],
      }),
    )
    // Тикет приглашения лежит в том же списке, что и заявки.
    mocked.listRequests.mockResolvedValue([
      {
        userId: 'u-anna',
        displayName: 'Анна',
        avatarUrl: null,
        direction: 'invite',
        message: null,
        createdByUserId: 'u-1',
        createdAt: '2026-11-27T03:00:00.000Z',
      },
    ])

    const wrapper = await mountView()

    expect(wrapper.find('[data-test="guest-my-request"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="guest-apply"]').exists()).toBe(false)
  })

  it('участнику кнопки заявки нет', async () => {
    auth.user = { id: 'u-1', displayName: 'Сергей' }
    mocked.fetchGuestTrip.mockResolvedValue(
      makeGuest({
        participants: [
          {
            userId: 'u-1',
            displayName: 'Сергей',
            avatarUrl: null,
            status: 'going',
            roles: [],
            isOrganizer: true,
            isVirtual: false,
            createdAt: '2026-10-14T10:00:00.000Z',
            updatedAt: '2026-10-14T10:00:00.000Z',
          },
        ],
      }),
    )

    const wrapper = await mountView()

    expect(wrapper.find('[data-test="guest-apply"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="guest-my-request"]').exists()).toBe(false)
    // Список заявок участнику не запрашивается: заявок у него не бывает.
    expect(mocked.listRequests).not.toHaveBeenCalled()
  })

  it('отказавшемуся заявку не предлагает — сервер ответил бы «уже в составе»', async () => {
    auth.user = { id: 'u-1', displayName: 'Сергей' }
    mocked.fetchGuestTrip.mockResolvedValue(
      makeGuest({
        participants: [
          {
            userId: 'u-1',
            displayName: 'Сергей',
            avatarUrl: null,
            status: 'declined',
            roles: [],
            isOrganizer: false,
            isVirtual: false,
            createdAt: '2026-10-14T10:00:00.000Z',
            updatedAt: '2026-10-14T10:00:00.000Z',
          },
        ],
      }),
    )

    const wrapper = await mountView()

    expect(wrapper.find('[data-test="guest-apply"]').exists()).toBe(false)
    expect(mocked.listRequests).not.toHaveBeenCalled()
  })

  it('при закрытом наборе «Хочу с вами» нет — есть объяснение', async () => {
    auth.user = { id: 'u-anna', displayName: 'Анна' }
    mocked.fetchGuestTrip.mockResolvedValue(makeGuest({ isRecruitmentClosed: true }))

    const wrapper = await mountView()

    expect(wrapper.find('[data-test="guest-apply"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="guest-recruitment-closed"]').text()).toContain(
      'Набор закрыт',
    )
  })
})

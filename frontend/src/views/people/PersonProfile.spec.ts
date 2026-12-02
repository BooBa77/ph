import { createPinia } from 'pinia'
import { flushPromises, mount } from '@vue/test-utils'
import { enableAutoUnmount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter, type Router } from 'vue-router'

import { ApiError } from '@/api/errors'
import type { PublicProfileSections, PublicProfileTrip, PublicUser } from '@/api/users'
import PersonProfile from '@/views/people/PersonProfile.vue'

/**
 * Тесты публичного профиля.
 *
 * Проверяем две вещи: что показывается только публичное (имя, город,
 * «на сайте с») и что удалённый или несуществующий человек не превращается
 * в пустую страницу — 404 объясняется словами.
 *
 * Плюс переписка (01.12.2026): под карточкой стоит общий
 * `ConversationThread`, кнопки «Написать сообщение» больше нет, у своего
 * профиля переписки нет, а ссылка «Вся переписка» появляется, когда
 * компонент нашёл диалог. Сам компонент подменён заглушкой: его поведение
 * проверяет `ConversationThread.spec.ts`, здесь важно место и режим.
 *
 * С 02.12.2026 профиль — короткая версия: последние 5 сообщений без
 * истории (`pageSize = 5`, `showHistory = false`), поле ввода остаётся,
 * за полной историей ведёт «Вся переписка» → `/messages/:id`.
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

vi.mock('@/components/messages/ConversationThread.vue', () => ({
  default: {
    name: 'ConversationThread',
    props: {
      conversationId: { type: String, default: null },
      peerUserId: { type: String, default: null },
      readOnVisible: { type: Boolean, default: false },
      listClass: { type: String, default: '' },
      pageSize: { type: Number, default: 50 },
      showHistory: { type: Boolean, default: true },
    },
    emits: ['update:conversation'],
    template: '<div data-test="conversation-thread-stub" />',
  },
}))

import * as api from '@/api/users'

const mocked = vi.mocked(api)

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
  return { trips: [], sharedTrips: [], tripMates: [], ...overrides }
}

async function open(
  path = '/people/u-1',
): Promise<{ wrapper: ReturnType<typeof mount>; router: Router }> {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/people', name: 'people', component: { template: '<div />' } },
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
        path: '/people/:id',
        name: 'person',
        component: PersonProfile,
        meta: { personSection: 'profile' },
      },
      { path: '/profile/personal', name: 'profile-personal', component: { template: '<div />' } },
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

  it('под карточкой — короткая переписка с этим человеком, без кнопки «Написать»', async () => {
    const { wrapper } = await open()

    const thread = wrapper.getComponent({ name: 'ConversationThread' })

    expect(thread.props('peerUserId')).toBe('u-1')
    // Прочтение — только когда блок виден: на 390 чат ниже карточки.
    expect(thread.props('readOnVisible')).toBe(true)
    // Последние пять без истории: полная переписка — на `/messages/:id`.
    expect(thread.props('pageSize')).toBe(5)
    expect(thread.props('showHistory')).toBe(false)
    // Кнопка убрана решением заказчика: поле ввода уже здесь.
    expect(wrapper.find('[data-test="person-write"]').exists()).toBe(false)
  })

  it('у своего профиля переписки нет', async () => {
    mocked.getPublicUser.mockResolvedValue(makePerson({ isSelf: true }))

    const { wrapper } = await open()

    expect(wrapper.find('[data-test="person-chat"]').exists()).toBe(false)
    expect(wrapper.findComponent({ name: 'ConversationThread' }).exists()).toBe(false)
  })

  it('ссылка «Вся переписка» появляется, когда диалог найден', async () => {
    const { wrapper } = await open()

    expect(wrapper.find('[data-test="person-chat-open"]').exists()).toBe(false)

    wrapper.getComponent({ name: 'ConversationThread' }).vm.$emit('update:conversation', {
      id: '42',
    })
    await flushPromises()

    const link = wrapper.get('[data-test="person-chat-open"]')

    expect(link.text()).toBe('Вся переписка')
    expect(link.attributes('href')).toBe('/messages/42')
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
    expect(wrapper.findComponent({ name: 'ConversationThread' }).exists()).toBe(false)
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
})

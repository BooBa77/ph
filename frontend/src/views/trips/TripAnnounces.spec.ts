import { mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { createPinia, type Pinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { createMemoryHistory, createRouter, type Router } from 'vue-router'

import { useTripFilterStore } from '@/stores/tripFilter'
import type { Trip, TripFilter, TripListResponse } from '@/types/trips'
import TripAnnounces from '@/views/trips/TripAnnounces.vue'

/**
 * Тесты страницы анонсов (28.11.2026).
 *
 * Проверяем то, ради чего страница сделана: **что именно уходит в запрос**.
 * «Любое значение» обязано быть отсутствием параметра, а не `false`;
 * несколько значений свойства — повторением ключа; смена фильтра —
 * новым запросом с первой страницы.
 *
 * Шаблон по умолчанию применяется при входе без параметров: у нового
 * человека это «Следующие выходные». Мусор в адресе не применяется,
 * но и не ломает ленту.
 *
 * Таймеры поддельные: у поиска объекта и людей задержка, и ждать её
 * по-настоящему значит делать тесты медленными.
 */
const mocks = vi.hoisted(() => ({
  listTrips: vi.fn(),
  listObjects: vi.fn(),
  listObjectsByIds: vi.fn(),
  listTripFilters: vi.fn(),
  createTripFilter: vi.fn(),
  updateTripFilter: vi.fn(),
  removeTripFilter: vi.fn(),
}))

vi.mock('@/api/trips', () => ({ listTrips: mocks.listTrips }))
vi.mock('@/api/tripFilters', () => ({
  listTripFilters: mocks.listTripFilters,
  createTripFilter: mocks.createTripFilter,
  updateTripFilter: mocks.updateTripFilter,
  removeTripFilter: mocks.removeTripFilter,
}))
vi.mock('@/api/objects', () => ({
  listObjects: mocks.listObjects,
  listObjectsByIds: mocks.listObjectsByIds,
}))

const TEMPLATE: TripFilter = {
  id: 'f-1',
  name: 'Следующие выходные',
  values: {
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
  },
  notify: false,
  interestingUsers: [],
  excludedUsers: [],
  createdAt: '2026-11-28T10:00:00.000Z',
  updatedAt: '2026-11-28T10:00:00.000Z',
}

const VITYAZ = {
  id: '10',
  name: 'Витязь',
  type: 'скальник',
  url: null,
  parentId: '9',
  parentName: 'Олхинское плато',
}

const BASE: Trip = {
  id: '1',
  organizerUserId: 'u-1',
  organizerName: 'Сергей',
  goalObjectId: '10',
  goalObject: { id: '10', name: 'Витязь', type: 'скальник', url: null },
  announcement: 'Идём на майские',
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

const trip = (overrides: Partial<Trip> = {}): Trip => ({ ...BASE, ...overrides })

const page = (trips: Trip[], total = trips.length): TripListResponse => ({ trips, total })

/** Дать промисам и планировщику Vue разрешиться. */
async function settle() {
  for (let index = 0; index < 4; index += 1) {
    await vi.advanceTimersByTimeAsync(0)
    await nextTick()
  }
}

/** Запрос, который ушёл последним. */
function lastQuery(): Record<string, unknown> {
  const calls = mocks.listTrips.mock.calls
  return (calls[calls.length - 1]?.[0] ?? {}) as Record<string, unknown>
}

interface Opened {
  wrapper: VueWrapper
  router: Router
  pinia: Pinia
}

/**
 * Смонтировать страницу и дождаться первой загрузки.
 *
 * Роутер настоящий: карточка похода — ссылка, а фильтры живут в адресе,
 * и без роутера не проверить ни то, ни другое.
 */
async function open(query: Record<string, string> = {}): Promise<Opened> {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/trips/announces', name: 'trips-announces', component: TripAnnounces },
      { path: '/trips/:id', name: 'trip', component: { template: '<div />' } },
    ],
  })
  await router.push({ path: '/trips/announces', query })
  await router.isReady()

  const pinia = createPinia()
  const wrapper = mount(TripAnnounces, { global: { plugins: [router, pinia] } })
  await settle()
  await settle()

  return { wrapper, router, pinia }
}

describe('TripAnnounces', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    localStorage.clear()

    mocks.listTrips.mockReset()
    mocks.listObjects.mockReset()
    mocks.listObjectsByIds.mockReset()
    mocks.listTripFilters.mockReset()

    mocks.listTrips.mockResolvedValue(page([trip()]))
    mocks.listObjects.mockResolvedValue([VITYAZ])
    mocks.listObjectsByIds.mockResolvedValue([VITYAZ])
    mocks.listTripFilters.mockResolvedValue([TEMPLATE])
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('первый запрос — чужие походы по шаблону «Следующие выходные»', async () => {
    await open()

    expect(mocks.listTrips).toHaveBeenCalledTimes(1)
    expect(lastQuery()).toMatchObject({ mine: false, limit: 20, offset: 0 })
    expect(lastQuery().when).toEqual(['weekend'])
    expect(lastQuery().isCommercial).toBeUndefined()
    expect(lastQuery().isOfficial).toBeUndefined()
    expect(lastQuery().goalObjectIds).toBeUndefined()
  })

  it('показывает карточки, общее число и имя шаблона', async () => {
    mocks.listTrips.mockResolvedValue(page([trip(), trip({ id: '2' })], 7))
    const { wrapper } = await open()

    expect(wrapper.findAll('[data-test="trip-card"]')).toHaveLength(2)
    expect(wrapper.find('[data-test="announces-total"]').text()).toContain('7')
    expect(wrapper.find('[data-test="announces-total"]').text()).toContain(
      'Следующие выходные',
    )
  })

  it('фильтры из адреса применяются, шаблон их не перебивает', async () => {
    const { wrapper } = await open({
      when: 'ongoing',
      statuses: 'decided',
      activityTypeIds: '3',
      isCommercial: 'true',
      goalObjectIds: '10',
    })

    expect(lastQuery()).toMatchObject({
      when: ['ongoing'],
      statuses: ['decided'],
      activityTypeIds: [3],
      goalObjectIds: ['10'],
      isCommercial: true,
      offset: 0,
    })

    expect(wrapper.findAll('[data-test="trip-card"]')).toHaveLength(1)
  })

  it('правка фильтра в сторе переписывает адрес и перезагружает ленту', async () => {
    const { router, pinia } = await open()
    const store = useTripFilterStore(pinia)

    expect(lastQuery().statuses).toBeUndefined()

    store.values.statuses = ['planning']
    await settle()

    expect(mocks.listTrips).toHaveBeenCalledTimes(2)
    expect(lastQuery().statuses).toEqual(['planning'])
    expect(router.currentRoute.value.query.statuses).toEqual(['planning'])
    expect(router.currentRoute.value.query.when).toEqual(['weekend'])
  })

  it('мусор в адресе не уходит в запрос, а шаблон по умолчанию остаётся', async () => {
    const { wrapper } = await open({
      when: 'когда-нибудь',
      statuses: 'готов',
      activityTypeIds: 'abc',
      objectId: 'не-число',
    })

    expect(lastQuery().when).toEqual(['weekend'])
    expect(lastQuery().statuses).toBeUndefined()
    expect(lastQuery().activityTypeIds).toBeUndefined()
    expect(lastQuery().goalObjectIds).toBeUndefined()
    expect(wrapper.findAll('[data-test="trip-card"]')).toHaveLength(1)
  })

  it('пустая лента без фильтра зовёт создать поход, с фильтром — изменить', async () => {
    mocks.listTrips.mockResolvedValue(page([]))
    mocks.listTripFilters.mockResolvedValue([])

    const { wrapper } = await open()
    expect(wrapper.find('[data-test="announces-empty"]').text()).toContain('Анонсов пока нет')

    const withFilter = await open({ when: 'weekend' })
    expect(withFilter.wrapper.find('[data-test="announces-empty"]').text()).toContain(
      'ничего не нашлось',
    )
  })

  it('«показать ещё» догружает следующую страницу, а не первую', async () => {
    mocks.listTrips
      .mockResolvedValueOnce(page([trip(), trip({ id: '2' })], 3))
      .mockResolvedValueOnce(page([trip({ id: '3' })], 3))

    const { wrapper } = await open()

    const more = wrapper.find('[data-test="announces-more"]')
    expect(more.text()).toContain('1')

    await more.trigger('click')
    await settle()

    expect(lastQuery()).toMatchObject({ offset: 2 })
    expect(wrapper.findAll('[data-test="trip-card"]')).toHaveLength(3)
    expect(wrapper.find('[data-test="announces-more"]').exists()).toBe(false)
  })

  it('сбой загрузки показывается и повторяется по кнопке', async () => {
    mocks.listTrips.mockRejectedValueOnce(new Error('сеть')).mockResolvedValueOnce(page([trip()]))
    const { wrapper } = await open()

    expect(wrapper.find('[data-test="announces-error"]').exists()).toBe(true)

    await wrapper.find('[data-test="announces-retry"]').trigger('click')
    await settle()

    expect(wrapper.find('[data-test="announces-error"]').exists()).toBe(false)
    expect(wrapper.findAll('[data-test="trip-card"]')).toHaveLength(1)
  })
})

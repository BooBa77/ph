import { mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { createPinia, type Pinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { createMemoryHistory, createRouter, type Router } from 'vue-router'

import { useTripFilterStore } from '@/stores/tripFilter'
import type { Trip, TripFilter, TripFilterState, TripListResponse } from '@/types/trips'
import TripAnnounces from '@/views/trips/TripAnnounces.vue'

/**
 * Тесты страницы анонсов (29.11.2026).
 *
 * Проверяем: что уходит в запрос, как применяется шаблон по умолчанию,
 * и главное с живой проверки — **редактор заменяет ленту**: пока он открыт,
 * плашек нет; «Применить» возвращает их и обновляет адрес; правка черновика
 * до применения ленту не трогает.
 */
const mocks = vi.hoisted(() => ({
  listTrips: vi.fn(),
  listTripTypes: vi.fn(),
  listObjects: vi.fn(),
  listObjectsByIds: vi.fn(),
  searchUsers: vi.fn(),
  listTripFilters: vi.fn(),
  getTripFilterState: vi.fn(),
  saveTripFilterState: vi.fn(),
  createTripFilter: vi.fn(),
  updateTripFilter: vi.fn(),
  removeTripFilter: vi.fn(),
  subscribeAnnouncesEvents: vi.fn(),
}))

vi.mock('@/api/trips', () => ({
  listTrips: mocks.listTrips,
  listTripTypes: mocks.listTripTypes,
}))
vi.mock('@/api/users', () => ({ searchUsers: mocks.searchUsers }))
vi.mock('@/api/events', () => ({
  subscribeAnnouncesEvents: mocks.subscribeAnnouncesEvents,
}))
vi.mock('@/api/tripFilters', () => ({
  listTripFilters: mocks.listTripFilters,
  getTripFilterState: mocks.getTripFilterState,
  saveTripFilterState: mocks.saveTripFilterState,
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

const STATE: TripFilterState = {
  values: TEMPLATE.values,
  baseFilterId: TEMPLATE.id,
  notify: false,
  interestingUsers: [],
  excludedUsers: [],
  updatedAt: TEMPLATE.updatedAt,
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
  for (let index = 0; index < 5; index += 1) {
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

async function open(query: Record<string, string | string[]> = {}): Promise<Opened> {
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
    mocks.listTripTypes.mockReset()
    mocks.listObjects.mockReset()
    mocks.listObjectsByIds.mockReset()
    mocks.searchUsers.mockReset()
    mocks.listTripFilters.mockReset()
    mocks.getTripFilterState.mockReset()
    mocks.saveTripFilterState.mockReset()
    mocks.subscribeAnnouncesEvents.mockReset()
    mocks.subscribeAnnouncesEvents.mockReturnValue(() => {})

    mocks.listTrips.mockResolvedValue(page([trip()]))
    mocks.listTripTypes.mockResolvedValue({ types: [], defaultTypeId: null })
    mocks.listObjects.mockResolvedValue([])
    mocks.listObjectsByIds.mockResolvedValue([])
    mocks.searchUsers.mockResolvedValue([])
    mocks.listTripFilters.mockResolvedValue([TEMPLATE])
    mocks.getTripFilterState.mockResolvedValue(STATE)
    mocks.saveTripFilterState.mockImplementation(async (body) => ({
      ...STATE,
      values: body.values,
      baseFilterId: body.baseFilterId,
      notify: body.notify,
    }))
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('первый запрос — чужие походы по шаблону «Следующие выходные»', async () => {
    await open()

    expect(mocks.listTrips).toHaveBeenCalledTimes(1)
    expect(lastQuery()).toMatchObject({ mine: false, limit: 20, offset: 0 })
    expect(lastQuery().when).toEqual(['weekend'])
    // Порядок «Анонсов» — по последнему редактированию свойств фильтра
    // (заказчик, 30.11.2026); «Мои походы» живут по ближайшим датам.
    expect(lastQuery().sort).toBe('edited')
  })

  it('показывает карточки, число и имя применённого фильтра', async () => {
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

  /**
   * Пять флажков «Готовности» (30.11.2026).
   *
   * Заказчик: «нужны флаги: „Мечта“, „Планируемые“, „Решённые“,
   * „Завершённые“, „Отменённые“». Завершённые и отменённые — итоги жизни
   * похода, а не `trips.status`, и адрес с ними должен пониматься так же,
   * как набор в редакторе.
   */
  it('в «Готовности» пять флажков, новые состояния понимает адрес', async () => {
    const { wrapper, pinia } = await open({ statuses: ['completed', 'cancelled'] })

    expect(lastQuery().statuses).toEqual(['completed', 'cancelled'])

    useTripFilterStore(pinia).openCurrent()
    await settle()

    const labels = wrapper
      .findAll('[data-test="filter-section-statuses"] label')
      .map((label) => label.text())

    expect(labels).toEqual([
      'Мечта',
      'Планируемые',
      'Решённые',
      'Завершённые',
      'Отменённые',
    ])

    const completed = wrapper.get('[data-test="filter-status-completed"]')
      .element as HTMLInputElement
    expect(completed.checked).toBe(true)
  })

  /**
   * «Открыть список походов» из правой колонки (30.11.2026) ведёт на эту же
   * страницу с другим `?filter=`. Vue при смене одного лишь query компонент
   * не пересоздаёт, поэтому адрес слушаем и после входа: иначе кнопка
   * меняла бы адрес, а лента оставалась прежней.
   */
  it('смена ?filter= на уже открытой странице применяет шаблон', async () => {
    const all: TripFilter = {
      ...TEMPLATE,
      id: 'f-2',
      name: 'Все походы',
      values: { ...TEMPLATE.values, dates: [] },
      notify: true,
    }
    mocks.listTripFilters.mockResolvedValue([TEMPLATE, all])

    const { router, pinia } = await open()
    const store = useTripFilterStore(pinia)

    expect(store.appliedBaseId).toBe(TEMPLATE.id)

    await router.push({ path: '/trips/announces', query: { filter: all.id } })
    await settle()
    await settle()

    expect(store.appliedBaseId).toBe(all.id)
    expect(store.appliedValues.dates).toEqual([])
    // Лента перечитана уже без дат: «все анонсы» этого шаблона.
    expect(lastQuery()).toMatchObject({ mine: false, offset: 0 })
    expect(lastQuery().when).toBeUndefined()
  })

  it('редактор заменяет ленту, а «Применить» возвращает плашки', async () => {
    const { wrapper, pinia, router } = await open()
    const store = useTripFilterStore(pinia)

    const before = mocks.listTrips.mock.calls.length

    store.openCurrent()
    await settle()

    expect(wrapper.find('[data-test="filter-editor"]').exists()).toBe(true)
    expect(wrapper.findAll('[data-test="trip-card"]')).toHaveLength(0)
    expect(wrapper.find('[data-test="filter-preview-total"]').exists()).toBe(true)

    store.draftValues.statuses = ['planning']
    await settle()
    vi.advanceTimersByTime(300)
    await settle()

    // Правка черновика ленту не перезапрашивает: только предпросмотр.
    const previewQueries = mocks.listTrips.mock.calls.slice(before).map((call) => call[0])
    expect(previewQueries.some((query) => query.statuses?.[0] === 'planning')).toBe(true)

    await wrapper.find('[data-test="filter-apply"]').trigger('click')
    await settle()

    expect(wrapper.find('[data-test="filter-editor"]').exists()).toBe(false)
    expect(wrapper.findAll('[data-test="trip-card"]')).toHaveLength(1)
    expect(lastQuery().statuses).toEqual(['planning'])
    expect(router.currentRoute.value.query.statuses).toEqual(['planning'])
  })

  /**
   * Кнопка в шапке действует по подписи (30.11.2026): «Применить и закрыть»
   * применяет черновик. Прежняя «Закрыть» выбрасывала правку — заказчик
   * сказал, что это «сбросить и закрыть», а не то, что написано.
   */
  it('«Применить и закрыть» применяет черновик и возвращает ленту', async () => {
    const { wrapper, pinia } = await open()
    const store = useTripFilterStore(pinia)

    const before = mocks.listTrips.mock.calls.length

    store.openCurrent()
    await settle()
    store.draftValues.statuses = ['planning']
    await settle()

    await wrapper.find('[data-test="filter-close"]').trigger('click')
    await settle()

    expect(wrapper.find('[data-test="filter-editor"]').exists()).toBe(false)
    expect(wrapper.findAll('[data-test="trip-card"]')).toHaveLength(1)
    expect(lastQuery().statuses).toEqual(['planning'])
    expect(store.appliedName).toBe('Следующие выходные')
    expect(mocks.listTrips.mock.calls.length).toBeGreaterThan(before)
  })

  /**
   * Заказчик 30.11.2026: «надпись „Шаблон: Следующие выходные“ лишняя,
   * название фильтра прямо над секцией». Поэтому имени шаблона в шапке
   * редактора нет, а кнопка называется действием.
   */
  it('в шапке редактора нет второго имени шаблона, кнопка «Применить и закрыть»', async () => {
    const { wrapper, pinia } = await open()
    const store = useTripFilterStore(pinia)

    store.openCurrent()
    await settle()

    const header = wrapper.get('[data-test="filter-editor"] header')
    expect(header.text()).not.toContain('Шаблон:')
    expect(header.text()).not.toContain('Следующие выходные')
    expect(
      wrapper.get('[data-test="filter-close"]').text(),
    ).toBe('Применить и закрыть')
  })

  it('пустая лента без фильтра зовёт создать поход, с фильтром — изменить', async () => {
    mocks.listTrips.mockResolvedValue(page([]))
    mocks.listTripFilters.mockResolvedValue([])
    mocks.getTripFilterState.mockResolvedValue({
      ...STATE,
      baseFilterId: null,
      values: { ...TEMPLATE.values, dates: [] },
    })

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

  it('свойства фильтра — раскрытые секции, без старых подсказок', async () => {
    const { wrapper, pinia } = await open()
    const store = useTripFilterStore(pinia)

    store.openCurrent()
    await settle()

    const dates = wrapper.get('[data-test="filter-section-dates"]')
    expect((dates.element as HTMLDetailsElement).open).toBe(true)
    expect(wrapper.find('[data-test="filter-section-ignored"]').exists()).toBe(true)

    const text = wrapper.get('[data-test="filter-editor"]').text()
    expect(text).not.toContain('Совпадёт с именем')
    expect(text).not.toContain('Походы с ними скрываются')
    expect(text).toContain('Игнорлист')
  })

  it('диапазон дат добавляется модалкой, а не двумя полями в секции', async () => {
    const { wrapper, pinia } = await open()
    const store = useTripFilterStore(pinia)

    store.openCurrent()
    await settle()

    expect(wrapper.find('[data-test="filter-range-from"]').exists()).toBe(false)

    await wrapper.get('[data-test="filter-range-add"]').trigger('click')
    await settle()
    expect(wrapper.find('[data-test="filter-range-modal"]').exists()).toBe(true)

    await wrapper.get('[data-test="filter-range-from"]').setValue('2027-07-01')
    await wrapper.get('[data-test="filter-range-to"]').setValue('2027-07-08')
    await wrapper.get('[data-test="filter-range-confirm"]').trigger('click')
    await settle()

    expect(wrapper.find('[data-test="filter-range-modal"]').exists()).toBe(false)
    expect(store.draftValues.dates).toContainEqual({
      kind: 'range',
      from: '2027-07-01',
      to: '2027-07-08',
    })
    expect(wrapper.text()).toContain('2027-07-01 — 2027-07-08')
  })

  it('«Сохранить как» создаёт шаблон из редактора', async () => {
    const created: TripFilter = { ...TEMPLATE, id: 'f-2', name: 'Мой шаблон' }
    mocks.createTripFilter.mockResolvedValue(created)

    const { wrapper, pinia } = await open()
    const store = useTripFilterStore(pinia)

    store.openCurrent()
    await settle()

    await wrapper.get('[data-test="filter-save-as"]').trigger('click')
    await settle()
    expect(wrapper.find('[data-test="filter-save-as-modal"]').exists()).toBe(true)

    await wrapper.get('[data-test="filter-save-as-name"]').setValue('Мой шаблон')
    await wrapper.get('[data-test="filter-save-as-confirm"]').trigger('click')
    await settle()

    expect(mocks.createTripFilter).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'Мой шаблон' }),
    )
    expect(store.appliedName).toBe('Мой шаблон')
    expect(wrapper.find('[data-test="filter-editor"]').exists()).toBe(false)
  })

  it('SSE ленты перечитывает походы, не ломая открытый редактор', async () => {
    const { pinia } = await open()
    const store = useTripFilterStore(pinia)
    const handler = mocks.subscribeAnnouncesEvents.mock.calls[0]?.[0] as
      | (() => void)
      | undefined

    expect(handler).toBeTypeOf('function')

    const before = mocks.listTrips.mock.calls.length
    const revision = store.liveRevision

    handler!()
    await vi.advanceTimersByTimeAsync(500)
    await settle()

    expect(store.liveRevision).toBe(revision + 1)
    expect(mocks.listTrips.mock.calls.length).toBeGreaterThan(before)
  })
})

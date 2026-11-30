import { createPinia, setActivePinia } from 'pinia'
import { flushPromises } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useFilterWatchStore } from '@/stores/filterWatch'
import { useTripFilterStore } from '@/stores/tripFilter'
import type {
  Trip,
  TripFilter,
  TripFilterState,
  TripFilterValues,
} from '@/types/trips'

/**
 * Тесты секций «походы по шаблону» (30.11.2026).
 *
 * Проверяем ровно то, что заказчик назвал в задании: секция есть только
 * у шаблона с флагом; в ней имя шаблона, общее число найденных походов
 * и первые пять строк; флаг из открытого редактора виден сразу; обновление
 * приходит по SSE ленты «Анонсы».
 */
const mocks = vi.hoisted(() => ({
  listTrips: vi.fn(),
  listTripFilters: vi.fn(),
  getTripFilterState: vi.fn(),
  subscribeAnnouncesEvents: vi.fn(),
}))

vi.mock('@/api/trips', () => ({ listTrips: mocks.listTrips }))
vi.mock('@/api/tripFilters', () => ({
  listTripFilters: mocks.listTripFilters,
  getTripFilterState: mocks.getTripFilterState,
  saveTripFilterState: vi.fn(),
  createTripFilter: vi.fn(),
  updateTripFilter: vi.fn(),
  removeTripFilter: vi.fn(),
}))
vi.mock('@/api/events', () => ({
  subscribeAnnouncesEvents: mocks.subscribeAnnouncesEvents,
}))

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

const ALL: TripFilterValues = {
  ...WEEKEND,
  dates: [],
}

function template(overrides: Partial<TripFilter> = {}): TripFilter {
  return {
    id: 'f-1',
    name: 'Следующие выходные',
    values: WEEKEND,
    notify: false,
    interestingUsers: [],
    excludedUsers: [],
    createdAt: '2026-11-28T10:00:00.000Z',
    updatedAt: '2026-11-28T10:00:00.000Z',
    ...overrides,
  }
}

function state(overrides: Partial<TripFilterState> = {}): TripFilterState {
  return {
    values: WEEKEND,
    baseFilterId: 'f-1',
    notify: false,
    interestingUsers: [],
    excludedUsers: [],
    updatedAt: '2026-11-28T10:00:00.000Z',
    ...overrides,
  }
}

function trip(id: string): Trip {
  return {
    id,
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
}

/** Ответ ленты: `shown` строк и `total` найденных. */
function answer(shown: number, total = shown) {
  return {
    trips: Array.from({ length: shown }, (_, index) => trip(String(index + 1))),
    total,
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  setActivePinia(createPinia())
  window.localStorage.clear()

  mocks.subscribeAnnouncesEvents.mockReturnValue(() => undefined)
  mocks.listTripFilters.mockResolvedValue([])
  mocks.getTripFilterState.mockResolvedValue(state({ values: ALL, baseFilterId: null }))
  mocks.listTrips.mockResolvedValue(answer(0, 0))
})

afterEach(() => {
  vi.useRealTimers()
})

describe('filterWatch — секции «походы по шаблону»', () => {
  it('показывает только шаблоны с флагом и считает найденное', async () => {
    mocks.listTripFilters.mockResolvedValue([
      template({ id: 'f-1', notify: true }),
      template({ id: 'f-2', name: 'Без ночёвки', notify: false }),
    ])
    mocks.getTripFilterState.mockResolvedValue(
      state({ baseFilterId: 'f-1', notify: false }),
    )
    mocks.listTrips.mockResolvedValue(answer(2, 7))

    const store = useFilterWatchStore()
    const release = store.hold()
    await flushPromises()

    expect(store.sections).toHaveLength(1)
    expect(store.sections[0]).toMatchObject({
      key: 'watch-f-1',
      filterId: 'f-1',
      name: 'Следующие выходные',
      total: 7,
      draft: false,
    })
    // Первые пять строк, но всего семь: «…» и кнопка посчитают по `total`.
    expect(store.sections[0]!.trips).toHaveLength(2)

    // Тот же запрос, что у ленты и предпросмотра: чужие походы, пять
    // строк, свежие правки свойств — сверху (30.11.2026).
    expect(mocks.listTrips).toHaveBeenCalledWith(
      expect.objectContaining({
        mine: false,
        limit: 5,
        offset: 0,
        sort: 'edited',
        when: ['weekend'],
      }),
    )

    // Адрес «Открыть список походов» — шаблон и его значения.
    expect(store.sections[0]!.query).toEqual({
      when: ['weekend'],
      filter: 'f-1',
    })

    release()
  })

  it('шаблон без флага секции не даёт', async () => {
    mocks.listTripFilters.mockResolvedValue([template({ id: 'f-1', notify: false })])

    const store = useFilterWatchStore()
    const release = store.hold()
    await flushPromises()

    expect(store.sections).toEqual([])
    expect(mocks.listTrips).not.toHaveBeenCalled()

    release()
  })

  it('фильтр без шаблона с флагом показывается как «Новый фильтр»', async () => {
    mocks.getTripFilterState.mockResolvedValue(
      state({ values: WEEKEND, baseFilterId: null, notify: true }),
    )
    mocks.listTrips.mockResolvedValue(answer(1, 3))

    const store = useFilterWatchStore()
    const release = store.hold()
    await flushPromises()

    expect(store.sections).toHaveLength(1)
    expect(store.sections[0]).toMatchObject({
      key: 'watch-draft',
      filterId: null,
      name: 'Новый фильтр',
      total: 3,
    })
    expect(store.sections[0]!.query).toEqual({ when: ['weekend'] })

    release()
  })

  /**
   * Заказчик: «даже в режиме редактирования для текущего шаблона» —
   * поставил галочку, и секция появилась, хотя шаблон ещё не сохранён.
   */
  it('флаг из открытого редактора виден сразу и заменяет свой шаблон', async () => {
    mocks.listTripFilters.mockResolvedValue([
      template({ id: 'f-1', notify: true }),
      template({ id: 'f-2', name: 'Без ночёвки', notify: true }),
    ])
    mocks.getTripFilterState.mockResolvedValue(
      state({ baseFilterId: 'f-1', notify: true }),
    )
    mocks.listTrips.mockResolvedValue(answer(1, 4))

    const store = useFilterWatchStore()
    const tripFilter = useTripFilterStore()
    const release = store.hold()
    await flushPromises()

    expect(store.sections.map((section) => section.key)).toEqual([
      'watch-f-1',
      'watch-f-2',
    ])

    // Открываем редактор и снимаем флаг: секция своего шаблона уходит,
    // чужой шаблон остаётся. Сохранённый флаг ещё старый, но экран
    // должен показывать то, что человек видит в редакторе.
    tripFilter.openCurrent()
    tripFilter.draftNotify = false
    await store.load()

    expect(store.sections.map((section) => section.key)).toEqual(['watch-f-2'])

    // Вернули галочку — секция вернулась черновиком.
    tripFilter.draftNotify = true
    await store.load()

    expect(store.sections.map((section) => section.key)).toEqual([
      'watch-f-1',
      'watch-f-2',
    ])
    expect(store.sections[0]).toMatchObject({ draft: true, name: 'Следующие выходные' })

    release()
  })

  /** Ошибка одного шаблона не уносит соседние секции. */
  it('считает остальные шаблоны, если один запрос упал', async () => {
    mocks.listTripFilters.mockResolvedValue([
      template({ id: 'f-1', notify: true }),
      template({ id: 'f-2', name: 'Зимние', notify: true, values: ALL }),
    ])
    mocks.listTrips.mockImplementation((query: { when?: unknown }) =>
      query.when
        ? Promise.reject(new Error('сеть'))
        : Promise.resolve(answer(1, 2)),
    )

    const store = useFilterWatchStore()
    const release = store.hold()
    await flushPromises()

    expect(store.sections.map((section) => section.name)).toEqual(['Зимние'])

    release()
  })

  /** «Уведомления обновляются… по SSE, который уже используется на „Анонсах“». */
  it('пересчитывает секции по сигналу ленты «Анонсы»', async () => {
    let announce: (() => void) | null = null
    mocks.subscribeAnnouncesEvents.mockImplementation((listener: () => void) => {
      announce = listener
      return () => undefined
    })
    mocks.listTripFilters.mockResolvedValue([template({ id: 'f-1', notify: true })])
    mocks.getTripFilterState.mockResolvedValue(
      state({ baseFilterId: 'f-1', notify: true }),
    )

    vi.useFakeTimers()

    const store = useFilterWatchStore()
    const release = store.hold()
    await vi.advanceTimersByTimeAsync(1)

    const before = mocks.listTrips.mock.calls.length
    expect(before).toBeGreaterThan(0)

    mocks.listTrips.mockResolvedValue(answer(1, 9))
    announce!()
    await vi.advanceTimersByTimeAsync(1100)

    expect(mocks.listTrips.mock.calls.length).toBeGreaterThan(before)
    expect(store.sections[0]?.total).toBe(9)

    release()
  })
})

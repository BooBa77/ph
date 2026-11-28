import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { TripFilter } from '@/types/trips'
import { useTripFilterStore } from '@/stores/tripFilter'

/**
 * Стор шаблонов фильтра (28.11.2026).
 *
 * Проверяем правила, которые видны человеку: «изменён» появляется от любой
 * правки значения или имени, «Сохранить» перезаписывает применённый шаблон,
 * «Сохранить как новый» создаёт отдельный, а удаление не стирает
 * подобранные значения с экрана.
 */
const mocks = vi.hoisted(() => ({
  listTripFilters: vi.fn(),
  createTripFilter: vi.fn(),
  updateTripFilter: vi.fn(),
  removeTripFilter: vi.fn(),
}))

vi.mock('@/api/tripFilters', () => ({
  listTripFilters: mocks.listTripFilters,
  createTripFilter: mocks.createTripFilter,
  updateTripFilter: mocks.updateTripFilter,
  removeTripFilter: mocks.removeTripFilter,
}))

function filter(overrides: Partial<TripFilter> = {}): TripFilter {
  return {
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
    ...overrides,
  }
}

describe('stores/tripFilter', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    localStorage.clear()
    mocks.listTripFilters.mockReset()
    mocks.createTripFilter.mockReset()
    mocks.updateTripFilter.mockReset()
    mocks.removeTripFilter.mockReset()
  })

  it('применение шаблона не считается изменением', async () => {
    mocks.listTripFilters.mockResolvedValue([filter()])
    const store = useTripFilterStore()

    await store.load()
    store.applyById('f-1')

    expect(store.name).toBe('Следующие выходные')
    expect(store.values.dates).toEqual([{ kind: 'weekend' }])
    expect(store.dirty).toBe(false)
    expect(store.lastId()).toBe('f-1')
  })

  it('любая правка значения или имени делает шаблон изменённым', async () => {
    mocks.listTripFilters.mockResolvedValue([filter()])
    const store = useTripFilterStore()

    await store.load()
    store.applyById('f-1')

    store.values.statuses = ['decided']
    expect(store.dirty).toBe(true)

    store.values.statuses = []
    expect(store.dirty).toBe(false)

    store.name = 'Другое имя'
    expect(store.dirty).toBe(true)
  })

  it('«Сохранить» перезаписывает применённый шаблон', async () => {
    mocks.listTripFilters.mockResolvedValue([filter()])
    const saved = filter({ name: 'Правленый', values: { ...filter().values, statuses: ['decided'] } })
    mocks.updateTripFilter.mockResolvedValue(saved)

    const store = useTripFilterStore()
    await store.load()
    store.applyById('f-1')

    store.values.statuses = ['decided']
    store.name = 'Правленый'

    expect(await store.save()).toBe(true)
    expect(mocks.updateTripFilter).toHaveBeenCalledWith(
      'f-1',
      expect.objectContaining({ name: 'Правленый' }),
    )
    expect(store.dirty).toBe(false)
    expect(store.filters[0]?.name).toBe('Правленый')
  })

  it('«Сохранить как новый» создаёт отдельный шаблон и применяет его', async () => {
    mocks.listTripFilters.mockResolvedValue([filter()])
    const created = filter({ id: 'f-2', name: 'Летние выходные' })
    mocks.createTripFilter.mockResolvedValue(created)

    const store = useTripFilterStore()
    await store.load()
    store.applyById('f-1')

    expect(await store.saveAs('Летние выходные')).toBe(true)
    expect(mocks.createTripFilter).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'Летние выходные' }),
    )
    expect(store.appliedId).toBe('f-2')
    expect(store.filters.map((item) => item.name)).toEqual([
      'Следующие выходные',
      'Летние выходные',
    ])
    expect(store.dirty).toBe(false)
  })

  it('удаление шаблона не стирает значения с экрана', async () => {
    mocks.listTripFilters.mockResolvedValue([filter()])
    mocks.removeTripFilter.mockResolvedValue(undefined)

    const store = useTripFilterStore()
    await store.load()
    store.applyById('f-1')

    store.values.statuses = ['planning']
    expect(await store.remove()).toBe(true)

    expect(store.appliedId).toBeNull()
    expect(store.name).toBe('')
    expect(store.values.statuses).toEqual(['planning'])
    expect(store.filters).toEqual([])
    expect(store.dirty).toBe(false)
    expect(store.lastId()).toBeNull()
  })

  it('сброс значений очищает фильтр и применённый шаблон', async () => {
    mocks.listTripFilters.mockResolvedValue([filter()])
    const store = useTripFilterStore()

    await store.load()
    store.applyById('f-1')
    store.reset()

    expect(store.appliedId).toBeNull()
    expect(store.values.dates).toEqual([])
    expect(store.hasValues).toBe(false)
    expect(store.dirty).toBe(false)
  })

  it('ошибка сервера показывается, а не теряется', async () => {
    mocks.listTripFilters.mockResolvedValue([filter()])
    mocks.createTripFilter.mockRejectedValue(new Error('Шаблон с таким именем уже есть'))

    const store = useTripFilterStore()
    await store.load()

    expect(await store.saveAs('Следующие выходные')).toBe(false)
    expect(store.error).toContain('уже есть')
  })
})

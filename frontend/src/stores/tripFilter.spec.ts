import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { NEW_FILTER_NAME, useTripFilterStore } from '@/stores/tripFilter'
import type { TripFilter } from '@/types/trips'

/**
 * Стор фильтра (29.11.2026).
 *
 * Проверяем главное, что просил заказчик: правка в редакторе не меняет
 * применённую подборку до «Применить»; изменённый шаблон называется
 * «Новый фильтр»; сохранение с именем существующего обновляет его,
 * с другим именем — создаёт новый; удаление сохраняет значения.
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

  it('шаблон применяется целиком и называется своим именем', async () => {
    mocks.listTripFilters.mockResolvedValue([filter()])
    const store = useTripFilterStore()

    await store.load()
    store.applyById('f-1')

    expect(store.appliedName).toBe('Следующие выходные')
    expect(store.appliedValues.dates).toEqual([{ kind: 'weekend' }])
    expect(store.editorOpen).toBe(false)
    expect(store.lastId()).toBe('f-1')
  })

  it('пустой применённый фильтр без шаблона — «Все походы»', () => {
    const store = useTripFilterStore()

    expect(store.appliedName).toBe('Все походы')
  })

  it('правка черновика не меняет применённое, пока не нажали «Применить»', async () => {
    mocks.listTripFilters.mockResolvedValue([filter()])
    const store = useTripFilterStore()

    await store.load()
    store.applyById('f-1')
    store.openCurrent()

    store.draftValues.statuses = ['decided']

    // Плашки на экране остаются прежними, подпись — тоже.
    expect(store.appliedValues.statuses).toEqual([])
    expect(store.appliedName).toBe('Следующие выходные')

    store.applyDraft()

    expect(store.editorOpen).toBe(false)
    expect(store.appliedValues.statuses).toEqual(['decided'])
    // Изменённый шаблон — уже не он, а новый фильтр.
    expect(store.appliedName).toBe(NEW_FILTER_NAME)
  })

  it('«Закрыть» возвращает прежнюю подборку, черновик не применяется', async () => {
    mocks.listTripFilters.mockResolvedValue([filter()])
    const store = useTripFilterStore()

    await store.load()
    store.applyById('f-1')
    store.openCurrent()
    store.draftValues.statuses = ['decided']
    store.closeEditor()

    expect(store.editorOpen).toBe(false)
    expect(store.appliedValues.statuses).toEqual([])
    expect(store.appliedName).toBe('Следующие выходные')
  })

  it('сохранение с именем шаблона перезаписывает его', async () => {
    mocks.listTripFilters.mockResolvedValue([filter()])
    const saved = filter({
      values: { ...filter().values, statuses: ['decided'] },
    })
    mocks.updateTripFilter.mockResolvedValue(saved)

    const store = useTripFilterStore()
    await store.load()
    store.applyById('f-1')
    store.openCurrent()
    store.draftValues.statuses = ['decided']

    expect(await store.save()).toBe(true)
    expect(mocks.updateTripFilter).toHaveBeenCalledWith(
      'f-1',
      expect.objectContaining({ name: 'Следующие выходные' }),
    )
    expect(store.appliedName).toBe('Следующие выходные')
    expect(store.filters[0]?.values.statuses).toEqual(['decided'])
  })

  it('сохранение под другим именем создаёт новый фильтр', async () => {
    mocks.listTripFilters.mockResolvedValue([filter()])
    const created = filter({ id: 'f-2', name: 'Летние выходные' })
    mocks.createTripFilter.mockResolvedValue(created)

    const store = useTripFilterStore()
    await store.load()
    store.applyById('f-1')
    store.openCurrent()
    store.draftName = 'Летние выходные'

    expect(await store.save()).toBe(true)
    expect(mocks.createTripFilter).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'Летние выходные' }),
    )
    expect(store.appliedName).toBe('Летние выходные')
    expect(store.filters.map((item) => item.name)).toEqual([
      'Следующие выходные',
      'Летние выходные',
    ])
  })

  it('сохранить безымянный фильтр нельзя — просим имя', async () => {
    const store = useTripFilterStore()
    store.openNew()

    expect(await store.save()).toBe(false)
    expect(store.error).toContain('Назови')
    expect(mocks.createTripFilter).not.toHaveBeenCalled()
  })

  it('удаление шаблона не стирает значения, подпись — «Новый фильтр»', async () => {
    mocks.listTripFilters.mockResolvedValue([filter()])
    mocks.removeTripFilter.mockResolvedValue(undefined)

    const store = useTripFilterStore()
    await store.load()
    store.applyById('f-1')
    store.openCurrent()
    store.draftValues.statuses = ['planning']

    expect(await store.remove()).toBe(true)
    expect(store.filters).toEqual([])
    expect(store.appliedBaseId).toBeNull()
    // Значения применённого фильтра не стёрлись, но шаблона больше нет:
    // на кнопке — «Новый фильтр», а не имя удалённого.
    expect(store.appliedValues.dates).toEqual([{ kind: 'weekend' }])
    expect(store.appliedName).toBe(NEW_FILTER_NAME)
    expect(store.draftBaseId).toBeNull()
    expect(store.draftName).toBe(NEW_FILTER_NAME)
  })

  it('сброс черновика очищает значения, применённое остаётся', async () => {
    mocks.listTripFilters.mockResolvedValue([filter()])
    const store = useTripFilterStore()

    await store.load()
    store.applyById('f-1')
    store.openCurrent()
    store.draftValues.statuses = ['decided']
    store.resetDraft()

    expect(store.draftValues.statuses).toEqual([])
    expect(store.draftValues.dates).toEqual([])
    expect(store.draftName).toBe(NEW_FILTER_NAME)
    expect(store.appliedName).toBe('Следующие выходные')
  })

  it('ошибка сервера показывается, а не теряется', async () => {
    mocks.listTripFilters.mockResolvedValue([filter()])
    mocks.createTripFilter.mockRejectedValue(new Error('Фильтр с таким именем уже есть'))

    const store = useTripFilterStore()
    await store.load()
    store.openNew()
    store.draftName = 'Следующие выходные'

    expect(await store.save()).toBe(false)
    expect(store.error).toContain('уже есть')
  })
})

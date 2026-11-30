import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { NEW_FILTER_NAME, useTripFilterStore } from '@/stores/tripFilter'
import type { TripFilter, TripFilterState } from '@/types/trips'

/**
 * Стор фильтра (30.11.2026).
 *
 * Проверяем то, что просил заказчик: текущий фильтр хранится в БД и
 * переживает другое устройство; правка в редакторе не меняет применённое
 * до «Применить»; «Сбросить к шаблону» возвращает значения исходного
 * шаблона; переключение на другой шаблон знает, есть ли что сохранять.
 */
const mocks = vi.hoisted(() => ({
  listTripFilters: vi.fn(),
  getTripFilterState: vi.fn(),
  saveTripFilterState: vi.fn(),
  createTripFilter: vi.fn(),
  updateTripFilter: vi.fn(),
  removeTripFilter: vi.fn(),
}))

vi.mock('@/api/tripFilters', () => ({
  listTripFilters: mocks.listTripFilters,
  getTripFilterState: mocks.getTripFilterState,
  saveTripFilterState: mocks.saveTripFilterState,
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

/** Текущий фильтр на сервере: по умолчанию — применённый шаблон. */
function state(overrides: Partial<TripFilterState> = {}): TripFilterState {
  return {
    values: filter().values,
    baseFilterId: 'f-1',
    notify: false,
    interestingUsers: [],
    excludedUsers: [],
    updatedAt: '2026-11-30T10:00:00.000Z',
    ...overrides,
  }
}

/** Дать `void persistState()` доехать до мока. */
async function settle(): Promise<void> {
  for (let index = 0; index < 4; index += 1) await Promise.resolve()
}

describe('stores/tripFilter', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    mocks.listTripFilters.mockReset()
    mocks.getTripFilterState.mockReset()
    mocks.saveTripFilterState.mockReset()
    mocks.createTripFilter.mockReset()
    mocks.updateTripFilter.mockReset()
    mocks.removeTripFilter.mockReset()

    mocks.listTripFilters.mockResolvedValue([filter()])
    mocks.getTripFilterState.mockResolvedValue(state())
    mocks.saveTripFilterState.mockImplementation(async (body) =>
      state({ values: body.values, baseFilterId: body.baseFilterId, notify: body.notify }),
    )
  })

  it('текущий фильтр приходит из БД и называется именем шаблона', async () => {
    const store = useTripFilterStore()

    await store.load()

    expect(store.appliedName).toBe('Следующие выходные')
    expect(store.appliedValues.dates).toEqual([{ kind: 'weekend' }])
    expect(store.appliedBaseId).toBe('f-1')
    expect(store.switchDirty).toBe(false)
  })

  it('пустой текущий фильтр без шаблона — «Все походы»', async () => {
    mocks.listTripFilters.mockResolvedValue([])
    mocks.getTripFilterState.mockResolvedValue(
      state({ baseFilterId: null, values: { ...filter().values, dates: [] } }),
    )

    const store = useTripFilterStore()
    await store.load()

    expect(store.appliedName).toBe('Все походы')
  })

  it('правка черновика не меняет применённое, пока не нажали «Применить»', async () => {
    const store = useTripFilterStore()
    await store.load()
    store.openCurrent()

    store.draftValues.statuses = ['decided']

    expect(store.appliedValues.statuses).toEqual([])
    expect(store.appliedName).toBe('Следующие выходные')

    store.applyDraft()
    await settle()

    expect(store.editorOpen).toBe(false)
    expect(store.appliedValues.statuses).toEqual(['decided'])
    // По замечанию 30.11.2026 изменённый шаблон — всё ещё «Следующие
    // выходные»: это текущий фильтр со ссылкой на исходник, а не новый
    // безымянный фильтр. «Новый фильтр» остаётся только без шаблона.
    expect(store.appliedName).toBe('Следующие выходные')
    expect(store.appliedMatchesBase).toBe(false)
  })

  it('«Применить» записывает текущий фильтр в БД', async () => {
    const store = useTripFilterStore()
    await store.load()
    store.openCurrent()
    store.draftValues.statuses = ['decided']

    store.applyDraft()
    await settle()

    expect(mocks.saveTripFilterState).toHaveBeenCalledWith(
      expect.objectContaining({
        baseFilterId: 'f-1',
        values: expect.objectContaining({ statuses: ['decided'] }),
      }),
    )
  })

  it('«Закрыть» возвращает прежнюю подборку, черновик не применяется', async () => {
    const store = useTripFilterStore()
    await store.load()
    store.openCurrent()
    store.draftValues.statuses = ['decided']
    store.closeEditor()

    expect(store.editorOpen).toBe(false)
    expect(store.appliedValues.statuses).toEqual([])
    expect(store.appliedName).toBe('Следующие выходные')
    expect(mocks.saveTripFilterState).not.toHaveBeenCalled()
  })

  it('«Сбросить» возвращает значения исходника', async () => {
    const store = useTripFilterStore()
    await store.load()
    store.openCurrent()
    store.draftValues.statuses = ['decided']
    store.draftValues.dates = []

    store.resetDraft()

    expect(store.draftValues.statuses).toEqual([])
    expect(store.draftValues.dates).toEqual([{ kind: 'weekend' }])
    expect(store.draftDirty).toBe(false)
  })

  it('«Сбросить» без шаблона-исходника очищает черновик', async () => {
    const store = useTripFilterStore()
    store.openNew()
    store.draftValues.statuses = ['decided']

    store.resetDraft()

    expect(store.draftValues.statuses).toEqual([])
  })

  it('«Сохранить» пишет значения в шаблон, не создавая новый', async () => {
    const saved = filter({ values: { ...filter().values, statuses: ['decided'] } })
    mocks.updateTripFilter.mockResolvedValue(saved)

    const store = useTripFilterStore()
    await store.load()
    store.openCurrent()
    store.draftValues.statuses = ['decided']

    expect(await store.save()).toBe(true)
    expect(mocks.updateTripFilter).toHaveBeenCalledWith('f-1', {
      values: expect.objectContaining({ statuses: ['decided'] }),
      notify: false,
    })
    expect(mocks.updateTripFilter.mock.calls[0]![1]).not.toHaveProperty('name')
    expect(mocks.createTripFilter).not.toHaveBeenCalled()
    expect(store.appliedName).toBe('Следующие выходные')
    expect(store.filters[0]?.values.statuses).toEqual(['decided'])
  })

  it('«Сохранить как» создаёт новый шаблон с явным именем', async () => {
    const created = filter({ id: 'f-2', name: 'Летние выходные' })
    mocks.createTripFilter.mockResolvedValue(created)

    const store = useTripFilterStore()
    await store.load()
    store.openCurrent()
    store.draftValues.statuses = ['decided']

    expect(await store.saveAs('  Летние выходные  ')).toBe(true)
    expect(mocks.createTripFilter).toHaveBeenCalledWith({
      name: 'Летние выходные',
      values: expect.objectContaining({ statuses: ['decided'] }),
      notify: false,
    })
    expect(store.appliedName).toBe('Летние выходные')
    expect(store.filters.map((item) => item.name)).toEqual([
      'Следующие выходные',
      'Летние выходные',
    ])
  })

  it('без шаблона «Сохранить» просит имя, а «Сохранить как» пустое имя не берёт', async () => {
    const store = useTripFilterStore()
    store.openNew()

    expect(await store.save()).toBe(false)
    expect(store.error).toContain('шаблон')

    expect(await store.saveAs('   ')).toBe(false)
    expect(store.error).toContain('Назови')
    expect(mocks.createTripFilter).not.toHaveBeenCalled()
  })

  it('удаление шаблона не стирает значения, подпись — «Новый фильтр»', async () => {
    mocks.removeTripFilter.mockResolvedValue(undefined)

    const store = useTripFilterStore()
    await store.load()
    store.openCurrent()
    store.draftValues.statuses = ['planning']

    expect(await store.remove()).toBe(true)
    expect(store.filters).toEqual([])
    expect(store.appliedBaseId).toBeNull()
    expect(store.appliedValues.dates).toEqual([{ kind: 'weekend' }])
    expect(store.appliedName).toBe(NEW_FILTER_NAME)
    expect(store.draftBaseId).toBeNull()
  })

  it('переключение знает, что правка не сохранена', async () => {
    const store = useTripFilterStore()
    await store.load()

    expect(store.switchDirty).toBe(false)

    store.openCurrent()
    store.draftValues.statuses = ['decided']
    // Открытый редактор — «потеряется» черновик.
    expect(store.switchDirty).toBe(true)

    store.applyDraft()
    await settle()
    // Теперь правка применена и лежит в текущем фильтре, но в шаблоне её нет.
    expect(store.switchDirty).toBe(true)
    expect(store.switchBaseName).toBe('Следующие выходные')
  })

  it('«Сохранить и переключиться» пишет правку в шаблон, а не создаёт новый', async () => {
    const updated = filter({
      values: { ...filter().values, statuses: ['decided'] },
    })
    mocks.updateTripFilter.mockResolvedValue(updated)

    const store = useTripFilterStore()
    await store.load()
    store.openCurrent()
    store.draftValues.statuses = ['decided']
    store.applyDraft()
    await settle()

    expect(await store.saveToBase()).toBe(true)
    expect(mocks.updateTripFilter).toHaveBeenCalledWith(
      'f-1',
      expect.objectContaining({ notify: false }),
    )
    expect(mocks.updateTripFilter.mock.calls[0]![1]).not.toHaveProperty('name')
    expect(store.appliedValues.statuses).toEqual(['decided'])
    expect(store.switchDirty).toBe(false)
  })

  it('ошибка сервера показывается, а не теряется', async () => {
    mocks.createTripFilter.mockRejectedValue(new Error('Фильтр с таким именем уже есть'))

    const store = useTripFilterStore()
    await store.load()
    store.openNew()

    expect(await store.saveAs('Следующие выходные')).toBe(false)
    expect(store.error).toContain('уже есть')
  })
})

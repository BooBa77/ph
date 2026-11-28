import { computed, ref } from 'vue'
import { defineStore } from 'pinia'

import {
  createTripFilter,
  listTripFilters,
  removeTripFilter,
  updateTripFilter,
} from '@/api/tripFilters'
import type { TripFilter, TripFilterPerson, TripFilterValues } from '@/types/trips'
import {
  cloneFilterValues,
  emptyFilterValues,
  filterValuesKey,
} from '@/utils/tripFilter'

/**
 * Шаблоны фильтра ленты походов (28.11.2026).
 *
 * Состояние живёт в сторе, а не в странице, потому что кнопка «Фильтр»
 * стоит в навигации раздела (`TripsView`), а лента — в `TripAnnounces`.
 * Панель и лента обязаны смотреть на **одни и те же** значения, иначе
 * «применённый фильтр» на кнопке и результаты внизу разойдутся.
 *
 * **Адрес — по-прежнему источник правды для возврата.** Страница
 * раскладывает query в `values` при входе и пишет обратно при каждом
 * изменении; стор только хранит то, что видно на экране.
 *
 * «Изменён» считается отпечатком значений (`filterValuesKey`), а не
 * ссылкой на объект: панель правит вложенные массивы, и сравнение
 * по ссылке врало бы на каждом чипсе.
 */
const LAST_FILTER_KEY = 'ph.trips.filter.last'

export const useTripFilterStore = defineStore('tripFilter', () => {
  /** Мои шаблоны. */
  const filters = ref<TripFilter[]>([])
  const loading = ref(false)
  const loaded = ref(false)

  /** Открыта ли панель. Кнопка — в навигации раздела. */
  const panelOpen = ref(false)

  /** Применённый шаблон: id, имя и флаг уведомлений. */
  const appliedId = ref<string | null>(null)
  const name = ref('')
  const notify = ref(false)

  /** Текущие значения на экране. */
  const values = ref<TripFilterValues>(emptyFilterValues())

  /**
   * Отпечаток и имя на момент применения или сохранения. По ним видно,
   * что человек поправил фильтр, но ещё не сохранил шаблон.
   */
  const savedKey = ref(filterValuesKey(values.value))
  const savedName = ref('')

  /** Имена людей: в шаблоне лежат id, показывать надо имя. */
  const people = ref<Record<string, TripFilterPerson>>({})

  /** Ошибка сохранения: показывается в панели, а не тостом. */
  const error = ref<string | null>(null)
  const saving = ref(false)

  const dirty = computed(
    () =>
      filterValuesKey(values.value) !== savedKey.value ||
      name.value !== savedName.value,
  )

  const appliedFilter = computed(
    () => filters.value.find((filter) => filter.id === appliedId.value) ?? null,
  )

  const hasValues = computed(
    () => filterValuesKey(values.value) !== filterValuesKey(emptyFilterValues()),
  )

  /** Отпечаток текущих значений — для сравнения при сохранении. */
  const currentKey = computed(() => filterValuesKey(values.value))

  /** Запомнить людей из ответа сервера, чтобы чипсы знали имена. */
  function rememberPeople(list: TripFilterPerson[]): void {
    if (list.length === 0) return

    people.value = {
      ...people.value,
      ...Object.fromEntries(list.map((person) => [person.id, person])),
    }
  }

  /** Загрузить шаблоны; повторно — только если ещё не загружали. */
  async function load(force = false): Promise<void> {
    if (loaded.value && !force) return

    loading.value = true
    try {
      filters.value = await listTripFilters()
      loaded.value = true
    } catch (problem) {
      error.value =
        problem instanceof Error ? problem.message : 'Не удалось загрузить шаблоны'
    } finally {
      loading.value = false
    }
  }

  /** Показать значения как «применённые»: без пометки «изменён». */
  function adopt(
    nextValues: TripFilterValues,
    filterId: string | null,
    filterName: string,
    filterNotify = false,
  ): void {
    values.value = cloneFilterValues(nextValues)
    appliedId.value = filterId
    name.value = filterName
    notify.value = filterNotify
    savedKey.value = filterValuesKey(values.value)
    savedName.value = filterName
    error.value = null
  }

  /** Применить сохранённый шаблон. */
  function apply(filter: TripFilter): void {
    adopt(filter.values, filter.id, filter.name, filter.notify)
    rememberPeople([...filter.interestingUsers, ...filter.excludedUsers])
    saveLastId(filter.id)
  }

  /** Применить шаблон по id, если он есть в списке. */
  function applyById(id: string | null): boolean {
    const filter = filters.value.find((item) => item.id === id)
    if (!filter) return false

    apply(filter)
    return true
  }

  /** Снять фильтр: все свойства «любые». */
  function reset(): void {
    adopt(emptyFilterValues(), null, '')
    forgetLastId()
  }

  /** Последний применённый шаблон — из памяти устройства. */
  function lastId(): string | null {
    try {
      return localStorage.getItem(LAST_FILTER_KEY)
    } catch {
      return null
    }
  }

  function saveLastId(id: string): void {
    try {
      localStorage.setItem(LAST_FILTER_KEY, id)
    } catch {
      // Приватный режим может запретить запись: тогда просто не помним.
    }
  }

  function forgetLastId(): void {
    try {
      localStorage.removeItem(LAST_FILTER_KEY)
    } catch {
      // См. `saveLastId`.
    }
  }

  function upsert(saved: TripFilter): void {
    const index = filters.value.findIndex((filter) => filter.id === saved.id)

    if (index === -1) {
      filters.value = [...filters.value, saved]
    } else {
      filters.value = filters.value.map((filter) =>
        filter.id === saved.id ? saved : filter,
      )
    }
  }

  /**
   * Сохранить текущие значения: существующий шаблон перезаписывается,
   * новый (без `appliedId`) создаётся с текущим именем.
   */
  async function save(): Promise<boolean> {
    const trimmed = name.value.trim()

    if (trimmed.length === 0) {
      error.value = 'Назови шаблон'
      return false
    }

    saving.value = true
    error.value = null

    try {
      const saved = appliedId.value
        ? await updateTripFilter(appliedId.value, {
            name: trimmed,
            values: values.value,
            notify: notify.value,
          })
        : await createTripFilter({
            name: trimmed,
            values: values.value,
            notify: notify.value,
          })

      upsert(saved)
      adopt(saved.values, saved.id, saved.name, saved.notify)
      rememberPeople([...saved.interestingUsers, ...saved.excludedUsers])
      saveLastId(saved.id)
      return true
    } catch (problem) {
      error.value =
        problem instanceof Error ? problem.message : 'Не удалось сохранить шаблон'
      return false
    } finally {
      saving.value = false
    }
  }

  /** Сохранить как новый шаблон — кнопка «Сохранить как новый». */
  async function saveAs(newName: string): Promise<boolean> {
    name.value = newName
    appliedId.value = null
    return save()
  }

  /** Удалить применённый шаблон; значения на экране остаются. */
  async function remove(): Promise<boolean> {
    if (!appliedId.value) return false

    saving.value = true
    error.value = null

    try {
      await removeTripFilter(appliedId.value)
      filters.value = filters.value.filter(
        (filter) => filter.id !== appliedId.value,
      )
      const keptValues = cloneFilterValues(values.value)

      // Имени больше нет, а подобранные значения человек не теряет:
      // они остаются в адресе и в ленте.
      adopt(keptValues, null, '')
      forgetLastId()
      return true
    } catch (problem) {
      error.value =
        problem instanceof Error ? problem.message : 'Не удалось удалить шаблон'
      return false
    } finally {
      saving.value = false
    }
  }

  return {
    filters,
    loading,
    loaded,
    panelOpen,
    appliedId,
    name,
    notify,
    values,
    people,
    error,
    saving,
    dirty,
    appliedFilter,
    hasValues,
    currentKey,
    load,
    adopt,
    apply,
    applyById,
    reset,
    lastId,
    save,
    saveAs,
    remove,
    rememberPeople,
  }
})

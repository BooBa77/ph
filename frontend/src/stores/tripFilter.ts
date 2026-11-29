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
  hasFilterValues,
} from '@/utils/tripFilter'

/**
 * Фильтр «Анонсов»: применённый и редактируемый (29.11.2026).
 *
 * Заказчик с живой проверки: «Содержимое фильтра не в правой колонке, как
 * модалка. При нажатии на кнопку содержимое фильтра заменяет основной
 * контент», «Применение фильтра сворачивает его и отображает плашки»,
 * «изменённый шаблон — это уже не „Следующие выходные“, а „Новый фильтр“,
 * такое название должно быть на кнопке».
 *
 * Отсюда — **два состояния вместо одного**:
 *
 * - `applied*` — то, что видно на экране в виде плашек и написано на
 *   кнопке. Меняется только явным «Применить» (или выбором шаблона
 *   в списке), поэтому закрытие редактора возвращает прежнюю подборку.
 * - `draft*` — то, что человек правит в раскрытом фильтре. Живой
 *   предпросмотр внутри редактора считается по черновику.
 *
 * Имя на кнопке вычисляется, а не хранится: если значения совпадают
 * с сохранённым шаблоном — его имя, иначе «Новый фильтр». Отдельный
 * `appliedBaseId` помнит, из какого шаблона пришли значения, чтобы
 * «Сохранить» с тем же именем перезаписало его, а с другим — создало
 * новый (это же требование заказчика: сохранять в существующий или новый).
 */
const LAST_FILTER_KEY = 'ph.trips.filter.last'

/** Имя незаписанного фильтра — то, что видит человек на кнопке. */
export const NEW_FILTER_NAME = 'Новый фильтр'

export const useTripFilterStore = defineStore('tripFilter', () => {
  const filters = ref<TripFilter[]>([])
  const loading = ref(false)
  const loaded = ref(false)
  const error = ref<string | null>(null)

  /** Раскрыт ли редактор: он заменяет ленту, а не висит поверх. */
  const editorOpen = ref(false)
  /** Открыт ли список шаблонов на кнопке. */
  const menuOpen = ref(false)

  // ── применённое: плашки и подпись кнопки ────────────────────────────────
  const appliedValues = ref<TripFilterValues>(emptyFilterValues())
  const appliedBaseId = ref<string | null>(null)
  const appliedNotify = ref(false)

  // ── черновик: то, что правится в раскрытом фильтре ──────────────────────
  const draftValues = ref<TripFilterValues>(emptyFilterValues())
  const draftBaseId = ref<string | null>(null)
  const draftName = ref(NEW_FILTER_NAME)
  const draftNotify = ref(false)

  const people = ref<Record<string, TripFilterPerson>>({})
  const saving = ref(false)

  const baseFilter = computed(
    () => filters.value.find((filter) => filter.id === appliedBaseId.value) ?? null,
  )

  const draftBaseFilter = computed(
    () => filters.value.find((filter) => filter.id === draftBaseId.value) ?? null,
  )

  /** Значения применённого совпадают с сохранённым шаблоном? */
  const appliedMatchesBase = computed(
    () =>
      baseFilter.value !== null &&
      filterValuesKey(appliedValues.value) === filterValuesKey(baseFilter.value.values),
  )

  /**
   * Подпись кнопки: имя сохранённого шаблона, а для любой правки —
   * «Новый фильтр». Пустой фильтр без шаблона — «Все походы».
   */
  const appliedName = computed(() => {
    if (appliedMatchesBase.value) return baseFilter.value!.name
    if (appliedBaseId.value === null && !hasFilterValues(appliedValues.value)) {
      return 'Все походы'
    }
    return NEW_FILTER_NAME
  })

  /** Есть ли что сохранять: имя не «Новый фильтр» и хоть что-то изменено. */
  const draftDirty = computed(() => {
    const base = draftBaseFilter.value

    if (!base) return true
    return (
      filterValuesKey(draftValues.value) !== filterValuesKey(base.values) ||
      draftName.value.trim() !== base.name
    )
  })

  const currentKey = computed(() => filterValuesKey(draftValues.value))
  const appliedKey = computed(() => filterValuesKey(appliedValues.value))
  const hasDraftValues = computed(() => hasFilterValues(draftValues.value))

  function rememberPeople(list: TripFilterPerson[]): void {
    if (list.length === 0) return

    people.value = {
      ...people.value,
      ...Object.fromEntries(list.map((person) => [person.id, person])),
    }
  }

  async function load(force = false): Promise<void> {
    if (loaded.value && !force) return

    loading.value = true
    try {
      filters.value = await listTripFilters()
      loaded.value = true
    } catch (problem) {
      error.value =
        problem instanceof Error ? problem.message : 'Не удалось загрузить фильтры'
    } finally {
      loading.value = false
    }
  }

  // ── применённый фильтр ─────────────────────────────────────────────────

  /** Применить сохранённый шаблон: свернуть редактор, показать плашки. */
  function applyFilter(filter: TripFilter): void {
    appliedValues.value = cloneFilterValues(filter.values)
    appliedBaseId.value = filter.id
    appliedNotify.value = filter.notify
    editorOpen.value = false
    menuOpen.value = false
    error.value = null
    rememberPeople([...filter.interestingUsers, ...filter.excludedUsers])
    saveLastId(filter.id)
  }

  /** Применить шаблон по id, если он есть в списке. */
  function applyById(id: string | null): boolean {
    const filter = filters.value.find((item) => item.id === id)
    if (!filter) return false

    applyFilter(filter)
    return true
  }

  /** Применить произвольные значения без шаблона («Новый фильтр»). */
  function applyValues(
    values: TripFilterValues,
    baseId: string | null,
    notify = false,
  ): void {
    appliedValues.value = cloneFilterValues(values)
    appliedBaseId.value = baseId
    appliedNotify.value = notify
    editorOpen.value = false
    menuOpen.value = false
    error.value = null

    if (baseId) saveLastId(baseId)
    else forgetLastId()
  }

  /** Снять фильтр: все свойства «любые», подпись «Все походы». */
  function resetApplied(): void {
    applyValues(emptyFilterValues(), null)
  }

  // ── редактор ───────────────────────────────────────────────────────────

  /** Открыть редактор с текущими применёнными значениями. */
  function openCurrent(): void {
    const base = baseFilter.value

    draftValues.value = cloneFilterValues(appliedValues.value)
    draftBaseId.value = appliedBaseId.value
    /**
     * Имя — только у совпадающего шаблона. Если человек уже правил
     * значения, это «Новый фильтр»: иначе «Сохранить» молча перезаписало
     * бы шаблон, с которого начали.
     */
    draftName.value = appliedMatchesBase.value ? base!.name : NEW_FILTER_NAME
    draftNotify.value = appliedNotify.value
    editorOpen.value = true
    menuOpen.value = false
    error.value = null
  }

  /** Открыть редактор «с чистого листа». */
  function openNew(): void {
    draftValues.value = emptyFilterValues()
    draftBaseId.value = null
    draftName.value = NEW_FILTER_NAME
    draftNotify.value = false
    editorOpen.value = true
    menuOpen.value = false
    error.value = null
  }

  /** Закрыть редактор, ничего не применяя: плашки возвращаются прежние. */
  function closeEditor(): void {
    editorOpen.value = false
    error.value = null
  }

  /** Сбросить только черновик. */
  function resetDraft(): void {
    draftValues.value = emptyFilterValues()
    draftBaseId.value = null
    draftName.value = NEW_FILTER_NAME
    draftNotify.value = false
    error.value = null
  }

  /** «Применить»: черновик становится применённым, редактор сворачивается. */
  function applyDraft(): void {
    applyValues(draftValues.value, draftBaseId.value, draftNotify.value)
  }

  // ── сохранение ─────────────────────────────────────────────────────────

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
   * Сохранить черновик.
   *
   * Имя — идентификатор: совпало с именем шаблона, из которого пришли
   * значения, — перезаписываем его; другое имя — создаём новый. Так
   * «сохранить в существующий или как новый» решается одним полем,
   * без лишней кнопки. После сохранения фильтр применяется и сворачивается.
   */
  async function save(): Promise<boolean> {
    const trimmed = draftName.value.trim()

    if (trimmed.length === 0 || trimmed === NEW_FILTER_NAME) {
      error.value = 'Назови шаблон'
      return false
    }

    const base = draftBaseFilter.value
    const overwrite = base !== null && base.name.toLowerCase() === trimmed.toLowerCase()

    saving.value = true
    error.value = null

    try {
      const saved = overwrite
        ? await updateTripFilter(base.id, {
            name: trimmed,
            values: draftValues.value,
            notify: draftNotify.value,
          })
        : await createTripFilter({
            name: trimmed,
            values: draftValues.value,
            notify: draftNotify.value,
          })

      upsert(saved)
      applyFilter(saved)
      saveLastId(saved.id)
      return true
    } catch (problem) {
      error.value =
        problem instanceof Error ? problem.message : 'Не удалось сохранить фильтр'
      return false
    } finally {
      saving.value = false
    }
  }

  /** Удалить шаблон, из которого пришёл применённый фильтр. */
  async function remove(): Promise<boolean> {
    const target = appliedBaseId.value ?? draftBaseId.value
    if (!target) return false

    saving.value = true
    error.value = null

    try {
      /**
       * Имя удаляемого шаблона запоминаем до удаления: после фильтрации
       * списка `baseFilter` уже null, и сравнить имя было бы не с чем.
       */
      const removedName =
        filters.value.find((filter) => filter.id === target)?.name ?? ''

      await removeTripFilter(target)
      filters.value = filters.value.filter((filter) => filter.id !== target)

      // Значения остаются: человек не теряет подобранное, но шаблона
      // больше нет — на кнопке «Новый фильтр».
      if (appliedBaseId.value === target) appliedBaseId.value = null
      if (draftBaseId.value === target) {
        draftBaseId.value = null
        if (draftName.value === removedName) draftName.value = NEW_FILTER_NAME
      }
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

  // ── память устройства ──────────────────────────────────────────────────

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

  return {
    filters,
    loading,
    loaded,
    error,
    editorOpen,
    menuOpen,
    appliedValues,
    appliedBaseId,
    appliedNotify,
    appliedName,
    appliedMatchesBase,
    appliedKey,
    draftValues,
    draftBaseId,
    draftName,
    draftNotify,
    draftBaseFilter,
    draftDirty,
    currentKey,
    hasDraftValues,
    people,
    saving,
    load,
    applyFilter,
    applyById,
    applyValues,
    resetApplied,
    openCurrent,
    openNew,
    closeEditor,
    resetDraft,
    applyDraft,
    save,
    remove,
    rememberPeople,
    lastId,
    forgetLastId,
  }
})

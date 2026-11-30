import { computed, ref } from 'vue'
import { defineStore } from 'pinia'

import {
  createTripFilter,
  getTripFilterState,
  listTripFilters,
  removeTripFilter,
  saveTripFilterState,
  updateTripFilter,
} from '@/api/tripFilters'
import type {
  TripFilter,
  TripFilterPerson,
  TripFilterState,
  TripFilterValues,
} from '@/types/trips'
import {
  cloneFilterValues,
  emptyFilterValues,
  filterValuesKey,
  hasFilterValues,
} from '@/utils/tripFilter'

/**
 * Фильтр «Анонсов»: текущий фильтр в БД, шаблоны и черновик редактора.
 *
 * **Текущий фильтр живёт на сервере** (заказчик, 30.11.2026): «учитывая,
 * что пользователь может работать с разных устройств, проще хранить
 * текущий фильтр в БД со ссылкой на исходный шаблон». Одна строка
 * на человека (`GET`/`PUT /trip-filters/current`): `values`, `baseFilterId`,
 * `notify`. Отсюда два устройства видят одну подборку, а «Сбросить
 * к шаблону» знает, куда возвращать.
 *
 * В памяти остаются три набора:
 *
 * - `applied*` — то, что применено к ленте и написано на кнопке. Меняется
 *   явным «Применить» (или выбором шаблона) и сразу уходит на сервер.
 * - `draft*` — то, что человек правит в раскрытом редакторе. Живой
 *   предпросмотр считается по черновику, плашки — по применённому.
 * - `baseFilter`/`draftBaseFilter` — шаблон-исходник из списка. Если
 *   шаблон удалили, ссылка обнуляется, а значения остаются.
 *
 * Имя на кнопке — **имя шаблона-исходника**, даже если значения изменены
 * (заказчик, 30.11.2026: «Изменённый шаблон теперь не „Новый шаблон“, а
 * по-прежнему „Следующие выходные“, но под капотом это текущий шаблон.
 * Значит на кнопке выбора фильтра должно быть „Фильтр: Следующие
 * выходные“»). «Новый фильтр» остаётся только у фильтра без шаблона.
 * Создание нового шаблона — явное «Сохранить как», а не совпадение имени.
 */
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

  /**
   * Счётчик сигналов «лента могла измениться» (30.11.2026). Лента слушает
   * SSE и увеличивает его; редактор по нему перечитывает предпросмотр,
   * пока открыт. Значение — просто «было событие», данные не нужны.
   */
  const liveRevision = ref(0)

  // ── применённое: плашки, подпись кнопки и запись в БД ────────────────────
  const appliedValues = ref<TripFilterValues>(emptyFilterValues())
  const appliedBaseId = ref<string | null>(null)
  const appliedNotify = ref(false)

  // ── черновик: то, что правится в раскрытом фильтре ──────────────────────
  const draftValues = ref<TripFilterValues>(emptyFilterValues())
  const draftBaseId = ref<string | null>(null)
  const draftNotify = ref(false)

  const people = ref<Record<string, TripFilterPerson>>({})
  const saving = ref(false)

  /** Номер последнего сохранения: ответ старого запроса не должен перебить новый. */
  let persistSeq = 0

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
   * Подпись кнопки: **имя шаблона-исходника**, даже если значения изменены.
   * «Новый фильтр» — только у фильтра, собранного без шаблона; пустой —
   * «Все походы».
   */
  const appliedName = computed(() => {
    if (baseFilter.value) return baseFilter.value.name
    if (!hasFilterValues(appliedValues.value)) return 'Все походы'
    return NEW_FILTER_NAME
  })

  /** Применённое отличается от своего шаблона-исходника? */
  const appliedDirty = computed(() => {
    const base = baseFilter.value
    if (base) {
      return filterValuesKey(appliedValues.value) !== filterValuesKey(base.values)
    }
    return hasFilterValues(appliedValues.value)
  })

  /** Черновик отличается от своего шаблона-исходника? */
  const draftDirty = computed(() => {
    const base = draftBaseFilter.value
    if (base) {
      return filterValuesKey(draftValues.value) !== filterValuesKey(base.values)
    }
    return hasFilterValues(draftValues.value)
  })

  /**
   * Спрашивать ли при переключении на другой шаблон: «сохранить изменения
   * или сбросить». Смотрим то, что человек реально потеряет, — черновик
   * при открытом редакторе, применённое — при закрытом.
   */
  const switchDirty = computed(() =>
    editorOpen.value ? draftDirty.value : appliedDirty.value,
  )

  /** Имя шаблона-исходника для диалога переключения (или `null`). */
  const switchBaseName = computed(
    () => (editorOpen.value ? draftBaseFilter.value?.name : baseFilter.value?.name) ?? null,
  )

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

  /** Люди из ответа о текущем фильтре: после перезагрузки чипсы с именами. */
  function rememberStatePeople(state: TripFilterState): void {
    rememberPeople([...state.interestingUsers, ...state.excludedUsers])
  }

  /**
   * Сигнал «лента могла измениться» с SSE: страница перечитывает ленту,
   * а открытый редактор — свой предпросмотр (30.11.2026).
   */
  function bumpLive(): void {
    liveRevision.value += 1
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
    }

    /**
     * Текущий фильтр читаем отдельно: если он не пришёл (старый сервер,
     * сбой), шаблоны всё равно нужны — страница не должна остаться пустой.
     */
    try {
      const state = await getTripFilterState()

      appliedValues.value = cloneFilterValues(state.values)
      appliedBaseId.value = state.baseFilterId
      appliedNotify.value = state.notify
      rememberStatePeople(state)
    } catch (problem) {
      if (!error.value) {
        error.value =
          problem instanceof Error ? problem.message : 'Не удалось загрузить фильтр'
      }
    } finally {
      loading.value = false
    }
  }

  /**
   * Записать применённое в БД. Зовётся каждым «Применить» и выбором
   * шаблона; ошибка не отменяет подборку на экране — лента уже работает,
   * но человек увидит, что на сервер не ушло.
   */
  async function persistState(): Promise<void> {
    const id = ++persistSeq

    try {
      const state = await saveTripFilterState({
        values: appliedValues.value,
        baseFilterId: appliedBaseId.value,
        notify: appliedNotify.value,
      })

      if (id !== persistSeq) return
      rememberStatePeople(state)
    } catch (problem) {
      if (id !== persistSeq) return

      error.value =
        problem instanceof Error
          ? problem.message
          : 'Не удалось сохранить текущий фильтр'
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
    void persistState()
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
    void persistState()
  }

  /** Снять фильтр: все свойства «любые», подпись «Все походы». */
  function resetApplied(): void {
    applyValues(emptyFilterValues(), null)
  }

  // ── редактор ───────────────────────────────────────────────────────────

  /** Открыть редактор с текущими применёнными значениями. */
  function openCurrent(): void {
    draftValues.value = cloneFilterValues(appliedValues.value)
    draftBaseId.value = appliedBaseId.value
    draftNotify.value = appliedNotify.value
    editorOpen.value = true
    menuOpen.value = false
    error.value = null
  }

  /** Открыть редактор «с чистого листа». */
  function openNew(): void {
    draftValues.value = emptyFilterValues()
    draftBaseId.value = null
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

  /**
   * «Сбросить к шаблону»: вернуть значения шаблона-исходника.
   *
   * Именно этого не хватало заказчику 30.11.2026: прежняя кнопка просто
   * очищала черновик и не отвечала на вопрос «к чему возвращаемся».
   * Без исходника (собрали с нуля, шаблон удалили) — очищаем.
   */
  function resetDraft(): void {
    const base = draftBaseFilter.value

    if (base) {
      draftValues.value = cloneFilterValues(base.values)
      draftNotify.value = base.notify
    } else {
      draftValues.value = emptyFilterValues()
      draftNotify.value = false
    }

    error.value = null
  }

  /** «Применить»: черновик становится применённым, редактор сворачивается. */
  function applyDraft(): void {
    applyValues(draftValues.value, draftBaseId.value, draftNotify.value)
  }

  /**
   * Сохранить правку в шаблон-исходник, не создавая новый.
   *
   * Нужно диалогу «сохранить изменения или сбросить» при переключении
   * на другой шаблон: человек выбрал другое, но правку жалко. Имя
   * шаблона не трогаем — переименование здесь было бы сюрпризом.
   */
  async function saveToBase(): Promise<boolean> {
    const base = editorOpen.value ? draftBaseFilter.value : baseFilter.value
    if (!base) return false

    const values = editorOpen.value ? draftValues.value : appliedValues.value
    const notify = editorOpen.value ? draftNotify.value : appliedNotify.value

    saving.value = true
    error.value = null

    try {
      const saved = await updateTripFilter(base.id, { values, notify })
      upsert(saved)

      if (!editorOpen.value) {
        appliedValues.value = cloneFilterValues(saved.values)
        appliedBaseId.value = saved.id
        appliedNotify.value = saved.notify
      }

      return true
    } catch (problem) {
      error.value =
        problem instanceof Error ? problem.message : 'Не удалось сохранить изменения'
      return false
    } finally {
      saving.value = false
    }
  }

  // ── сохранение шаблона ─────────────────────────────────────────────────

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
   * «Сохранить»: записать значения черновика в шаблон-исходник.
   *
   * Имя не спрашиваем и не меняем: новый шаблон создаётся явным
   * «Сохранить как» (заказчик, 30.11.2026), а здесь человек сохраняет
   * правку того, что открыто. Без шаблона сохранять некуда — редактор
   * открывает «Сохранить как».
   */
  async function save(): Promise<boolean> {
    const base = draftBaseFilter.value

    if (!base) {
      error.value = 'У фильтра нет шаблона — сохрани как новый'
      return false
    }

    saving.value = true
    error.value = null

    try {
      const saved = await updateTripFilter(base.id, {
        values: draftValues.value,
        notify: draftNotify.value,
      })

      upsert(saved)
      applyFilter(saved)
      return true
    } catch (problem) {
      error.value =
        problem instanceof Error ? problem.message : 'Не удалось сохранить фильтр'
      return false
    } finally {
      saving.value = false
    }
  }

  /**
   * «Сохранить как»: новый шаблон с текущими значениями черновика.
   *
   * Заказчик (30.11.2026): «Нет кнопки „Сохранить как“. Как ты планируешь
   * создавать новые шаблоны?» — явной кнопкой. Имя приходит из диалога,
   * уникальность проверяет сервер (400 с русским текстом).
   */
  async function saveAs(rawName: string): Promise<boolean> {
    const name = rawName.trim()

    if (name.length === 0 || name === NEW_FILTER_NAME) {
      error.value = 'Назови шаблон'
      return false
    }

    saving.value = true
    error.value = null

    try {
      const saved = await createTripFilter({
        name,
        values: draftValues.value,
        notify: draftNotify.value,
      })

      upsert(saved)
      applyFilter(saved)
      return true
    } catch (problem) {
      error.value =
        problem instanceof Error ? problem.message : 'Не удалось сохранить фильтр'
      return false
    } finally {
      saving.value = false
    }
  }

  /** Удалить шаблон, из которого пришёл применённый или черновой фильтр. */
  async function remove(): Promise<boolean> {
    const target = appliedBaseId.value ?? draftBaseId.value
    if (!target) return false

    saving.value = true
    error.value = null

    try {
      await removeTripFilter(target)
      filters.value = filters.value.filter((filter) => filter.id !== target)

      // Значения остаются: человек не теряет подобранное, но шаблона
      // больше нет — на кнопке «Новый фильтр». Ссылку в БД снял
      // `ON DELETE SET NULL`; отдельный запрос не нужен.
      if (appliedBaseId.value === target) appliedBaseId.value = null
      if (draftBaseId.value === target) draftBaseId.value = null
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
    error,
    editorOpen,
    menuOpen,
    liveRevision,
    appliedValues,
    appliedBaseId,
    appliedNotify,
    appliedName,
    appliedMatchesBase,
    appliedKey,
    appliedDirty,
    draftValues,
    draftBaseId,
    draftNotify,
    draftBaseFilter,
    draftDirty,
    switchDirty,
    switchBaseName,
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
    saveToBase,
    save,
    saveAs,
    remove,
    bumpLive,
    rememberPeople,
  }
})

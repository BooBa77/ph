import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'

import { subscribeAnnouncesEvents } from '@/api/events'
import { listTrips } from '@/api/trips'
import { NEW_FILTER_NAME, useTripFilterStore } from '@/stores/tripFilter'
import type { FilterWatchSection, TripFilterValues } from '@/types/trips'
import { watchSectionKey } from '@/utils/notifications'
import {
  filterValuesKey,
  queryFromValues,
  valuesToTripQuery,
} from '@/utils/tripFilter'

/**
 * Секции правой колонки «походы по шаблону» (30.11.2026).
 *
 * Заказчик: «Этот функционал о шаблонах, у которых указан флаг „Уведомлять
 * о походах по этому фильтру“. После установки флага (даже в режиме
 * редактирования для текущего шаблона) в правой колонке появляется
 * уведомление с наименованием шаблона и числом походов, найденных
 * по шаблону».
 *
 * **Не уведомления, а счётчики.** В отличие от секций походов здесь нет
 * ни карточек, ни архива, ни «прочитано»: заказчик прямо сказал, что
 * «в уведомлениях не учитываем изменения и появление новых походов, только
 * общее количество». Поэтому стор отдельный, а не поле в
 * `stores/notifications.ts`, и карточка-уведомление о новом походе
 * не создаётся.
 *
 * **Источник значений — тот же запрос, что у ленты и предпросмотра.**
 * `GET /trips` с `mine: false` и значениями шаблона: сервер уже умеет
 * считать «сколько нашлось» и отдавать первые строки, а отдельная ручка
 * повторила бы его правила и разошлась бы с лентой. Цена — столько
 * запросов, сколько шаблонов с флагом (обычно один), и они маленькие
 * (`limit=5`).
 *
 * **Что показывается.** Применённый фильтр с флагом (даже если шаблон
 * не сохранён: «Применить» пишет флаг и в текущий фильтр), шаблоны
 * с флагом и — пока открыт редактор — **черновик**: человек поставил
 * галочку и должен увидеть след сразу, не нажимая «Применить».
 * Черновик заменяет секцию своего шаблона-исходника (это он и есть),
 * а не добавляет вторую с тем же именем.
 *
 * **Обновление — при открытии страницы и по SSE ленты.** Сигнал
 * `announces` уже летит из `emitTrip`/`emitRoute`, и страница «Анонсы»
 * его слушает; колонка подписывается на тот же общий канал (соединение
 * одно на приложение, `api/events.ts`), потому что уведомление видно
 * на любой странице, а не только на «Анонсах». Пауза перед перезапросом
 * склеивает серию правок.
 */

/** Сколько походов видно в раскрытой секции. */
export const WATCH_LIMIT = 5

/** Пауза после сигнала SSE: серия правок не должна давать серию запросов. */
const SSE_DEBOUNCE_MS = 1000

/** Пауза на правку фильтра: чипсы и галочки меняются быстрее, чем нужен запрос. */
const EDIT_DEBOUNCE_MS = 250

interface WatchCandidate {
  filterId: string | null
  name: string
  values: TripFilterValues
  draft: boolean
}

export const useFilterWatchStore = defineStore('filterWatch', () => {
  /**
   * Шаблоны и текущий фильтр берём у `tripFilter`: это те же данные, что
   * нужны «Анонсам», и второй запрос за ними был бы лишним. Стор сам
   * попросит их загрузить — колонка живёт на всех страницах, а не только
   * на «Анонсах».
   */
  const tripFilter = useTripFilterStore()

  const sections = ref<FilterWatchSection[]>([])
  const loading = ref(false)

  /** Сколько поверхностей держат колонку: колонка одна, но правило общее. */
  let holders = 0
  let stopEvents: (() => void) | null = null
  let refreshTimer: ReturnType<typeof setTimeout> | null = null

  /** Номер запроса: ответ старого не должен перебить новый. */
  let requestId = 0

  /** Отпечаток состояния, для которого уже посчитаны секции. */
  let loadedSignature: string | null = null

  /**
   * Отпечаток всего, что меняет набор секций: шаблоны с флагом, текущий
   * фильтр и черновик редактора. По нему стор понимает, что пора
   * пересчитать, и не пересчитывает на каждое изменение `loading`.
   */
  const signature = computed(() =>
    JSON.stringify({
      filters: tripFilter.filters.map((filter) => [
        filter.id,
        filter.notify,
        filter.name,
        filterValuesKey(filter.values),
      ]),
      appliedNotify: tripFilter.appliedNotify,
      appliedBaseId: tripFilter.appliedBaseId,
      appliedName: tripFilter.appliedName,
      appliedKey: tripFilter.appliedKey,
      editorOpen: tripFilter.editorOpen,
      draftNotify: tripFilter.draftNotify,
      draftBaseId: tripFilter.draftBaseId,
      draftName: tripFilter.draftBaseFilter?.name ?? null,
      draftKey: tripFilter.currentKey,
    }),
  )

  /**
   * Что показать в колонке. Порядок: применённый фильтр, затем шаблоны
   * в порядке заведения, затем черновик редактора на месте своего шаблона.
   */
  function candidates(): WatchCandidate[] {
    const result: WatchCandidate[] = []
    const appliedId = tripFilter.appliedBaseId

    if (tripFilter.appliedNotify) {
      result.push({
        filterId: appliedId,
        name: tripFilter.appliedName,
        values: tripFilter.appliedValues,
        draft: false,
      })
    }

    for (const filter of tripFilter.filters) {
      if (!filter.notify) continue
      // Применённый фильтр уже показан выше: это тот же шаблон, но
      // с правкой, которую человек применил и ещё не сохранил.
      if (tripFilter.appliedNotify && filter.id === appliedId) continue

      result.push({
        filterId: filter.id,
        name: filter.name,
        values: filter.values,
        draft: false,
      })
    }

    if (!tripFilter.editorOpen) return result

    const draftId = tripFilter.draftBaseId
    const key = watchSectionKey(draftId)
    const index = result.findIndex(
      (candidate) => watchSectionKey(candidate.filterId) === key,
    )

    // Галочка черновика — то, что человек видит на экране сейчас, поэтому
    // она сильнее сохранённого флага своего шаблона.
    const draft: WatchCandidate | null = tripFilter.draftNotify
      ? {
          filterId: draftId,
          name: tripFilter.draftBaseFilter?.name ?? NEW_FILTER_NAME,
          values: tripFilter.draftValues,
          draft: true,
        }
      : null

    if (index >= 0) {
      if (draft) result[index] = draft
      else result.splice(index, 1)
    } else if (draft) {
      result.push(draft)
    }

    return result
  }

  /**
   * Пересчитать секции: один запрос на шаблон, первые `WATCH_LIMIT` походов.
   *
   * Ошибка одного шаблона не уносит остальные: секция, которую не удалось
   * посчитать, просто не рисуется — колонка не должна пропадать из-за
   * одного запроса.
   */
  async function load(): Promise<void> {
    await tripFilter.load()

    const stamp = signature.value
    const wanted = candidates()
    const ticket = ++requestId

    if (wanted.length === 0) {
      sections.value = []
      loading.value = false
      loadedSignature = stamp
      return
    }

    loading.value = true

    const results = await Promise.all(
      wanted.map(async (candidate): Promise<FilterWatchSection | null> => {
        try {
          const response = await listTrips({
            ...valuesToTripQuery(candidate.values),
            limit: WATCH_LIMIT,
            offset: 0,
          })

          return {
            key: watchSectionKey(candidate.filterId),
            filterId: candidate.filterId,
            name: candidate.name,
            total: response.total,
            trips: response.trips,
            query: queryFromValues(candidate.values, candidate.filterId),
            draft: candidate.draft,
          }
        } catch {
          return null
        }
      }),
    )

    // Пока считали, состояние могло уйти вперёд: его ответ важнее.
    if (ticket !== requestId) return

    sections.value = results.filter(
      (item): item is FilterWatchSection => item !== null,
    )
    loadedSignature = stamp
    loading.value = false
  }

  /** Пересчитать с паузой: серия правок фильтра — один запрос. */
  function schedule(delay = EDIT_DEBOUNCE_MS): void {
    if (refreshTimer) clearTimeout(refreshTimer)

    refreshTimer = setTimeout(() => {
      refreshTimer = null
      if (holders > 0) void load()
    }, delay)
  }

  /** Правка шаблона, галочки или черновика — пересчитать секции. */
  watch(signature, () => {
    if (signature.value === loadedSignature) return
    schedule()
  })

  /**
   * Держать секции живыми, пока колонка видна.
   *
   * Первый подписчик считает секции и открывает поток «Анонсов»; последний
   * закрывает его и снимает отложенный пересчёт. Поток общий на приложение:
   * на «Анонсах» оба подписчика (`TripAnnounces`) делят одно соединение.
   */
  function hold(): () => void {
    holders += 1

    if (holders === 1) {
      void load()
      stopEvents = subscribeAnnouncesEvents(() => schedule(SSE_DEBOUNCE_MS))
    }

    let released = false

    return () => {
      if (released) return
      released = true
      holders -= 1

      if (holders > 0) return

      if (refreshTimer) {
        clearTimeout(refreshTimer)
        refreshTimer = null
      }

      if (stopEvents) {
        stopEvents()
        stopEvents = null
      }
    }
  }

  return {
    sections,
    loading,
    load,
    hold,
  }
})

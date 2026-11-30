<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter, type LocationQuery } from 'vue-router'

import { subscribeAnnouncesEvents } from '@/api/events'
import TripCard from '@/components/trips/TripCard.vue'
import TripFilterEditor from '@/components/trips/TripFilterEditor.vue'
import { useTripList } from '@/composables/useTripList'
import { useTripFilterStore } from '@/stores/tripFilter'
import {
  hasFilterValues,
  queryFromValues,
  valuesFromQuery,
  valuesToTripQuery,
} from '@/utils/tripFilter'

/**
 * «Анонсы» — лента чужих походов с фильтром (28.11.2026, переделка 29.11.2026).
 *
 * **Свои походы сюда не попадают** (`mine: false`): они в «Моих походах».
 *
 * **Фильтр — режим страницы, а не панель.** Пока `editorOpen`, вместо ленты
 * рисуется редактор: плашек под ним нет, быстрый результат — строками
 * внутри. «Применить» и «Закрыть» возвращают плашки.
 *
 * **Плашки считаются по применённому фильтру**, а не по черновику: правка
 * в раскрытом фильтре не меняет подборку, пока её не применили. Поэтому
 * возврат из похода и закрытие редактора показывают прежнюю ленту.
 *
 * **Фильтр живёт в адресе** — только применённый: ссылку можно отправить,
 * «назад» не сбрасывает. При входе без параметров применяется **текущий
 * фильтр из БД** — его же видит второе устройство (30.11.2026). Параметры
 * в адресе сильнее: ссылка с фильтром должна открывать то, что в ней.
 */
const route = useRoute()
const router = useRouter()
const store = useTripFilterStore()

const ready = ref(false)

const { trips, total, isLoading, isLoadingMore, error, remaining, load, loadMore } =
  useTripList(() => valuesToTripQuery(store.appliedValues))

const hasFilters = computed(() => hasFilterValues(store.appliedValues))

/** Название применённого фильтра — подпись над лентой. */
const appliedName = computed(() => store.appliedName)

/**
 * Разложить адрес в применённый фильтр. Если в адресе есть `filter`,
 * подтянуть имя шаблона; чужая или устаревшая ссылка остаётся без имени,
 * а значения из неё — работают. Без параметров ничего не делаем:
 * применённое уже пришло из БД в `store.load()`.
 */
function restoreFromUrl(): void {
  const fromUrl = valuesFromQuery(route.query)
  const rawId = route.query.filter
  const filterId = typeof rawId === 'string' ? rawId : null
  const template = filterId
    ? store.filters.find((filter) => filter.id === filterId) ?? null
    : null

  if (template && !hasFilterValues(fromUrl)) {
    // Ссылка вида `?filter=<id>` без развёрнутых значений.
    store.applyFilter(template)
    return
  }

  if (hasFilterValues(fromUrl)) {
    store.applyValues(fromUrl, template?.id ?? null, template?.notify ?? false)
  }
}

/** Смена применённого фильтра сразу видна в адресе и в ленте. */
function onAppliedChange(): void {
  if (!ready.value) return

  void router.replace({
    query: queryFromValues(store.appliedValues, store.appliedBaseId),
  })
  void load()
}

/**
 * Подпись адреса: ключи по алфавиту, значения внутри ключа — тоже.
 *
 * Порядок значений в адресе не значит ничего («ИЛИ»), поэтому
 * `?filter=1` и `?filter=1&when=weekend` сравниваются по составу,
 * а не по строке.
 */
function querySignature(query: LocationQuery): string {
  return JSON.stringify(
    Object.keys(query)
      .sort()
      .map((key) => {
        const raw = query[key]
        const items =
          raw === undefined || raw === null
            ? []
            : (Array.isArray(raw) ? raw : [raw]).map((item) => String(item))

        return [key, [...items].sort()]
      }),
  )
}

/**
 * Адрес уже описывает применённый фильтр?
 *
 * Нужно, чтобы не применить фильтр второй раз по собственному `replace`
 * после «Применить»: он тоже меняет `route.query`.
 */
function matchesApplied(query: LocationQuery): boolean {
  return (
    querySignature(query) ===
    querySignature(queryFromValues(store.appliedValues, store.appliedBaseId))
  )
}

/**
 * Живая лента (30.11.2026).
 *
 * Заказчик: «Изменения в походах, касающиеся свойств фильтра, генерируют
 * SSE, а фильтр должен реагировать онлайн — даже в режиме редактирования».
 * Кадр — только сигнал: перечитываем ленту своим запросом. Пауза 400 мс
 * склеивает серию правок (правка похода шлёт и `trip`, и `route`),
 * чтобы не дёргать сервер дважды.
 */
let liveTimer: ReturnType<typeof setTimeout> | null = null
let stopLive: (() => void) | null = null

function onAnnouncesEvent(): void {
  store.bumpLive()

  if (liveTimer) clearTimeout(liveTimer)
  liveTimer = setTimeout(() => {
    liveTimer = null
    void load()
  }, 400)
}

onMounted(async () => {
  await store.load()
  restoreFromUrl()
  await load()

  ready.value = true
  stopLive = subscribeAnnouncesEvents(onAnnouncesEvent)
  watch(
    [() => store.appliedValues, () => store.appliedBaseId],
    onAppliedChange,
    { deep: true },
  )

  /**
   * Кнопка «Открыть список походов» в правой колонке ведёт на эту же
   * страницу с другим `?filter=` — а компонент при смене одного лишь
   * query **не пересоздаётся**, и `onMounted` второй раз не позовут.
   * Поэтому адрес слушаем и после входа: если он говорит о другом
   * фильтре, применяем его. Свой `replace` после «Применить» узнаём
   * по подписи и пропускаем.
   */
  watch(
    () => route.query,
    () => {
      if (!ready.value) return
      if (matchesApplied(route.query)) return

      restoreFromUrl()
    },
  )
})

onBeforeUnmount(() => {
  stopLive?.()
  stopLive = null
  if (liveTimer) {
    clearTimeout(liveTimer)
    liveTimer = null
  }
})
</script>

<template>
  <section class="flex flex-col gap-4">
    <!-- Редактор заменяет ленту целиком; плашки под ним не рисуются. -->
    <TripFilterEditor v-if="store.editorOpen" />

    <template v-else>
      <header class="flex flex-col gap-1">
        <h2 class="text-lg font-medium text-text">Анонсы походов</h2>
        <p class="text-sm text-muted">
          Куда идут другие: открытые походы и сборы. Свои — в «Моих походах».
        </p>
      </header>

      <p
        v-if="store.loaded && store.filters.length === 0"
        class="text-sm text-muted"
        data-test="announces-no-templates"
      >
        Сохранённых фильтров нет — открой «Фильтр» и собери свой.
      </p>

      <p v-if="isLoading" class="text-muted" data-test="announces-loading">Загружаем анонсы…</p>

      <div v-else-if="error" class="flex flex-col items-start gap-2" data-test="announces-error">
        <p class="text-muted">{{ error }}</p>
        <button
          type="button"
          class="cursor-pointer rounded-xl border border-border bg-field px-3 py-2 text-sm text-text transition-colors hover:border-primary"
          data-test="announces-retry"
          @click="load()"
        >
          Повторить
        </button>
      </div>

      <p v-else-if="trips.length === 0" class="text-muted" data-test="announces-empty">
        <template v-if="hasFilters">
          Под эти условия ничего не нашлось — измени фильтр.
        </template>
        <template v-else>Анонсов пока нет. Начни первым — «Создать поход».</template>
      </p>

      <template v-else>
        <p class="text-sm text-muted" data-test="announces-total">
          Найдено: {{ total }}
          <template v-if="appliedName"> · {{ appliedName }}</template>
        </p>

        <ul class="flex flex-col gap-3" data-test="announces-list">
          <li v-for="trip in trips" :key="trip.id">
            <TripCard :trip="trip" />
          </li>
        </ul>

        <button
          v-if="remaining > 0"
          type="button"
          class="cursor-pointer self-center rounded-xl border border-border bg-field px-4 py-2 text-sm text-text transition-colors hover:border-primary disabled:opacity-60"
          :disabled="isLoadingMore"
          data-test="announces-more"
          @click="loadMore"
        >
          {{ isLoadingMore ? 'Загружаем…' : `Показать ещё (${remaining})` }}
        </button>
      </template>
    </template>
  </section>
</template>

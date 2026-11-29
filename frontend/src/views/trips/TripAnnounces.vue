<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'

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
 * «назад» не сбрасывает. При входе без параметров применяется последний
 * применённый фильтр (память устройства), иначе первый сохранённый —
 * у нового человека это «Следующие выходные».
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
 * а значения из неё — работают.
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
    return
  }

  // Без параметров: последний применённый шаблон или первый сохранённый.
  if (!store.applyById(store.lastId())) {
    const first = store.filters[0]
    if (first) store.applyFilter(first)
    else store.applyValues({ ...store.appliedValues }, null)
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

onMounted(async () => {
  await store.load()
  restoreFromUrl()
  await load()

  ready.value = true
  watch(
    [() => store.appliedValues, () => store.appliedBaseId],
    onAppliedChange,
    { deep: true },
  )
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

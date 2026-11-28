<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'

import TripCard from '@/components/trips/TripCard.vue'
import { useTripList } from '@/composables/useTripList'
import { useTripFilterStore } from '@/stores/tripFilter'
import { hasFilterValues, queryFromValues, valuesFromQuery, valuesToTripQuery } from '@/utils/tripFilter'

/**
 * «Анонсы» — лента чужих походов с фильтром-шаблоном (28.11.2026).
 *
 * **Свои походы сюда не попадают** (`mine: false`): они лежат в «Моих
 * походах». Это условие запроса, а не уловка интерфейса — иначе `total`
 * считался бы вместе с моими.
 *
 * **Фильтр живёт в адресе.** Человек открывает поход, возвращается назад —
 * подборка на месте; ссылку можно отправить. Значения пишет и читает эта
 * страница, а хранит их стор (`stores/tripFilter.ts`): ту же панель
 * открывает кнопка в навигации раздела.
 *
 * **Шаблон по умолчанию.** При входе без параметров применяется последний
 * применённый шаблон (память устройства), иначе первый из списка — у нового
 * человека это «Следующие выходные». Удалить можно и его: тогда фильтр
 * пустой и лента показывает всё.
 *
 * Значение из адреса проверяется по словарям: `?when=что-нибудь` — это
 * не повод показать пустую ленту, а повод не применять фильтр.
 */
const route = useRoute()
const router = useRouter()
const store = useTripFilterStore()

const ready = ref(false)

const { trips, total, isLoading, isLoadingMore, error, remaining, load, loadMore } =
  useTripList(() => valuesToTripQuery(store.values))

const hasFilters = computed(() => hasFilterValues(store.values))

/** Название применённого шаблона — подпись над лентой. */
const appliedName = computed(() => store.appliedFilter?.name ?? '')

/**
 * Разложить адрес в значения. Если в адресе есть `filter`, подтянуть имя
 * шаблона; чужая или устаревшая ссылка просто остаётся без имени, а
 * значения из неё — работают.
 */
function restoreFromUrl(): void {
  const fromUrl = valuesFromQuery(route.query)
  const rawId = route.query.filter
  const filterId = typeof rawId === 'string' ? rawId : null
  const template = filterId
    ? store.filters.find((filter) => filter.id === filterId) ?? null
    : null

  if (template && !hasFilterValues(fromUrl)) {
    // Ссылка вида `?filter=<id>` без развёрнутых значений: показать шаблон
    // целиком, а не пустой фильтр с его именем.
    store.apply(template)
    return
  }

  if (hasFilterValues(fromUrl) || template) {
    store.adopt(
      fromUrl,
      template?.id ?? null,
      template?.name ?? '',
      template?.notify ?? false,
    )

    if (template) {
      store.rememberPeople([...template.interestingUsers, ...template.excludedUsers])
    }
    return
  }

  // Без параметров: последний шаблон или первый в списке.
  if (!store.applyById(store.lastId())) {
    const first = store.filters[0]
    if (first) store.apply(first)
    else store.reset()
  }
}

/** Правка фильтра сразу видна в адресе и в ленте. */
function onFilterChange(): void {
  if (!ready.value) return

  void router.replace({ query: queryFromValues(store.values, store.appliedId) })
  void load()
}

onMounted(async () => {
  await store.load()
  restoreFromUrl()
  await load()

  ready.value = true
  watch([() => store.values, () => store.appliedId], onFilterChange, {
    deep: true,
  })
})
</script>

<template>
  <section class="flex flex-col gap-4">
    <header class="flex flex-col gap-1">
      <h2 class="text-lg font-medium text-text">Анонсы походов</h2>
      <p class="text-sm text-muted">
        Куда идут другие: открытые походы и сборы. Свои — в «Моих походах».
      </p>
    </header>

    <p v-if="store.loaded && store.filters.length === 0" class="text-sm text-muted" data-test="announces-no-templates">
      Шаблонов нет — открой «Фильтр» и собери свой.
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
        <template v-if="appliedName"> · шаблон «{{ appliedName }}»</template>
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
  </section>
</template>

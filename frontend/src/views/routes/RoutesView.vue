<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { RouterLink } from 'vue-router'

import { ApiError } from '@/api/errors'
import { subscribeRouteListEvents } from '@/api/events'
import { listObjectsByIds } from '@/api/objects'
import { listRoutes } from '@/api/routes'
import RouteCard from '@/components/routes/RouteCard.vue'
import RouteFilterPanel from '@/components/routes/RouteFilterPanel.vue'
import {
  ROUTE_SORT_OPTIONS,
  type RouteDto,
  type RouteListSort,
} from '@/types/routes'
import {
  cloneRouteFilters,
  defaultRouteFilters,
  type RouteFilterState,
} from '@/utils/routes'
import {
  extractObjectIds,
  objectToken,
  type MentionNames,
} from '@/utils/markdown'

/**
 * Список «Маршрутов» (21.12.2026).
 *
 * Фильтр — сворачиваемая секция, сортировка всегда видна рядом со списком:
 * по рейтингу (по умолчанию) или по посещаемости. Создать маршрут может
 * любой авторизованный, поэтому кнопка есть у всех.
 */
const PAGE_SIZE = 20

const filters = ref<RouteFilterState>(defaultRouteFilters())
const routes = ref<RouteDto[]>([])
const total = ref(0)
const isLoading = ref(false)
const isLoadingMore = ref(false)
const error = ref<string | null>(null)

/**
 * Имена объектов из описаний всех видимых маршрутов: карточка списка
 * показывает короткий текст, и `[[object:716]]` должен стать именем, а не
 * «объектом 716». Один запрос на страницу, а не по одному на карточку.
 */
const objectNames = ref<MentionNames>({})

let request = 0
let stopRouteEvents: (() => void) | null = null
let reloadTimer: ReturnType<typeof setTimeout> | null = null

const remaining = computed(() =>
  Math.max(total.value - routes.value.length, 0),
)

async function load(append = false): Promise<void> {
  const current = ++request

  if (append) isLoadingMore.value = true
  else isLoading.value = true

  if (!append) error.value = null

  try {
    const result = await listRoutes({
      ...filters.value,
      limit: PAGE_SIZE,
      offset: append ? routes.value.length : 0,
    })

    if (current !== request) return

    routes.value = append ? [...routes.value, ...result.routes] : result.routes
    total.value = result.total
    error.value = null
    void resolveObjects(result.routes)
  } catch (problem) {
    if (current !== request) return

    error.value =
      problem instanceof ApiError
        ? problem.message
        : 'Не удалось загрузить маршруты. Попробуй ещё раз.'
    if (!append) {
      routes.value = []
      total.value = 0
    }
  } finally {
    if (current === request) {
      isLoading.value = false
      isLoadingMore.value = false
    }
  }
}

async function resolveObjects(items: readonly RouteDto[]): Promise<void> {
  const ids = extractObjectIds(
    items.map((item) => item.description).join('\n'),
  ).filter((id) => objectNames.value[objectToken(id)] === undefined)
  if (ids.length === 0) return

  try {
    const objects = await listObjectsByIds(ids)
    objectNames.value = {
      ...objectNames.value,
      ...Object.fromEntries(
        objects.map((object) => [objectToken(object.id), object.name]),
      ),
    }
  } catch {
    // Без имён карточка покажет «объект N» — список от этого не ломается.
  }
}

function applyFilters(next: RouteFilterState): void {
  filters.value = cloneRouteFilters(next)
  void load()
}

function changeSort(event: Event): void {
  filters.value.sort = (event.target as HTMLSelectElement).value as RouteListSort
  void load()
}

onMounted(() => {
  void load()

  // Список меняется от чужого создания, правки, голоса или прохождения:
  // перечитываем его с задержкой, чтобы пачка событий не гоняла запросы.
  stopRouteEvents = subscribeRouteListEvents(() => {
    if (reloadTimer !== null) clearTimeout(reloadTimer)
    reloadTimer = setTimeout(() => {
      reloadTimer = null
      void load()
    }, 250)
  })
})

onBeforeUnmount(() => {
  stopRouteEvents?.()
  stopRouteEvents = null
  if (reloadTimer !== null) clearTimeout(reloadTimer)
})
</script>

<template>
  <section class="flex min-w-0 flex-col gap-4" data-test="routes-page">
    <header class="flex flex-wrap items-start justify-between gap-3">
      <div class="min-w-0">
        <h1 class="text-2xl font-bold text-text">Маршруты</h1>
        <p class="mt-1 max-w-2xl text-sm text-muted">
          Пройденные пути по Прибайкалью: несколько дней, свой темп и сезон,
          GPS-треки и отметки тех, кто уже ходил.
        </p>
      </div>

      <RouterLink
        :to="{ name: 'route-create' }"
        class="shrink-0 rounded-xl bg-primary px-4 py-2 text-sm font-medium no-underline transition-opacity hover:opacity-90"
        data-test="routes-create"
      >
        <!-- Текст внутри ссылки: глобальное правило `a { color }` сильнее
             утилиты `text-white` на самом якоре, и надпись слилась бы с фоном. -->
        <span class="text-white">Создать маршрут</span>
      </RouterLink>
    </header>

    <RouteFilterPanel :model-value="filters" @apply="applyFilters" />

    <div class="flex flex-wrap items-center justify-between gap-2">
      <label class="flex flex-wrap items-center gap-2 text-sm text-muted">
        Сортировка
        <select
          :value="filters.sort"
          class="rounded-xl border border-border bg-field px-3 py-1.5 text-sm text-text focus:border-primary focus:outline-none"
          data-test="routes-sort"
          @change="changeSort"
        >
          <option
            v-for="option in ROUTE_SORT_OPTIONS"
            :key="option.value"
            :value="option.value"
          >
            {{ option.label }}
          </option>
        </select>
      </label>

      <span
        v-if="routes.length > 0 || total > 0"
        class="text-sm text-muted"
        data-test="routes-total"
      >
        Найдено: {{ total }}
      </span>
    </div>

    <p v-if="isLoading && routes.length === 0" class="text-sm text-muted" data-test="routes-loading">
      Загружаем маршруты…
    </p>

    <div
      v-else-if="error && routes.length === 0"
      class="flex flex-col items-start gap-2"
      data-test="routes-error"
    >
      <p class="text-sm text-red-600">{{ error }}</p>
      <button
        type="button"
        class="cursor-pointer rounded-xl border border-border bg-field px-3 py-2 text-sm text-text transition-colors hover:border-primary"
        data-test="routes-retry"
        @click="load()"
      >
        Повторить
      </button>
    </div>

    <p v-else-if="routes.length === 0" class="text-sm text-muted" data-test="routes-empty">
      Маршрутов пока нет. Можно добавить первый — рассказать, куда идти и как.
    </p>

    <template v-else>
      <ul class="grid grid-cols-1 gap-3 lg:grid-cols-2" data-test="routes-list">
        <li v-for="route in routes" :key="route.id" class="min-w-0">
          <RouteCard :route="route" :object-names="objectNames" />
        </li>
      </ul>

      <p v-if="error" class="text-sm text-red-600" data-test="routes-more-error">
        {{ error }}
      </p>

      <button
        v-if="remaining > 0"
        type="button"
        class="cursor-pointer self-center rounded-xl border border-border bg-field px-4 py-2 text-sm text-text transition-colors hover:border-primary disabled:cursor-not-allowed disabled:opacity-50"
        :disabled="isLoadingMore"
        data-test="routes-more"
        @click="load(true)"
      >
        {{ isLoadingMore ? 'Загружаем…' : `Показать ещё (${remaining})` }}
      </button>
    </template>
  </section>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'

import PersonPicker from '@/components/trips/PersonPicker.vue'
import {
  ROUTE_PACE_OPTIONS,
  ROUTE_SEASON_OPTIONS,
} from '@/types/routes'
import type { TripFilterPerson } from '@/types/trips'
import {
  TRACK_MOVEMENT_OPTIONS,
  type TrackMovementType,
} from '@/types/tracks'
import {
  activeRouteFilterCount,
  cloneRouteFilters,
  defaultRouteFilters,
  type RouteFilterState,
} from '@/utils/routes'

/**
 * Сворачиваемая панель фильтра «Маршрутов» (21.12.2026).
 *
 * Тип движения, число ходовых дней, темп, сезон и прошедшие люди — те же
 * параметры, что принимает `GET /api/routes`. Черновик живёт отдельно от
 * применённого фильтра: человек отмечает несколько полей и нажимает
 * «Применить», а не получает запрос на каждый клик.
 */
const props = defineProps<{ modelValue: RouteFilterState }>()

const emit = defineEmits<{
  (event: 'apply', value: RouteFilterState): void
}>()

const draft = ref<RouteFilterState>(cloneRouteFilters(props.modelValue))
const knownPeople = ref<Record<string, TripFilterPerson>>({})

const activeCount = computed(() => activeRouteFilterCount(props.modelValue))

watch(
  () => props.modelValue,
  (value) => {
    draft.value = cloneRouteFilters(value)
  },
  { deep: true },
)

function toggleMovement(type: TrackMovementType): void {
  draft.value.movementTypes = draft.value.movementTypes.includes(type)
    ? draft.value.movementTypes.filter((item) => item !== type)
    : [...draft.value.movementTypes, type]
}

function readDays(event: Event): number | null {
  const raw = (event.target as HTMLInputElement).value.trim()
  if (raw === '') return null

  const value = Number(raw)
  if (!Number.isInteger(value) || value < 1 || value > 365) return null
  return value
}

function rememberPerson(person: TripFilterPerson): void {
  knownPeople.value = { ...knownPeople.value, [person.id]: person }
}

function apply(): void {
  emit('apply', cloneRouteFilters(draft.value))
}

function reset(): void {
  draft.value = defaultRouteFilters()
  knownPeople.value = {}
  emit('apply', defaultRouteFilters())
}
</script>

<template>
  <details
    class="rounded-2xl border border-border bg-surface p-3"
    data-test="route-filter"
  >
    <summary
      class="flex cursor-pointer select-none flex-wrap items-center justify-between gap-2 text-sm font-semibold text-text"
      data-test="route-filter-toggle"
    >
      <span>Фильтр</span>
      <span
        v-if="activeCount > 0"
        class="rounded-full border border-border bg-field px-2 py-0.5 text-xs font-normal text-muted"
        data-test="route-filter-active"
      >
        выбрано: {{ activeCount }}
      </span>
    </summary>

    <form
      class="mt-3 flex flex-col gap-4 border-t border-border pt-3"
      data-test="route-filter-form"
      @submit.prevent="apply"
    >
      <fieldset class="flex min-w-0 flex-col gap-2">
        <legend class="text-xs font-medium text-muted">Тип движения</legend>
        <div class="flex flex-wrap gap-2">
          <label
            v-for="option in TRACK_MOVEMENT_OPTIONS"
            :key="option.value"
            class="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-border px-2.5 py-1 text-sm text-text"
          >
            <input
              type="checkbox"
              class="accent-primary"
              :checked="draft.movementTypes.includes(option.value)"
              :data-test="`route-filter-movement-${option.value}`"
              @change="toggleMovement(option.value)"
            />
            {{ option.label }}
          </label>
        </div>
      </fieldset>

      <fieldset class="flex min-w-0 flex-col gap-2">
        <legend class="text-xs font-medium text-muted">Число ходовых дней</legend>
        <div class="flex flex-wrap items-center gap-2">
          <label class="inline-flex items-center gap-1.5 text-sm text-muted">
            от
            <input
              type="number"
              min="1"
              max="365"
              inputmode="numeric"
              :value="draft.daysMin ?? ''"
              class="w-20 rounded-xl border border-border bg-field px-2 py-1.5 text-sm text-text focus:border-primary focus:outline-none"
              data-test="route-filter-days-min"
              @input="draft.daysMin = readDays($event)"
            />
          </label>
          <label class="inline-flex items-center gap-1.5 text-sm text-muted">
            до
            <input
              type="number"
              min="1"
              max="365"
              inputmode="numeric"
              :value="draft.daysMax ?? ''"
              class="w-20 rounded-xl border border-border bg-field px-2 py-1.5 text-sm text-text focus:border-primary focus:outline-none"
              data-test="route-filter-days-max"
              @input="draft.daysMax = readDays($event)"
            />
          </label>
        </div>
      </fieldset>

      <fieldset class="flex min-w-0 flex-col gap-2">
        <legend class="text-xs font-medium text-muted">Темп</legend>
        <div class="flex flex-wrap gap-2">
          <label
            v-for="option in ROUTE_PACE_OPTIONS"
            :key="option.value"
            class="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-border px-2.5 py-1 text-sm text-text"
          >
            <input
              v-model="draft.paces"
              type="checkbox"
              class="accent-primary"
              :value="option.value"
              :data-test="`route-filter-pace-${option.value}`"
            />
            {{ option.label }}
          </label>
        </div>
      </fieldset>

      <fieldset class="flex min-w-0 flex-col gap-2">
        <legend class="text-xs font-medium text-muted">Сезон</legend>
        <div class="flex flex-wrap gap-2">
          <label
            v-for="option in ROUTE_SEASON_OPTIONS"
            :key="option.value"
            class="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-border px-2.5 py-1 text-sm text-text"
          >
            <input
              v-model="draft.seasons"
              type="checkbox"
              class="accent-primary"
              :value="option.value"
              :data-test="`route-filter-season-${option.value}`"
            />
            {{ option.label }}
          </label>
        </div>
      </fieldset>

      <fieldset class="flex min-w-0 flex-col gap-2">
        <legend class="text-xs font-medium text-muted">Прошедшие люди</legend>
        <PersonPicker
          v-model="draft.visitedBy"
          :people="knownPeople"
          hint="Маршруты, которые прошёл хотя бы один из выбранных людей."
          @picked="rememberPerson"
        />
      </fieldset>

      <div class="flex flex-wrap items-center gap-2">
        <button
          type="submit"
          class="cursor-pointer rounded-xl bg-primary px-4 py-2 text-sm font-medium text-white transition-opacity hover:opacity-90"
          data-test="route-filter-apply"
        >
          Применить
        </button>
        <button
          type="button"
          class="cursor-pointer rounded-xl border border-border bg-surface px-4 py-2 text-sm text-text transition-colors hover:border-primary"
          data-test="route-filter-reset"
          @click="reset"
        >
          Сбросить
        </button>
      </div>
    </form>
  </details>
</template>

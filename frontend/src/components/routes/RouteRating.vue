<script setup lang="ts">
import { ref } from 'vue'

import { ApiError } from '@/api/errors'
import { clearRouteVote, setRouteVote } from '@/api/routes'
import type { RouteRatingDto } from '@/types/routes'
import { nextRouteVote, routeRatingText } from '@/utils/routes'

/**
 * Рейтинг маршрута (21.12.2026).
 *
 * Один голос на человека: повторный клик по уже выбранной кнопке снимает
 * голос, клик по противоположной — меняет его. Решение, какой голос станет
 * следующим, — чистая функция `nextRouteVote`, здесь только запрос и показ.
 */
const props = defineProps<{
  routeId: string
  rating: number
  myVote: 1 | -1 | null
}>()

const emit = defineEmits<{ (event: 'updated', value: RouteRatingDto): void }>()

const isSaving = ref(false)
const error = ref<string | null>(null)

async function vote(clicked: 1 | -1): Promise<void> {
  if (isSaving.value) return

  const next = nextRouteVote(props.myVote, clicked)
  isSaving.value = true
  error.value = null

  try {
    const result =
      next === null
        ? await clearRouteVote(props.routeId)
        : await setRouteVote(props.routeId, next)
    emit('updated', result)
  } catch (problem) {
    error.value =
      problem instanceof ApiError
        ? problem.message
        : 'Не удалось сохранить голос. Попробуй ещё раз.'
  } finally {
    isSaving.value = false
  }
}
</script>

<template>
  <section
    class="flex min-w-0 flex-col gap-2 rounded-2xl border border-border bg-surface p-4"
    data-test="route-rating"
  >
    <div class="flex flex-wrap items-center justify-between gap-3">
      <div class="flex items-center gap-2">
        <span class="text-sm text-muted">Рейтинг</span>
        <span
          class="text-xl font-semibold"
          :class="rating > 0 ? 'text-emerald-700' : rating < 0 ? 'text-red-700' : 'text-text'"
          data-test="route-rating-value"
        >
          {{ routeRatingText(rating) }}
        </span>
      </div>

      <div class="flex flex-wrap items-center gap-2">
        <button
          type="button"
          class="cursor-pointer rounded-xl border px-3 py-1.5 text-sm transition-colors disabled:cursor-not-allowed disabled:opacity-50"
          :class="
            myVote === 1
              ? 'border-emerald-600 bg-emerald-50 text-emerald-800'
              : 'border-border bg-surface text-text hover:border-emerald-600'
          "
          :disabled="isSaving"
          :aria-pressed="myVote === 1"
          aria-label="Нравится маршрут"
          data-test="route-vote-up"
          @click="vote(1)"
        >
          👍 Нравится
        </button>
        <button
          type="button"
          class="cursor-pointer rounded-xl border px-3 py-1.5 text-sm transition-colors disabled:cursor-not-allowed disabled:opacity-50"
          :class="
            myVote === -1
              ? 'border-red-600 bg-red-50 text-red-800'
              : 'border-border bg-surface text-text hover:border-red-600'
          "
          :disabled="isSaving"
          :aria-pressed="myVote === -1"
          aria-label="Не нравится маршрут"
          data-test="route-vote-down"
          @click="vote(-1)"
        >
          👎 Не нравится
        </button>
      </div>
    </div>

    <p class="text-xs text-muted">
      Один голос на человека; повторный клик по выбранной кнопке снимает его.
    </p>

    <p v-if="error" class="text-sm text-red-600" data-test="route-rating-error">
      {{ error }}
    </p>
  </section>
</template>

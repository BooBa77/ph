<script setup lang="ts">
import { ref } from 'vue'

import { ApiError } from '@/api/errors'
import { clearRouteVote, setRouteVote } from '@/api/routes'
import type { RouteRatingDto } from '@/types/routes'
import { nextRouteVote } from '@/utils/routes'

/**
 * Рейтинг описания маршрута (21.12.2026; замечания владельца — в тот же
 * день).
 *
 * Это оценка **оформления маршрута**, а не самого похода и не человека:
 * поэтому секция стоит в самом низу карточки и объясняет, что именно
 * оценивают (треки, заполненные поля, описание, отсутствие дублей).
 *
 * Один голос на человека: повторный клик по уже выбранной кнопке снимает
 * голос, клик по противоположной — меняет его. Состояние своего голоса
 * видно самой кнопкой (залита цветом и с галочкой), а не числом «+1»;
 * рядом показаны счётчики лайков и дизлайков. Автор свой маршрут не
 * оценивает — кнопок у него нет, это сказано текстом.
 */
const props = defineProps<{
  routeId: string
  likes: number
  dislikes: number
  myVote: 1 | -1 | null
  canVote: boolean
}>()

const emit = defineEmits<{ (event: 'updated', value: RouteRatingDto): void }>()

const isSaving = ref(false)
const error = ref<string | null>(null)

async function vote(clicked: 1 | -1): Promise<void> {
  if (isSaving.value || !props.canVote) return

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
    class="flex min-w-0 flex-col gap-3 rounded-2xl border border-border bg-surface p-4"
    data-test="route-rating"
  >
    <div class="flex min-w-0 flex-col gap-1">
      <h2 class="text-base font-semibold text-text">
        Оцените корректность оформления маршрута
      </h2>
      <p class="text-sm text-muted" data-test="route-rating-hint">
        Он должен иметь треки, заполненные поля, описание, и главное — не
        дублировать уже имеющиеся.
      </p>
    </div>

    <div class="flex flex-wrap items-center gap-3">
      <span
        class="inline-flex items-center gap-1.5 rounded-full border border-emerald-600/40 bg-emerald-50 px-2.5 py-1 text-sm text-emerald-800"
        data-test="route-rating-likes"
      >
        <span aria-hidden="true">👍</span>
        {{ likes }}
      </span>
      <span
        class="inline-flex items-center gap-1.5 rounded-full border border-red-600/40 bg-red-50 px-2.5 py-1 text-sm text-red-800"
        data-test="route-rating-dislikes"
      >
        <span aria-hidden="true">👎</span>
        {{ dislikes }}
      </span>
    </div>

    <p
      v-if="!canVote"
      class="text-sm text-muted"
      data-test="route-rating-author-note"
    >
      Это ваш маршрут — оценивать собственное оформление нельзя.
    </p>

    <div v-else class="flex flex-wrap items-center gap-2">
      <button
        type="button"
        class="inline-flex cursor-pointer items-center gap-2 rounded-xl border px-3 py-2 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50"
        :class="
          myVote === 1
            ? 'border-emerald-700 bg-emerald-600 text-white'
            : 'border-border bg-surface text-text hover:border-emerald-600'
        "
        :disabled="isSaving"
        :aria-pressed="myVote === 1"
        aria-label="Нравится оформление маршрута"
        data-test="route-vote-up"
        @click="vote(1)"
      >
        <span aria-hidden="true">👍</span>
        <span>Лайк</span>
        <span v-if="myVote === 1" aria-hidden="true">✓</span>
      </button>
      <button
        type="button"
        class="inline-flex cursor-pointer items-center gap-2 rounded-xl border px-3 py-2 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50"
        :class="
          myVote === -1
            ? 'border-red-700 bg-red-600 text-white'
            : 'border-border bg-surface text-text hover:border-red-600'
        "
        :disabled="isSaving"
        :aria-pressed="myVote === -1"
        aria-label="Не нравится оформление маршрута"
        data-test="route-vote-down"
        @click="vote(-1)"
      >
        <span aria-hidden="true">👎</span>
        <span>Дизлайк</span>
        <span v-if="myVote === -1" aria-hidden="true">✓</span>
      </button>
    </div>

    <p v-if="canVote" class="text-xs text-muted">
      Один голос на человека; повторный клик по выбранной кнопке снимает его.
    </p>

    <p v-if="error" class="text-sm text-red-600" data-test="route-rating-error">
      {{ error }}
    </p>
  </section>
</template>

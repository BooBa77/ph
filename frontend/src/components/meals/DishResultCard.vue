<script setup lang="ts">
import { computed } from 'vue'
import { RouterLink } from 'vue-router'

import {
  formatProductAmount,
  type Dish,
  type DishAuthor,
} from '@/types/meals'
import { formatWeight } from '@/utils/gearWeight'

/**
 * Карточка чужого рецепта — в поиске и в опубликованной книге человека.
 *
 * Компактно: название, автор, состав, вес, заметка, рейтинг и кнопка «Взять
 * рецепт себе». Копия не уникальна: кнопка после нажатия остаётся, взять
 * рецепт можно сколько угодно раз.
 *
 * **Дизлайк — переключатель с числом.** В поиске он есть, в чужой книге —
 * нет: там карточка только читается. Правило «своих рецептов в поиске нет»
 * держит сервер, клиент его не повторяет.
 */
const props = withDefaults(
  defineProps<{
    dish: Dish
    /** Автор рецепта; в чужой книге он известен из заголовка страницы. */
    author?: DishAuthor | null
    /** Показывать дизлайк: только в поиске. */
    showDislike?: boolean
    /** Идёт запрос копии или дизлайка. */
    busy?: boolean
    /** Свою книгу не копируют: сервер отвечает 400 «своё блюдо». */
    canCopy?: boolean
  }>(),
  { author: null, showDislike: false, busy: false, canCopy: true },
)

const emit = defineEmits<{
  copy: []
  dislike: []
}>()

/** Подпись «2 бан. · 680 г» — количество с единицей и вес строки. */
const ingredients = computed(() =>
  props.dish.ingredients.map((row) => ({
    id: row.id,
    text: `${row.product.name} — ${formatProductAmount(row.amount, row.product.unit)}`,
    // Для граммов вес строки — это и есть количество: второй раз не пишем.
    grams: row.product.unit === 'g' ? null : formatWeight(row.grams),
    isMeat: row.isMeat,
  })),
)
</script>

<template>
  <article
    class="flex min-w-0 flex-col gap-2 rounded-xl border border-border bg-surface p-3"
    data-test="dish-result"
  >
    <div class="flex flex-wrap items-start justify-between gap-2">
      <div class="min-w-0">
        <h4 class="break-words text-base font-medium text-text" data-test="dish-result-title">
          {{ dish.title }}
        </h4>

        <p v-if="author" class="text-xs text-muted">
          <RouterLink
            :to="{ name: 'person-dishes', params: { id: author.id } }"
            class="text-muted underline transition-colors hover:text-text"
            data-test="dish-result-author"
          >
            {{ author.displayName }}
          </RouterLink>
        </p>
      </div>

      <div class="flex shrink-0 items-center gap-2">
        <span class="text-xs text-muted" data-test="dish-result-weight">
          {{ formatWeight(dish.totalGrams) }}
        </span>

        <span v-if="dish.isPublished" class="text-xs text-muted" data-test="dish-result-rating">
          ★ {{ dish.rating }}
        </span>

        <button
          v-if="showDislike"
          type="button"
          :disabled="busy"
          class="cursor-pointer rounded-xl border px-2 py-1 text-xs transition-colors disabled:opacity-50"
          :class="
            dish.isDisliked
              ? 'border-red-600 text-red-600'
              : 'border-border text-muted hover:border-red-600 hover:text-red-600'
          "
          :aria-pressed="dish.isDisliked"
          :aria-label="
            dish.isDisliked ? 'Убрать дизлайк с рецепта' : 'Поставить дизлайк рецепту'
          "
          data-test="dish-result-dislike"
          @click="emit('dislike')"
        >
          👎 {{ dish.rating }}
        </button>
      </div>
    </div>

    <ul v-if="ingredients.length > 0" class="flex flex-wrap gap-x-3 gap-y-1">
      <li
        v-for="row in ingredients"
        :key="row.id"
        class="text-xs text-muted"
        data-test="dish-result-ingredient"
      >
        <span class="break-words text-text">{{ row.text }}</span>
        <span v-if="row.grams" class="text-muted">· {{ row.grams }}</span>
        <span v-if="row.isMeat" class="ml-1 text-muted" data-test="dish-result-meat">(мясное)</span>
      </li>
    </ul>
    <p v-else class="text-xs text-muted" data-test="dish-result-ingredients-empty">
      Состав не указан.
    </p>

    <p v-if="dish.note" class="text-sm text-text" data-test="dish-result-note">
      {{ dish.note }}
    </p>

    <div v-if="canCopy" class="flex items-center justify-end">
      <button
        type="button"
        :disabled="busy"
        class="cursor-pointer rounded-xl border border-primary bg-primary px-3 py-1.5 text-sm font-medium text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
        data-test="dish-result-copy"
        @click="emit('copy')"
      >
        Взять рецепт себе
      </button>
    </div>
  </article>
</template>

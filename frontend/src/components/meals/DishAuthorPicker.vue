<script setup lang="ts">
import { onUnmounted, ref, watch } from 'vue'

import { searchUsers, type UserSearchResult } from '@/api/users'
import type { DishAuthor } from '@/types/meals'

/**
 * «Не рассматривать рецепты от» — выбор людей с поиском.
 *
 * Поиск людей тот же, что в «Контактах» (`GET /api/users?search=`): меньше
 * двух символов не ходит на сервер, пауза 300 мс, потому что на каждую букву
 * запрос не нужен. Себя сервер из выдачи убирает сам.
 *
 * Выбранные люди показываются чипами: список исключений должен быть виден
 * целиком, иначе непонятно, почему рецепт не находится.
 */
const props = withDefaults(
  defineProps<{
    modelValue: readonly DishAuthor[]
  }>(),
  { modelValue: () => [] },
)

const emit = defineEmits<{
  'update:modelValue': [authors: DishAuthor[]]
}>()

/** Минимум для поиска: та же граница, что у сервера. */
const MIN_SEARCH_LENGTH = 2
const SEARCH_DELAY_MS = 300

const query = ref('')
const options = ref<UserSearchResult[]>([])
const isLoading = ref(false)
const error = ref<string | null>(null)

let searchTimer: ReturnType<typeof setTimeout> | undefined

async function search(): Promise<void> {
  const text = query.value.trim()

  if (text.length < MIN_SEARCH_LENGTH) {
    options.value = []
    error.value = null
    return
  }

  isLoading.value = true
  error.value = null

  try {
    options.value = await searchUsers(text)
  } catch {
    options.value = []
    error.value = 'Не удалось найти людей'
  } finally {
    isLoading.value = false
  }
}

watch(query, () => {
  if (searchTimer) clearTimeout(searchTimer)
  searchTimer = setTimeout(search, SEARCH_DELAY_MS)
})

onUnmounted(() => {
  if (searchTimer) clearTimeout(searchTimer)
})

function choose(person: UserSearchResult): void {
  if (!props.modelValue.some((row) => row.id === person.id)) {
    emit('update:modelValue', [
      ...props.modelValue,
      { id: person.id, displayName: person.displayName, avatarUrl: person.avatarUrl },
    ])
  }

  query.value = ''
  options.value = []
}

function remove(person: DishAuthor): void {
  emit(
    'update:modelValue',
    props.modelValue.filter((row) => row.id !== person.id),
  )
}
</script>

<template>
  <div class="flex min-w-0 flex-col gap-1">
    <span class="text-xs text-muted">Не рассматривать рецепты от</span>

    <input
      v-model="query"
      type="search"
      placeholder="Имя человека, не меньше двух букв"
      class="w-full rounded-xl border border-border bg-field px-3 py-1.5 text-sm text-text transition-colors focus:border-primary focus:outline-none"
      data-test="author-search"
    />

    <p v-if="error" class="text-xs text-red-600">{{ error }}</p>

    <ul
      v-else-if="isLoading || options.length > 0"
      class="max-h-40 overflow-y-auto rounded-xl border border-border"
      data-test="author-options"
    >
      <li v-if="isLoading" class="px-3 py-1.5 text-xs text-muted">Ищем…</li>
      <li v-for="person in options" v-else :key="person.id">
        <button
          type="button"
          class="w-full cursor-pointer px-3 py-1.5 text-left text-sm text-text transition-colors hover:bg-bg"
          data-test="author-option"
          @click="choose(person)"
        >
          {{ person.displayName }}
        </button>
      </li>
    </ul>

    <ul v-if="modelValue.length > 0" class="flex flex-wrap gap-1" data-test="author-chips">
      <li
        v-for="person in modelValue"
        :key="person.id"
        class="flex items-center gap-1 rounded-full border border-border bg-base px-2 py-0.5 text-xs text-text"
        data-test="author-chip"
      >
        <span class="min-w-0 break-words">{{ person.displayName }}</span>
        <button
          type="button"
          class="cursor-pointer text-muted transition-colors hover:text-text"
          :aria-label="`Снова показывать рецепты «${person.displayName}»`"
          data-test="author-chip-remove"
          @click="remove(person)"
        >
          ✕
        </button>
      </li>
    </ul>
  </div>
</template>

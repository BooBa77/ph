<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue'

import { searchUsers, type UserSearchResult } from '@/api/users'
import type { TripFilterPerson } from '@/types/trips'

/**
 * Выбор людей для шаблона фильтра (28.11.2026).
 *
 * Ищет только реальные аккаунты (`GET /users?search=`): людей без
 * аккаунта выбрать нельзя — в чужом походе такой человек не опознаётся,
 * он принадлежит своему создателю. Поиск с двух символов, с задержкой:
 * поле не должно дёргать сервер на каждую букву.
 *
 * Имена уже выбранных людей приходят из шаблона (сервер отдаёт их вместе
 * с id), а у добавленных сейчас — из результата поиска. Поэтому компонент
 * не ходит за профилем каждого чипса.
 */
const props = defineProps<{
  /** Подпись поля; в секциях редактора её заменяет заголовок `<summary>`. */
  label?: string
  hint?: string
  modelValue: string[]
  people: Record<string, TripFilterPerson>
}>()

const emit = defineEmits<{
  (event: 'update:modelValue', value: string[]): void
  (event: 'picked', person: TripFilterPerson): void
}>()

const search = ref('')
const results = ref<UserSearchResult[]>([])
const searching = ref(false)
const failed = ref(false)

let timer: ReturnType<typeof setTimeout> | null = null

watch(search, (text) => {
  if (timer) clearTimeout(timer)

  const query = text.trim()
  if (query.length < 2) {
    results.value = []
    failed.value = false
    return
  }

  timer = setTimeout(async () => {
    searching.value = true
    failed.value = false

    try {
      results.value = (await searchUsers(query)).filter(
        (user) => !props.modelValue.includes(user.id),
      )
    } catch {
      results.value = []
      failed.value = true
    } finally {
      searching.value = false
    }
  }, 300)
})

onBeforeUnmount(() => {
  if (timer) clearTimeout(timer)
})

function add(user: UserSearchResult): void {
  emit('picked', {
    id: user.id,
    displayName: user.displayName,
    avatarUrl: user.avatarUrl,
  })
  emit('update:modelValue', [...props.modelValue, user.id])
  search.value = ''
  results.value = []
}

function remove(id: string): void {
  emit(
    'update:modelValue',
    props.modelValue.filter((item) => item !== id),
  )
}

function personName(id: string): string {
  return props.people[id]?.displayName ?? 'Человек'
}
</script>

<template>
  <div class="flex flex-col gap-2">
    <span v-if="label" class="text-sm text-muted">{{ label }}</span>

    <p v-if="hint" class="text-xs text-muted">{{ hint }}</p>

    <ul v-if="modelValue.length > 0" class="flex flex-wrap gap-2" data-test="person-chips">
      <li
        v-for="id in modelValue"
        :key="id"
        class="flex items-center gap-1 rounded-full border border-border bg-field px-2 py-1 text-sm text-text"
      >
        <img
          v-if="people[id]?.avatarUrl"
          :src="people[id].avatarUrl ?? ''"
          alt=""
          class="h-5 w-5 rounded-full object-cover"
        />
        <span>{{ personName(id) }}</span>
        <button
          type="button"
          class="cursor-pointer border-0 bg-transparent px-1 text-muted hover:text-text"
          :aria-label="`Убрать ${personName(id)}`"
          data-test="person-remove"
          @click="remove(id)"
        >
          ×
        </button>
      </li>
    </ul>

    <input
      v-model="search"
      type="search"
      placeholder="Найти человека по имени"
      class="rounded-xl border border-border bg-field px-3 py-2 text-base text-text transition-colors hover:border-primary focus:border-primary focus:outline-none"
      data-test="person-search"
    />

    <p v-if="searching" class="text-xs text-muted">Ищем…</p>
    <p v-else-if="failed" class="text-xs text-muted">Не удалось найти людей</p>

    <ul v-if="results.length > 0" class="flex flex-col gap-1" data-test="person-results">
      <li v-for="user in results" :key="user.id">
        <button
          type="button"
          class="flex w-full cursor-pointer items-center gap-2 rounded-xl border border-border bg-surface px-3 py-2 text-left text-sm text-text transition-colors hover:border-primary"
          data-test="person-option"
          @click="add(user)"
        >
          <img
            v-if="user.avatarUrl"
            :src="user.avatarUrl"
            alt=""
            class="h-6 w-6 rounded-full object-cover"
          />
          <span>{{ user.displayName }}</span>
        </button>
      </li>
    </ul>
  </div>
</template>

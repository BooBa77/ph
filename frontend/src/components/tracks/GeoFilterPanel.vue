<script setup lang="ts">
import { computed, ref, watch } from 'vue'

import { searchUsers, type UserSearchResult } from '@/api/users'
import type { GeoType } from '@/types/geo'

/**
 * Скрываемый фильтр «Троп» (16.12.2026).
 *
 * Три блока:
 * 1) линейные типы (без подписи);
 * 2) точечные типы (без подписи);
 * 3) отдельно скрываемый «опубликовано» — кнопка «Мною» и выбор
 *    пользователей (мультивыбор через существующий поиск людей).
 *
 * Главное правило: пустой набор в любом блоке — ANY (все типы / все
 * авторы). Поэтому «снять всё» не значит «ничего не показывать».
 * Компонент один на обычный и полноэкранный режим страницы.
 */
const props = withDefaults(
  defineProps<{
    types: GeoType[]
    /** Выбранные коды типов; пусто — все типы. */
    modelValue: string[]
    /** Выбранные id авторов; пусто — все авторы. */
    authors?: string[]
    currentUser?: { id: string; displayName: string } | null
  }>(),
  { authors: () => [], currentUser: null },
)

const emit = defineEmits<{
  (event: 'update:modelValue', value: string[]): void
  (event: 'update:authors', value: string[]): void
}>()

const lineTypes = computed(() =>
  props.types.filter((type) => type.geometryKind === 'line'),
)
const pointTypes = computed(() =>
  props.types.filter((type) => type.geometryKind === 'point'),
)

/** Секция фильтра целиком скрывается/раскрывается. */
const open = ref(true)
/** Третий блок «опубликовано» скрывается отдельно. */
const publishedOpen = ref(false)

const search = ref('')
const searching = ref(false)
const searchError = ref<string | null>(null)
const results = ref<UserSearchResult[]>([])

/** Имена выбранных авторов: «Мною» и результаты поиска. */
const knownUsers = ref<Record<string, string>>({})
let searchSeq = 0

watch(
  () => props.currentUser,
  (user) => {
    if (user) knownUsers.value = { ...knownUsers.value, [user.id]: user.displayName }
  },
  { immediate: true },
)

function toggleType(code: string): void {
  const next = props.modelValue.includes(code)
    ? props.modelValue.filter((item) => item !== code)
    : [...props.modelValue, code]
  emit('update:modelValue', next)
}

function addAuthor(id: string, name: string): void {
  knownUsers.value = { ...knownUsers.value, [id]: name }
  if (props.authors.includes(id)) return
  emit('update:authors', [...props.authors, id])
}

function removeAuthor(id: string): void {
  emit(
    'update:authors',
    props.authors.filter((item) => item !== id),
  )
}

function toggleMine(): void {
  if (!props.currentUser) return
  const id = props.currentUser.id
  if (props.authors.includes(id)) removeAuthor(id)
  else addAuthor(id, props.currentUser.displayName)
}

/** Выбрать пользователя из результатов поиска. */
function pickUser(user: UserSearchResult): void {
  addAuthor(user.id, user.displayName)
  results.value = []
  search.value = ''
}

async function runSearch(): Promise<void> {
  const query = search.value.trim()
  const seq = ++searchSeq
  searchError.value = null
  if (query.length < 2) {
    results.value = []
    searching.value = false
    return
  }
  searching.value = true
  try {
    const found = await searchUsers(query)
    if (seq !== searchSeq) return
    results.value = found
  } catch (error) {
    if (seq !== searchSeq) return
    results.value = []
    searchError.value =
      error instanceof Error ? error.message : 'Не удалось найти людей'
  } finally {
    if (seq === searchSeq) searching.value = false
  }
}

const selectedAuthorNames = computed(() =>
  props.authors.map((id) => ({
    id,
    name: knownUsers.value[id] ?? id,
  })),
)

const mineSelected = computed(
  () =>
    props.currentUser !== null && props.authors.includes(props.currentUser.id),
)
</script>

<template>
  <section
    class="rounded-2xl border border-border bg-surface p-3"
    data-test="geo-filter"
  >
    <div class="flex flex-wrap items-center justify-between gap-2">
      <button
        type="button"
        class="inline-flex cursor-pointer items-center gap-1.5 text-sm font-semibold text-text"
        :aria-expanded="open"
        data-test="geo-filter-toggle"
        @click="open = !open"
      >
        <span>Фильтр</span>
        <span class="text-xs text-muted">{{ open ? '▾' : '▸' }}</span>
      </button>
      <span class="text-xs text-muted" data-test="geo-filter-any">
        {{
          modelValue.length === 0 && authors.length === 0
            ? 'Ничего не выбрано — показываем всё'
            : 'Отмеченное сужает показ'
        }}
      </span>
    </div>

    <div v-if="open" class="mt-3 flex flex-col gap-3" data-test="geo-types">
      <!-- 1. Линейные типы, без подписи. -->
      <fieldset
        v-if="lineTypes.length > 0"
        class="flex flex-wrap items-center gap-2"
        data-test="geo-filter-line"
      >
        <legend class="sr-only">Линейные типы</legend>
        <label
          v-for="type in lineTypes"
          :key="type.code"
          class="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-border px-2.5 py-1 text-sm text-text"
        >
          <input
            type="checkbox"
            :checked="modelValue.includes(type.code)"
            class="accent-primary"
            :value="type.code"
            data-test="geo-type"
            @change="toggleType(type.code)"
          />
          <span
            class="inline-block h-2.5 w-2.5 rounded-full"
            :style="{ backgroundColor: type.color }"
          />
          <span>{{ type.name }}</span>
        </label>
      </fieldset>

      <!-- 2. Точечные типы, без подписи. -->
      <fieldset
        v-if="pointTypes.length > 0"
        class="flex flex-wrap items-center gap-2"
        data-test="geo-filter-point"
      >
        <legend class="sr-only">Точечные типы</legend>
        <label
          v-for="type in pointTypes"
          :key="type.code"
          class="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-border px-2.5 py-1 text-sm text-text"
        >
          <input
            type="checkbox"
            :checked="modelValue.includes(type.code)"
            class="accent-primary"
            :value="type.code"
            data-test="geo-type"
            @change="toggleType(type.code)"
          />
          <span
            class="inline-block h-2.5 w-2.5 rounded-full"
            :style="{ backgroundColor: type.color }"
          />
          <span>{{ type.name }}</span>
        </label>
      </fieldset>

      <!-- 3. «Опубликовано»: кнопка «Мною» и выбор пользователей. -->
      <details
        :open="publishedOpen"
        class="rounded-xl border border-border bg-bg/40 p-2"
        data-test="geo-filter-published"
        @toggle="publishedOpen = ($event.target as HTMLDetailsElement).open"
      >
        <summary
          class="cursor-pointer select-none text-sm text-muted"
          data-test="geo-filter-published-toggle"
        >
          опубликовано
        </summary>
        <div class="mt-2 flex flex-col gap-2">
          <div class="flex flex-wrap items-center gap-2">
            <button
              v-if="currentUser"
              type="button"
              class="cursor-pointer rounded-xl border px-3 py-1.5 text-sm font-medium transition-colors"
              :class="
                mineSelected
                  ? 'border-primary bg-primary text-white'
                  : 'border-primary text-primary hover:bg-primary/5'
              "
              :aria-pressed="mineSelected"
              data-test="geo-filter-mine"
              @click="toggleMine"
            >
              Мною
            </button>
            <span v-if="authors.length === 0" class="text-xs text-muted">
              Авторы не выбраны — показываем всех
            </span>
          </div>

          <div
            v-if="selectedAuthorNames.length > 0"
            class="flex flex-wrap gap-1.5"
            data-test="geo-filter-authors-selected"
          >
            <span
              v-for="author in selectedAuthorNames"
              :key="author.id"
              class="inline-flex items-center gap-1 rounded-full border border-border bg-surface px-2 py-0.5 text-xs text-text"
              data-test="geo-filter-author-chip"
            >
              {{ author.name }}
              <button
                type="button"
                class="cursor-pointer text-muted hover:text-danger"
                :aria-label="`Убрать автора ${author.name}`"
                :data-test="`geo-filter-author-remove-${author.id}`"
                @click="removeAuthor(author.id)"
              >
                ×
              </button>
            </span>
          </div>

          <label class="flex flex-col gap-1 text-xs text-muted">
            Найти пользователя
            <input
              v-model="search"
              type="search"
              placeholder="Имя (не короче двух букв)"
              class="rounded-xl border border-border bg-field px-3 py-2 text-sm text-text outline-none focus:border-primary"
              data-test="geo-filter-user-search"
              @input="runSearch"
            />
          </label>
          <p
            v-if="searching"
            class="text-xs text-muted"
            data-test="geo-filter-user-search-loading"
          >
            Ищу…
          </p>
          <p
            v-if="searchError"
            class="text-xs text-danger"
            data-test="geo-filter-user-search-error"
          >
            {{ searchError }}
          </p>
          <ul
            v-if="results.length > 0"
            class="flex flex-col gap-1"
            data-test="geo-filter-user-results"
          >
            <li v-for="user in results" :key="user.id">
              <button
                type="button"
                class="flex w-full cursor-pointer items-center justify-between rounded-lg border border-border px-2 py-1 text-left text-sm text-text hover:bg-primary/5"
                :data-test="`geo-filter-user-result-${user.id}`"
                @click="pickUser(user)"
              >
                <span>{{ user.displayName }}</span>
                <span v-if="authors.includes(user.id)" class="text-xs text-muted">
                  уже выбран
                </span>
              </button>
            </li>
          </ul>
        </div>
      </details>
    </div>
  </section>
</template>

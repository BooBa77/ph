<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'

import { copyDish, dislikeDish, searchDishes, undislikeDish } from '@/api/meals'
import { ApiError } from '@/api/errors'
import DishAuthorPicker from '@/components/meals/DishAuthorPicker.vue'
import DishResultCard from '@/components/meals/DishResultCard.vue'
import ProductChipsPicker from '@/components/meals/ProductChipsPicker.vue'
import { useAuthStore } from '@/stores/auth'
import {
  DISH_SORTS,
  DISH_SORT_LABELS,
  DISH_TEMPLATE_LABELS,
  PUBLISHABLE_DISH_TEMPLATES,
  type DishAuthor,
  type DishSearchItem,
  type DishSort,
  type Product,
} from '@/types/meals'

/**
 * Поиск рецептов по опубликованным книгам (14.12.2026).
 *
 * **Своих рецептов здесь нет** — их убирает сервер: искать то, что уже лежит
 * в своей книге, нечего. Зато чужие рецепты можно брать себе копией сколько
 * угодно раз: копия своя, оригинал не меняется.
 *
 * **Фильтры — по смыслу похода.** Системные группы, мясное, «содержат
 * продукты»/«не содержат продукты», исключение авторов, название подстрокой,
 * сортировка по дате или популярности. По умолчанию выбраны четыре
 * публикуемых группы; у вегетарианца мясные блюда не предлагаются.
 *
 * **Порциями по 20.** «Показать ещё» дозагружает следующую страницу:
 * один длинный список на телефоне не листается, а сервер не отдаёт всё
 * разом.
 *
 * Экран перегружен не был бы, но фильтров много: на 390 они идут в одну
 * колонку, на 1440 — в две. Карточка результата компактная и без своей
 * рамки-формы: название, автор, состав строкой, вес, заметка, рейтинг
 * и кнопки.
 */
const PAGE_SIZE = 20
const TITLE_DELAY_MS = 300
const TOAST_DELAY_MS = 2000

const auth = useAuthStore()

/** Вегетарианцу мясные блюда по умолчанию не предлагаем (14.12.2026). */
const isVegetarian = computed(() => auth.user?.isVegetarian === true)

const selectedGroups = ref<string[]>([...PUBLISHABLE_DISH_TEMPLATES])
const includeMeat = ref(auth.user?.isVegetarian !== true)
const includeProducts = ref<Product[]>([])
const excludeProducts = ref<Product[]>([])
const excludedAuthors = ref<DishAuthor[]>([])
const titleQuery = ref('')
const sort = ref<DishSort>('date')

const items = ref<DishSearchItem[]>([])
const total = ref(0)
const offset = ref(0)
const isLoading = ref(false)
const isLoadingMore = ref(false)
const error = ref<string | null>(null)

/** Что сейчас в полёте: id рецепта — копия или дизлайк. */
const busyId = ref<string | null>(null)

/** Тост «Скопировано»: живёт пару секунд и гаснет сам. */
const toast = ref<string | null>(null)
let toastTimer: ReturnType<typeof setTimeout> | undefined
let titleTimer: ReturnType<typeof setTimeout> | undefined

/**
 * Номер последнего запроса.
 *
 * Фильтры меняются быстрее, чем отвечает сеть: пока летит старый запрос,
 * человек уже снял группу. Ответ старого запроса не должен затереть новую
 * выдачу — применяем только ответ с актуальным номером.
 */
let requestId = 0

function messageOf(cause: unknown, fallback: string): string {
  return cause instanceof ApiError ? cause.message : fallback
}

/** Показать короткий тост и погасить его через пару секунд. */
function showToast(text: string): void {
  toast.value = text
  if (toastTimer) clearTimeout(toastTimer)
  toastTimer = setTimeout(() => {
    toast.value = null
  }, TOAST_DELAY_MS)
}

/**
 * Запрос выдачи.
 *
 * `reset` — новый поиск с нуля (фильтры поменялись); иначе дозагрузка
 * следующей страницы. Ответ сервера и есть источник правды о `total`.
 */
async function search(reset = true): Promise<void> {
  const id = ++requestId

  if (titleTimer) clearTimeout(titleTimer)

  const nextOffset = reset ? 0 : offset.value

  if (reset) {
    isLoading.value = true
    isLoadingMore.value = false
    items.value = []
    offset.value = 0
  } else {
    isLoadingMore.value = true
  }

  error.value = null

  try {
    const result = await searchDishes({
      groups: selectedGroups.value,
      meat: includeMeat.value,
      include: includeProducts.value.map((product) => product.id),
      exclude: excludeProducts.value.map((product) => product.id),
      authors: excludedAuthors.value.map((author) => author.id),
      q: titleQuery.value,
      sort: sort.value,
      limit: PAGE_SIZE,
      offset: nextOffset,
    })

    // Пока летел запрос, фильтры могли поменяться: чужой ответ не применяем.
    if (id !== requestId) return

    items.value = reset ? result.dishes : [...items.value, ...result.dishes]
    total.value = result.total
    offset.value = result.offset + result.dishes.length
  } catch (cause) {
    if (id !== requestId) return

    error.value = messageOf(cause, 'Не удалось найти рецепты.')
  } finally {
    if (id === requestId) {
      isLoading.value = false
      isLoadingMore.value = false
    }
  }
}

function loadMore(): void {
  if (items.value.length >= total.value) return
  void search(false)
}

function toggleGroup(code: string, event?: Event): void {
  if (selectedGroups.value.includes(code)) {
    // Хотя бы одна группа должна остаться: пустой список сервер читает
    // как «четыре по умолчанию», и снятая последняя галочка выглядела бы
    // как «ничего не изменилось».
    if (selectedGroups.value.length === 1) {
      const input = event?.target as HTMLInputElement | undefined
      if (input) input.checked = true
      return
    }

    selectedGroups.value = selectedGroups.value.filter((row) => row !== code)
  } else {
    selectedGroups.value = [...selectedGroups.value, code]
  }

  void search()
}

function setIncludeProducts(products: Product[]): void {
  includeProducts.value = products
  void search()
}

function setExcludeProducts(products: Product[]): void {
  excludeProducts.value = products
  void search()
}

function setAuthors(authors: DishAuthor[]): void {
  excludedAuthors.value = authors
  void search()
}

function setSort(event: Event): void {
  sort.value = (event.target as HTMLSelectElement).value as DishSort
  void search()
}

watch(titleQuery, () => {
  if (titleTimer) clearTimeout(titleTimer)
  titleTimer = setTimeout(() => {
    void search()
  }, TITLE_DELAY_MS)
})

onUnmounted(() => {
  if (titleTimer) clearTimeout(titleTimer)
  if (toastTimer) clearTimeout(toastTimer)
})

/** Взять рецепт себе: копия не уникальна, кнопка остаётся на месте. */
async function copy(item: DishSearchItem): Promise<void> {
  busyId.value = item.id
  error.value = null

  try {
    await copyDish(item.id)

    // Первая копия увеличивает рейтинг: `downloaded_by` хранит одного
    // человека один раз, повторные копии число не меняют.
    if (!item.isDownloaded) {
      item.isDownloaded = true
      item.rating += 1
    }

    showToast('Скопировано')
  } catch (cause) {
    error.value = messageOf(cause, 'Не удалось взять рецепт.')
  } finally {
    busyId.value = null
  }
}

/** Дизлайк — переключатель: ответ сервера и есть новый рейтинг. */
async function toggleDislike(item: DishSearchItem): Promise<void> {
  busyId.value = item.id
  error.value = null

  try {
    const result = item.isDisliked ? await undislikeDish(item.id) : await dislikeDish(item.id)
    item.rating = result.rating
    item.isDisliked = result.isDisliked
  } catch (cause) {
    error.value = messageOf(cause, 'Не удалось изменить оценку.')
  } finally {
    busyId.value = null
  }
}

onMounted(() => {
  void search()
})
</script>

<template>
  <section class="min-w-0" data-test="meals-search">
    <RouterLink
      :to="{ name: 'profile-meals' }"
      class="mb-3 inline-block text-sm text-muted underline transition-colors hover:text-text"
      data-test="meals-search-back"
    >
      ← Кулинарная книга
    </RouterLink>

    <h2 class="text-xl font-semibold text-text">Поиск рецептов</h2>
    <p class="mt-1 text-sm text-muted">
      Опубликованные рецепты других походников. Свои здесь не показываются, а чужие можно
      взять себе копией — оригинал от этого не меняется.
    </p>

    <p v-if="error" class="mt-3 text-sm text-red-600" data-test="meals-search-error">
      {{ error }}
    </p>

    <!-- Фильтры -->
    <section class="mt-4 rounded-xl border border-border bg-surface p-3" data-test="meals-search-filters">
      <h3 class="mb-2 text-sm font-medium text-text">Фильтры</h3>

      <div class="grid gap-3 sm:grid-cols-2">
        <fieldset class="min-w-0">
          <legend class="mb-1 text-xs text-muted">Группы рецептов</legend>
          <div class="flex flex-wrap gap-x-3 gap-y-1">
            <label
              v-for="code in PUBLISHABLE_DISH_TEMPLATES"
              :key="code"
              class="flex items-center gap-1.5 text-sm text-text"
            >
              <input
                type="checkbox"
                :checked="selectedGroups.includes(code)"
                class="h-4 w-4 cursor-pointer accent-[var(--theme-primary)]"
                :data-test="`meals-search-group-${code}`"
                @change="toggleGroup(code, $event)"
              />
              {{ DISH_TEMPLATE_LABELS[code] }}
            </label>
          </div>
        </fieldset>

        <div class="flex min-w-0 flex-col gap-1">
          <label class="flex items-center gap-1.5 text-sm text-text">
            <input
              v-model="includeMeat"
              type="checkbox"
              class="h-4 w-4 cursor-pointer accent-[var(--theme-primary)]"
              data-test="meals-search-meat"
              @change="search()"
            />
            Предлагать мясные блюда
          </label>
          <p v-if="isVegetarian" class="text-xs text-muted" data-test="meals-search-vegetarian">
            В профиле отмечено вегетарианство — по умолчанию мясные блюда не предлагаем.
          </p>
        </div>

        <ProductChipsPicker
          label="Содержат продукты"
          placeholder="Что должно быть в рецепте"
          :model-value="includeProducts"
          @update:model-value="setIncludeProducts"
        />

        <ProductChipsPicker
          label="Не содержат продукты"
          placeholder="Чего быть не должно"
          :model-value="excludeProducts"
          @update:model-value="setExcludeProducts"
        />

        <DishAuthorPicker :model-value="excludedAuthors" @update:model-value="setAuthors" />

        <div class="flex min-w-0 flex-col gap-1">
          <label class="flex flex-col gap-1 text-xs text-muted">
            Название рецепта
            <input
              v-model="titleQuery"
              type="search"
              maxlength="120"
              placeholder="Часть названия"
              class="w-full rounded-xl border border-border bg-field px-3 py-1.5 text-sm text-text transition-colors focus:border-primary focus:outline-none"
              data-test="meals-search-title"
              @keydown.enter.prevent="search()"
            />
          </label>

          <label class="flex flex-col gap-1 text-xs text-muted">
            Сортировка
            <select
              :value="sort"
              class="w-full cursor-pointer rounded-xl border border-border bg-field px-3 py-1.5 text-sm text-text focus:border-primary focus:outline-none"
              data-test="meals-search-sort"
              @change="setSort"
            >
              <option v-for="value in DISH_SORTS" :key="value" :value="value">
                {{ DISH_SORT_LABELS[value] }}
              </option>
            </select>
          </label>
        </div>
      </div>
    </section>

    <div class="mt-4 flex flex-wrap items-center justify-between gap-2">
      <p class="text-sm text-muted" data-test="meals-search-total">
        <template v-if="isLoading">Ищем рецепты…</template>
        <template v-else-if="total > 0">Найдено: {{ total }}</template>
        <template v-else>Ничего не найдено</template>
      </p>
    </div>

    <p
      v-if="!isLoading && !error && items.length === 0"
      class="mt-3 rounded-xl border border-dashed border-border p-3 text-sm text-muted"
      data-test="meals-search-empty"
    >
      Под эти фильтры рецептов нет. Попробуй снять группу, убрать продукт или расширить
      название.
    </p>

    <div v-else class="mt-3 flex flex-col gap-2">
      <DishResultCard
        v-for="item in items"
        :key="item.id"
        :dish="item"
        :author="item.author"
        show-dislike
        :busy="busyId === item.id"
        @copy="copy(item)"
        @dislike="toggleDislike(item)"
      />
    </div>

    <div v-if="!isLoading && items.length < total" class="mt-4 flex justify-center">
      <button
        type="button"
        :disabled="isLoadingMore"
        class="cursor-pointer rounded-xl border border-border bg-surface px-4 py-2 text-sm text-text transition-colors hover:border-primary disabled:opacity-50"
        data-test="meals-search-more"
        @click="loadMore"
      >
        {{ isLoadingMore ? 'Загружаем…' : 'Показать ещё' }}
      </button>
    </div>

    <!-- Тост: отдельного сервиса уведомлений в проекте нет, хватает строки -->
    <div
      v-if="toast"
      class="fixed bottom-6 left-1/2 z-50 -translate-x-1/2 rounded-xl bg-text px-4 py-2 text-sm text-bg shadow-lg"
      role="status"
      data-test="meals-search-toast"
    >
      {{ toast }}
    </div>
  </section>
</template>

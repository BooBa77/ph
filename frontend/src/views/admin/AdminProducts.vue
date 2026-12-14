<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'

import { ApiError } from '@/api/errors'
import { createAdminProduct, listAdminProducts, updateAdminProduct } from '@/api/products'
import { useSectionOpen } from '@/composables/useSectionOpen'
import {
  PRODUCT_CATEGORIES,
  PRODUCT_CATEGORY_LABELS,
  PRODUCT_UNIT_LABELS,
  PRODUCT_UNITS,
  type AdminProduct,
  type AdminProductPatch,
  type ProductCategory,
  type ProductUnit,
} from '@/types/meals'

/**
 * Справочник продуктов — админка (14.12.2026).
 *
 * Заказчик: продукты заводятся админом, потому что от них зависят рецепты
 * и раскладка похода. Здесь список, поиск по названию, создание и правка.
 *
 * **Удаления нет, есть архив.** На продукт ссылаются строки состава: удалить
 * его — значит выдернуть продукты из чужих рецептов. «В архив» прячет
 * продукт из публичного поиска, «Вернуть» — возвращает.
 *
 * **Единица и вес блокируются, если продукт используется.** Иначе поехали бы
 * граммы уже собранных рецептов: единица задаёт множитель, а вес единицы —
 * итог. Сервер считает `isUsed`; интерфейс гасит поле и объясняет почему.
 *
 * Права проверяет бэкенд: не-админу список отвечает 403 «Раздел только для
 * администратора», и это сообщение показывается сверху.
 *
 * **Секции по категориям (14.12.2026).** Заказчик: продукты в админке
 * сгруппировать в сворачиваемые секции — крупы, мясное, рыбное, овощи и т. д.
 * Категория живёт у продукта (`category`), секции идут в фиксированном
 * порядке и помнят свёрнутость в `localStorage` (`ph.adminProducts.open`).
 */
const products = ref<AdminProduct[]>([])
const error = ref<string | null>(null)
const isLoading = ref(false)

/** Поиск по названию: пауза 300 мс, как у остальных поисков проекта. */
const SEARCH_DELAY_MS = 300
const search = ref('')
let searchTimer: ReturnType<typeof setTimeout> | undefined

/** Что сейчас меняется: повторное нажатие не шлёт второй запрос. */
const busyId = ref<number | null>(null)

/** Черновик формы нового продукта. */
const newName = ref('')
const newUnit = ref<ProductUnit>('g')
const newWeight = ref('1')
const newIsMeat = ref(false)
const newCategory = ref<ProductCategory>('other')
const isCreating = ref(false)
const formError = ref<string | null>(null)

/** Свёрнутость секций категорий — тот же приём, что в «Снаряжении». */
const openState = useSectionOpen('ph.adminProducts.open')

function categoryOpenKey(code: ProductCategory): string {
  return `category:${code}`
}

/**
 * Секции для показа: только непустые, в фиксированном порядке категорий,
 * внутри — по названию. При поиске сервер отдаёт подмножество, и секции
 * пересобираются из него же.
 */
const sections = computed(() =>
  PRODUCT_CATEGORIES.map((code) => ({
    code,
    label: PRODUCT_CATEGORY_LABELS[code],
    products: products.value
      .filter((product) => product.category === code)
      .sort((left, right) => left.name.localeCompare(right.name, 'ru')),
  })).filter((section) => section.products.length > 0),
)

function messageOf(cause: unknown, fallback: string): string {
  return cause instanceof ApiError ? cause.message : fallback
}

async function load(): Promise<void> {
  isLoading.value = true
  error.value = null

  try {
    products.value = await listAdminProducts(search.value)
  } catch (cause) {
    error.value = messageOf(cause, 'Не удалось загрузить продукты.')
  } finally {
    isLoading.value = false
  }
}

watch(search, () => {
  if (searchTimer) clearTimeout(searchTimer)
  searchTimer = setTimeout(() => {
    void load()
  }, SEARCH_DELAY_MS)
})

onUnmounted(() => {
  if (searchTimer) clearTimeout(searchTimer)
})

/** Применить ответ сервера к строке списка. */
function apply(saved: AdminProduct): void {
  const index = products.value.findIndex((product) => product.id === saved.id)
  if (index >= 0) products.value[index] = saved
}

async function save(product: AdminProduct, patch: AdminProductPatch): Promise<void> {
  busyId.value = product.id
  error.value = null

  try {
    apply(await updateAdminProduct(product.id, patch))
  } catch (cause) {
    error.value = messageOf(cause, 'Не удалось сохранить продукт.')
    await load()
  } finally {
    busyId.value = null
  }
}

function saveName(product: AdminProduct, event: Event): void {
  const input = event.target as HTMLInputElement
  const name = input.value.trim()

  if (name.length === 0 || name === product.name) {
    input.value = product.name
    return
  }

  void save(product, { name })
}

function saveUnit(product: AdminProduct, event: Event): void {
  const select = event.target as HTMLSelectElement
  const unit = select.value as ProductUnit

  if (unit === product.unit || product.isUsed) {
    select.value = product.unit
    return
  }

  void save(product, { unit })
}

function saveWeight(product: AdminProduct, event: Event): void {
  const input = event.target as HTMLInputElement
  const weight = Number(input.value)

  if (
    !Number.isInteger(weight) ||
    weight < 0 ||
    weight === product.weightPerUnitGrams
  ) {
    input.value = String(product.weightPerUnitGrams)
    return
  }

  void save(product, { weightPerUnitGrams: weight })
}

/** Архив и возврат: одна кнопка, состояние берётся из строки. */
function toggleArchive(product: AdminProduct): void {
  void save(product, { isActive: !product.isActive })
}

/**
 * Мясность продукта (14.12.2026).
 *
 * Заказчик: чекбокс «мясное» у ингредиента рецепта не нужен, мясность
 * определяется здесь. Флаг работает и у архивного продукта: старые рецепты
 * и прошедшие походы продолжают считать его мясным, а снимки походов
 * задним числом не меняются.
 */
function saveMeat(product: AdminProduct, event: Event): void {
  const input = event.target as HTMLInputElement
  if (input.checked === product.isMeat) return

  void save(product, { isMeat: input.checked })
}

/** Перенос продукта в другую секцию: меняется только категория. */
function saveCategory(product: AdminProduct, event: Event): void {
  const select = event.target as HTMLSelectElement
  const category = select.value as ProductCategory

  if (category === product.category) return

  void save(product, { category })
}

async function create(): Promise<void> {
  const name = newName.value.trim()
  const weight = Number(String(newWeight.value).trim())

  if (name.length === 0) {
    formError.value = 'У продукта должно быть название'
    return
  }
  if (!Number.isInteger(weight) || weight < 0) {
    formError.value = 'Вес единицы — целое число граммов, 0 если вес неизвестен'
    return
  }

  isCreating.value = true
  formError.value = null

  try {
    const created = await createAdminProduct({
      name,
      unit: newUnit.value,
      weightPerUnitGrams: weight,
      isMeat: newIsMeat.value,
      category: newCategory.value,
    })

    // Новый продукт встаёт на своё место в списке по названию: порядок
    // строк не должен зависеть от того, создали продукт или перечитали
    // список (поймано бы сравнением двух открытий админки).
    products.value = [created, ...products.value].sort((left, right) =>
      left.name.localeCompare(right.name, 'ru'),
    )
    newName.value = ''
    newWeight.value = '1'
    newUnit.value = 'g'
    newIsMeat.value = false
    newCategory.value = 'other'
  } catch (cause) {
    formError.value = messageOf(cause, 'Не удалось создать продукт.')
  } finally {
    isCreating.value = false
  }
}

onMounted(() => load())
</script>

<template>
  <main class="min-w-0" data-test="admin-products">
    <h1 class="text-2xl font-bold text-text">Продукты</h1>
    <p class="mt-1 text-sm text-muted">
      Справочник продуктов для рецептов и раскладки. Удалить продукт нельзя — только
      в архив: на него ссылаются рецепты.
    </p>

    <p v-if="error" class="mt-3 text-sm text-red-600" data-test="admin-products-error">
      {{ error }}
    </p>

    <!-- Поиск -->
    <label class="mt-4 flex max-w-md flex-col gap-1 text-xs text-muted">
      Поиск по названию
      <input
        v-model="search"
        type="search"
        placeholder="Например, «гречка»"
        class="w-full rounded-xl border border-border bg-field px-3 py-2 text-sm text-text transition-colors focus:border-primary focus:outline-none"
        data-test="product-search"
        @keydown.enter.prevent="load()"
      />
    </label>

    <!-- Новый продукт -->
    <form
      class="mt-4 rounded-xl border border-border bg-surface p-3"
      data-test="new-product-form"
      @submit.prevent="create"
    >
      <h2 class="mb-2 text-sm font-medium text-text">Новый продукт</h2>

      <div class="grid gap-2 sm:grid-cols-[minmax(0,1fr)_9rem_8rem_8rem_auto_auto] sm:items-end">
        <label class="flex min-w-0 flex-col gap-1 text-xs text-muted">
          Название
          <input
            v-model="newName"
            type="text"
            maxlength="120"
            placeholder="Гречка"
            class="w-full rounded-xl border border-border bg-field px-3 py-2 text-sm text-text transition-colors focus:border-primary focus:outline-none"
            data-test="new-product-name"
          />
        </label>

        <label class="flex flex-col gap-1 text-xs text-muted">
          Категория
          <select
            v-model="newCategory"
            class="w-full cursor-pointer rounded-xl border border-border bg-field px-2 py-2 text-sm text-text focus:border-primary focus:outline-none"
            data-test="new-product-category"
          >
            <option v-for="category in PRODUCT_CATEGORIES" :key="category" :value="category">
              {{ PRODUCT_CATEGORY_LABELS[category] }}
            </option>
          </select>
        </label>

        <label class="flex flex-col gap-1 text-xs text-muted">
          Единица
          <select
            v-model="newUnit"
            class="w-full cursor-pointer rounded-xl border border-border bg-field px-2 py-2 text-sm text-text focus:border-primary focus:outline-none"
            data-test="new-product-unit"
          >
            <option v-for="unit in PRODUCT_UNITS" :key="unit" :value="unit">
              {{ PRODUCT_UNIT_LABELS[unit] }}
            </option>
          </select>
        </label>

        <label class="flex flex-col gap-1 text-xs text-muted">
          Вес единицы, г
          <input
            v-model="newWeight"
            type="number"
            min="0"
            step="1"
            class="w-full rounded-xl border border-border bg-field px-3 py-2 text-sm text-text transition-colors focus:border-primary focus:outline-none"
            data-test="new-product-weight"
          />
        </label>

        <label
          class="flex items-center gap-1.5 pb-2 text-xs text-text"
          title="Мясной продукт: в походе считается без вегетарианцев"
        >
          <input
            v-model="newIsMeat"
            type="checkbox"
            class="h-4 w-4 cursor-pointer accent-[var(--theme-primary)]"
            data-test="new-product-meat"
          />
          мясное
        </label>

        <button
          type="submit"
          :disabled="isCreating || newName.trim().length === 0"
          class="cursor-pointer rounded-xl border border-primary bg-primary px-4 py-2 text-sm font-medium text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
          data-test="create-product"
        >
          {{ isCreating ? 'Создаём…' : 'Добавить' }}
        </button>
      </div>

      <p v-if="formError" class="mt-2 text-xs text-red-600" data-test="new-product-error">
        {{ formError }}
      </p>
    </form>

    <p v-if="isLoading" class="mt-4 text-sm text-muted" data-test="admin-products-loading">
      Загружаем продукты…
    </p>

    <p
      v-else-if="products.length === 0"
      class="mt-4 rounded-xl border border-dashed border-border p-3 text-sm text-muted"
      data-test="admin-products-empty"
    >
      Продуктов нет. Заведи первый — он появится в подсказке состава рецептов.
    </p>

    <!-- Секции по категориям: карточка на продукт, чтобы на 390 ничего не выезжало -->
    <div v-else class="mt-4 flex flex-col gap-3">
      <details
        v-for="section in sections"
        :key="section.code"
        :open="openState.isOpen(categoryOpenKey(section.code))"
        class="min-w-0 rounded-xl border border-border bg-surface/50"
        :data-test="`product-section-${section.code}`"
        @toggle="openState.onToggle(categoryOpenKey(section.code), $event)"
      >
        <summary
          class="flex cursor-pointer list-none items-center gap-2 p-3 [&::-webkit-details-marker]:hidden"
        >
          <svg
            viewBox="0 0 16 16"
            class="h-3 w-3 shrink-0 text-muted transition-transform"
            :class="openState.isOpen(categoryOpenKey(section.code)) ? 'rotate-180' : ''"
            fill="none"
            stroke="currentColor"
            stroke-width="1.6"
            aria-hidden="true"
          >
            <path d="M4 6l4 4 4-4" stroke-linecap="round" stroke-linejoin="round" />
          </svg>
          <h2
            class="min-w-0 flex-1 truncate text-sm font-medium text-text"
            data-test="product-section-title"
          >
            {{ section.label }}
            <span class="ml-1 text-xs font-normal text-muted">{{ section.products.length }}</span>
          </h2>
        </summary>

        <div class="flex flex-col gap-2 px-3 pb-3">
          <article
            v-for="product in section.products"
            :key="product.id"
            class="rounded-xl border border-border bg-surface p-3"
            :class="{ 'opacity-70': !product.isActive }"
            data-test="product-row"
          >
            <div class="grid gap-2 sm:grid-cols-[minmax(0,1fr)_10rem] sm:items-end">
              <label class="flex min-w-0 flex-col gap-1 text-xs text-muted">
                Название
                <input
                  :value="product.name"
                  type="text"
                  maxlength="120"
                  :disabled="busyId === product.id"
                  class="min-w-0 rounded-lg border border-border bg-field px-2 py-1.5 text-sm text-text transition-colors focus:border-primary focus:outline-none disabled:opacity-60"
                  data-test="product-name"
                  @change="saveName(product, $event)"
                />
              </label>

              <label class="flex flex-col gap-1 text-xs text-muted">
                Категория
                <select
                  :value="product.category"
                  :disabled="busyId === product.id"
                  class="cursor-pointer rounded-lg border border-border bg-field px-2 py-1.5 text-sm text-text focus:border-primary focus:outline-none disabled:cursor-not-allowed disabled:opacity-60"
                  data-test="product-category"
                  @change="saveCategory(product, $event)"
                >
                  <option v-for="category in PRODUCT_CATEGORIES" :key="category" :value="category">
                    {{ PRODUCT_CATEGORY_LABELS[category] }}
                  </option>
                </select>
              </label>
            </div>

            <div class="mt-2 flex flex-wrap items-end gap-2">
              <label class="flex w-24 flex-col gap-1 text-xs text-muted">
                Единица
                <select
                  :value="product.unit"
                  :disabled="busyId === product.id || product.isUsed"
                  class="cursor-pointer rounded-lg border border-border bg-field px-2 py-1.5 text-sm text-text focus:border-primary focus:outline-none disabled:cursor-not-allowed disabled:opacity-60"
                  data-test="product-unit"
                  @change="saveUnit(product, $event)"
                >
                  <option v-for="unit in PRODUCT_UNITS" :key="unit" :value="unit">
                    {{ PRODUCT_UNIT_LABELS[unit] }}
                  </option>
                </select>
              </label>

              <label class="flex w-28 flex-col gap-1 text-xs text-muted">
                Вес единицы, г
                <input
                  :value="product.weightPerUnitGrams"
                  type="number"
                  min="0"
                  step="1"
                  :disabled="busyId === product.id"
                  class="w-full rounded-lg border border-border bg-field px-2 py-1.5 text-sm text-text transition-colors focus:border-primary focus:outline-none disabled:opacity-60"
                  data-test="product-weight"
                  @change="saveWeight(product, $event)"
                />
              </label>

              <label
                class="flex items-center gap-1.5 pb-1 text-xs text-text"
                title="Мясной продукт: флаг сохраняется и в архиве"
              >
                <input
                  type="checkbox"
                  :checked="product.isMeat"
                  :disabled="busyId === product.id"
                  class="h-4 w-4 cursor-pointer accent-[var(--theme-primary)] disabled:cursor-not-allowed"
                  data-test="product-meat"
                  @change="saveMeat(product, $event)"
                />
                мясное
              </label>

              <div class="ml-auto flex flex-wrap items-center gap-2">
                <span
                  v-if="!product.isActive"
                  class="rounded-lg border border-border px-2 py-0.5 text-xs text-muted"
                  data-test="product-archived"
                >
                  в архиве
                </span>
                <span
                  v-if="product.isUsed"
                  class="rounded-lg border border-border px-2 py-0.5 text-xs text-muted"
                  data-test="product-used"
                  title="Единицу нельзя менять: продукт используется в рецептах"
                >
                  используется в рецептах
                </span>

                <button
                  type="button"
                  :disabled="busyId === product.id"
                  class="cursor-pointer rounded-xl border border-border px-3 py-1.5 text-xs text-text transition-colors hover:border-primary disabled:opacity-50"
                  :data-test="product.isActive ? 'product-archive' : 'product-restore'"
                  @click="toggleArchive(product)"
                >
                  {{ product.isActive ? 'В архив' : 'Вернуть' }}
                </button>
              </div>
            </div>

            <p
              v-if="product.isUsed"
              class="mt-1 text-xs text-muted"
              data-test="product-unit-hint"
            >
              Единицу менять нельзя: продукт используется в рецептах.
            </p>
          </article>
        </div>
      </details>
    </div>
  </main>
</template>

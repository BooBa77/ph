<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { RouterLink } from 'vue-router'

import {
  addIngredient,
  createDish,
  deleteDish,
  deleteIngredient,
  fetchDishBook,
  updateDish,
  updateIngredient,
} from '@/api/meals'
import { ApiError } from '@/api/errors'
import DishCard from '@/components/meals/DishCard.vue'
import DishGroupingModal from '@/components/meals/DishGroupingModal.vue'
import { useSectionOpen } from '@/composables/useSectionOpen'
import {
  dishGroupTitle,
  sortDishGroups,
  type Dish,
  type DishGroup,
  type DishGroupsResponse,
  type DishIngredient,
  type DishPatch,
  type Product,
} from '@/types/meals'

/**
 * «Кулинарная книга» — свои рецепты по группам (14.12.2026).
 *
 * **Секции вместо плоского списка.** Системные группы идут в фиксированном
 * порядке (Каши, Супы, Салаты, Напитки), личные стоят между «Напитки»
 * и «Прочее», «Прочее» — последнее. Порядок задан сервером, но клиент
 * сортирует ещё раз (`sortDishGroups`): старый кеш или ответ без `ORDER BY`
 * не должны переставлять разделы между загрузками.
 *
 * **«Добавить рецепт» есть у каждой группы.** Кнопка открывает маленькую
 * форму с названием: рецепт сразу попадает в свою группу, а не в «Прочее»
 * с последующим переносом.
 *
 * **Публикация — только в общеизвестной группе.** У личной группы и «Прочего»
 * чекбокс выключен с подсказкой; перенос туда снимает публикацию на сервере,
 * поэтому после смены группы книга перечитывается целиком, а не правится
 * догадкой клиента.
 *
 * **Группы — модалкой**, как группировка снаряжения: системные показаны
 * списком с пометкой «системная», личные создаются, переименовываются,
 * удаляются (рецепты уезжают в «Прочее») и двигаются стрелками.
 *
 * Вес считает бэкенд и отдаёт `totalGrams`; после правки состава
 * пересчитываем локально по тем же граммам строк — иначе пришлось бы
 * перечитывать весь список на каждое изменение количества.
 */
const dishes = ref<Dish[]>([])
const groups = ref<DishGroup[]>([])

const isLoading = ref(true)
const error = ref<string | null>(null)

/** Группа, в которой сейчас открыта форма нового рецепта. */
const addingGroupId = ref<number | null>(null)
const newTitle = ref('')
const isCreating = ref(false)

/** Что сейчас в полёте: id блюда или строки состава. */
const pendingId = ref<string | null>(null)

/** Модалка управления личными группами. */
const isGroupingOpen = ref(false)

/**
 * Свёрнутость групп и рецептов (14.12.2026).
 *
 * Заказчик: «и группы, и рецепты должны быть сворачиваемыми». Состояние —
 * настройка вида на устройстве, поэтому `localStorage`, как у «Снаряжения»:
 * ключ один на книгу, внутри — только явно свёрнутое. Перечитывание книги
 * (перенос рецепта, ответ `PATCH`) пересоздаёт объекты, но id те же, поэтому
 * карточки не разворачиваются обратно.
 */
const openState = useSectionOpen('ph.dishBook.open')

function groupOpenKey(id: number): string {
  return `group:${id}`
}

function dishOpenKey(id: string): string {
  return `dish:${id}`
}

/**
 * Секции книги в порядке показа.
 *
 * Пустые группы тоже попадают сюда: в них можно добавить первый рецепт,
 * и скрывать раздел значило бы прятать кнопку «Добавить рецепт».
 */
const sections = computed(() =>
  sortDishGroups(groups.value).map((group) => ({
    group,
    dishes: dishes.value.filter((dish) => dish.groupId === group.id),
  })),
)

/** Сколько всего рецептов — для подписи в шапке. */
const totalDishes = computed(() => dishes.value.length)

function messageOf(cause: unknown, fallback: string): string {
  return cause instanceof ApiError ? cause.message : fallback
}

/** Пересчитать вес блюда по строкам — та же формула, что на бэкенде. */
function recalc(dish: Dish): void {
  dish.totalGrams = dish.ingredients.reduce((sum, row) => sum + row.grams, 0)
}

/**
 * Перечитать книгу.
 *
 * `silent` — не гасить экран: перечитывание после переноса рецепта
 * не должно мигать «Загружаем рецепты…».
 */
async function load(silent = false): Promise<void> {
  if (!silent) isLoading.value = true
  error.value = null

  try {
    const book = await fetchDishBook()
    dishes.value = book.dishes
    groups.value = book.groups
  } catch (cause) {
    error.value = messageOf(cause, 'Не удалось загрузить рецепты.')
  } finally {
    if (!silent) isLoading.value = false
  }
}

/** Открыть форму нового рецепта в группе. */
function startAdding(group: DishGroup): void {
  // Свёрнутая группа обязана раскрыться: форма живёт в её теле, иначе
  // «Добавить рецепт» выглядел бы кнопкой без действия.
  openState.setOpen(groupOpenKey(group.id), true)
  addingGroupId.value = group.id
  newTitle.value = ''
  error.value = null
}

function cancelAdding(): void {
  addingGroupId.value = null
  newTitle.value = ''
}

/** Создать рецепт в конкретной группе. */
async function createInGroup(group: DishGroup): Promise<void> {
  const title = newTitle.value.trim()
  if (title.length === 0 || isCreating.value) return

  isCreating.value = true
  error.value = null

  try {
    const dish = await createDish({ title, groupId: group.id })
    dishes.value.push(dish)
    group.dishCount += 1
    cancelAdding()
  } catch (cause) {
    error.value = messageOf(cause, 'Не удалось создать рецепт.')
  } finally {
    isCreating.value = false
  }
}

/**
 * Сохранить правку карточки.
 *
 * Ответ `PATCH` — блюдо целиком, поэтому название, заметка и публикация
 * применяются из него. После смены группы перечитываем книгу: сервер
 * мог снять публикацию, а число рецептов в группах изменилось.
 */
async function savePatch(dish: Dish, patch: DishPatch): Promise<void> {
  pendingId.value = dish.id
  error.value = null

  try {
    Object.assign(dish, await updateDish(dish.id, patch))

    if (patch.groupId !== undefined) {
      // Сервер мог снять публикацию, а число рецептов в группах изменилось:
      // перечитываем книгу, а не правим два состояния догадкой.
      await load(true)
    }
  } catch (cause) {
    error.value = messageOf(cause, 'Не удалось сохранить рецепт.')
    await load(true)
  } finally {
    pendingId.value = null
  }
}

async function removeDish(dish: Dish): Promise<void> {
  pendingId.value = dish.id
  error.value = null

  try {
    await deleteDish(dish.id)
    dishes.value = dishes.value.filter((row) => row.id !== dish.id)

    const group = groups.value.find((row) => row.id === dish.groupId)
    if (group && group.dishCount > 0) group.dishCount -= 1
  } catch (cause) {
    error.value = messageOf(cause, 'Не удалось удалить рецепт.')
  } finally {
    pendingId.value = null
  }
}

async function addRow(
  dish: Dish,
  payload: { product: Product; amount: number },
): Promise<void> {
  pendingId.value = dish.id
  error.value = null

  try {
    const ingredient = await addIngredient(
      dish.id,
      payload.product.id,
      payload.amount,
    )
    dish.ingredients.push(ingredient)
    recalc(dish)
  } catch (cause) {
    error.value = messageOf(cause, 'Не удалось добавить продукт.')
  } finally {
    pendingId.value = null
  }
}

async function changeIngredient(
  dish: Dish,
  payload: { ingredient: DishIngredient; amount: number },
): Promise<void> {
  pendingId.value = payload.ingredient.id
  error.value = null

  try {
    Object.assign(
      payload.ingredient,
      await updateIngredient(payload.ingredient.id, payload.amount),
    )
    recalc(dish)
  } catch (cause) {
    error.value = messageOf(cause, 'Не удалось изменить продукт.')
    await load(true)
  } finally {
    pendingId.value = null
  }
}

async function removeRow(dish: Dish, ingredient: DishIngredient): Promise<void> {
  pendingId.value = ingredient.id
  error.value = null

  try {
    await deleteIngredient(ingredient.id)
    dish.ingredients = dish.ingredients.filter((row) => row.id !== ingredient.id)
    recalc(dish)
  } catch (cause) {
    error.value = messageOf(cause, 'Не удалось убрать продукт.')
  } finally {
    pendingId.value = null
  }
}

/** Модалка вернула свежие группы: заменяем список и перечитываем блюда. */
async function applyGroups(response: DishGroupsResponse): Promise<void> {
  groups.value = response.groups
  await load(true)
}

onMounted(() => load())
</script>

<template>
  <section data-test="meals" class="min-w-0">
    <div class="mb-3 flex flex-wrap items-start justify-between gap-3">
      <div class="min-w-0">
        <h2 class="text-xl font-semibold text-text">Кулинарная книга</h2>
        <p class="mt-1 text-sm text-muted">
          Рецепты по группам: состав из общего справочника, вес и публикация. Опубликованные
          рецепты находят другие походники и берут себе копию.
        </p>
        <p v-if="!isLoading && totalDishes > 0" class="mt-1 text-xs text-muted" data-test="meals-total">
          Всего рецептов: {{ totalDishes }}
        </p>
      </div>

      <div class="flex flex-wrap items-center gap-2">
        <RouterLink
          :to="{ name: 'profile-meals-search' }"
          class="rounded-xl border border-border bg-surface px-3 py-2 text-sm text-text no-underline transition-colors hover:border-primary"
          data-test="meals-search-link"
        >
          Найти рецепты
        </RouterLink>

        <button
          type="button"
          class="cursor-pointer rounded-xl border border-border bg-surface px-3 py-2 text-sm text-text transition-colors hover:border-primary"
          data-test="open-dish-grouping"
          @click="isGroupingOpen = true"
        >
          Группы
        </button>
      </div>
    </div>

    <p v-if="error" class="mb-3 text-sm text-red-600" data-test="meals-error">{{ error }}</p>

    <p v-if="isLoading" class="text-sm text-muted" data-test="meals-loading">
      Загружаем рецепты…
    </p>

    <template v-else>
      <p
        v-if="totalDishes === 0"
        class="mb-4 rounded-xl border border-dashed border-border p-3 text-sm text-muted"
        data-test="meals-empty"
      >
        Рецептов пока нет. Заведи первый — он сразу встанет в свою группу, а в походе
        из рецептов соберётся раскладка.
      </p>

      <div class="flex flex-col gap-3">
        <details
          v-for="section in sections"
          :key="section.group.id"
          :open="openState.isOpen(groupOpenKey(section.group.id))"
          class="min-w-0 rounded-xl border border-border bg-surface/40"
          :data-test="`dish-section-${section.group.templateCode ?? section.group.id}`"
          @toggle="openState.onToggle(groupOpenKey(section.group.id), $event)"
        >
          <summary
            class="flex cursor-pointer list-none flex-wrap items-center justify-between gap-2 p-2 [&::-webkit-details-marker]:hidden"
          >
            <h3
              class="flex min-w-0 items-center gap-2 text-base font-medium text-text"
              data-test="dish-section-title"
            >
              <svg
                viewBox="0 0 16 16"
                class="h-3 w-3 shrink-0 text-muted transition-transform"
                :class="openState.isOpen(groupOpenKey(section.group.id)) ? 'rotate-180' : ''"
                fill="none"
                stroke="currentColor"
                stroke-width="1.6"
                aria-hidden="true"
              >
                <path d="M4 6l4 4 4-4" stroke-linecap="round" stroke-linejoin="round" />
              </svg>
              <span class="truncate">{{ dishGroupTitle(section.group) }}</span>
              <span class="shrink-0 text-xs font-normal text-muted">
                {{ section.dishes.length }}
              </span>
            </h3>

            <button
              type="button"
              class="cursor-pointer rounded-xl border border-border px-3 py-1.5 text-xs text-text transition-colors hover:border-primary"
              data-test="add-dish"
              @click.stop="startAdding(section.group)"
            >
              Добавить рецепт
            </button>
          </summary>

          <div class="flex flex-col gap-2 px-2 pb-2">
            <form
              v-if="addingGroupId === section.group.id"
              class="flex flex-col gap-2 rounded-xl border border-border bg-surface p-2 sm:flex-row sm:items-center"
              @submit.prevent="createInGroup(section.group)"
            >
              <input
                v-model="newTitle"
                type="text"
                maxlength="120"
                placeholder="Название рецепта: «Каша с тушёнкой»"
                class="min-w-0 flex-1 rounded-xl border border-border bg-field px-3 py-2 text-base text-text transition-colors focus:border-primary focus:outline-none"
                data-test="new-dish-title"
              />

              <div class="flex items-center gap-2">
                <button
                  type="submit"
                  :disabled="isCreating || newTitle.trim().length === 0"
                  class="cursor-pointer rounded-xl border border-primary bg-primary px-4 py-2 text-sm font-medium text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
                  data-test="create-dish"
                >
                  {{ isCreating ? 'Создаём…' : 'Создать' }}
                </button>
                <button
                  type="button"
                  class="cursor-pointer rounded-xl border border-border px-3 py-2 text-sm text-muted transition-colors hover:text-text"
                  data-test="cancel-dish"
                  @click="cancelAdding"
                >
                  Отмена
                </button>
              </div>
            </form>

            <p
              v-if="section.dishes.length === 0"
              class="rounded-xl border border-dashed border-border p-3 text-xs text-muted"
              data-test="section-empty"
            >
              Здесь пока пусто.
            </p>

            <div v-else class="flex flex-col gap-2">
              <DishCard
                v-for="dish in section.dishes"
                :key="dish.id"
                :dish="dish"
                :groups="groups"
                :busy="pendingId === dish.id"
                :open="openState.isOpen(dishOpenKey(dish.id))"
                @toggle="openState.onToggle(dishOpenKey(dish.id), $event)"
                @patch="savePatch(dish, $event)"
                @remove="removeDish(dish)"
                @add-ingredient="addRow(dish, $event)"
                @update-ingredient="changeIngredient(dish, $event)"
                @remove-ingredient="removeRow(dish, $event)"
              />
            </div>
          </div>
        </details>
      </div>
    </template>

    <DishGroupingModal
      v-if="isGroupingOpen"
      :groups="groups"
      @close="isGroupingOpen = false"
      @updated="applyGroups"
    />
  </section>
</template>

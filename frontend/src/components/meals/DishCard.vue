<script setup lang="ts">
import { computed, ref } from 'vue'

import ProductPicker from '@/components/ui/ProductPicker.vue'
import {
  DISH_PUBLISH_GROUP_HINT,
  PRODUCT_UNIT_LABELS,
  dishGroupTitle,
  isPublishableTemplate,
  type Dish,
  type DishGroup,
  type DishIngredient,
  type DishPatch,
  type Product,
} from '@/types/meals'
import { formatWeight } from '@/utils/gearWeight'

/**
 * Карточка своего рецепта (14.12.2026).
 *
 * Всё, что меняется у блюда, меняется здесь: название, группа, публикация,
 * заметка и состав. Карточка не ходит в API сама — она сообщает родителю,
 * что случилось (`patch`, `addIngredient` и т. д.), а запросы и перечитывание
 * книги делает `UserMeals`. Так правила «после PATCH перечитать блюдо»
 * и «мясной флаг уходит вместе с количеством» живут в одном месте.
 *
 * **Публикация — только в общеизвестной группе.** У личной группы и «Прочего»
 * чекбокс выключен, а под ним стоит ровно та подсказка, которую просил
 * заказчик. Сервер снимает публикацию и сам, при переносе, но интерфейс
 * не должен предлагать действие, которое заведомо отменят.
 *
 * **Удаление в два нажатия.** «Удалить» → «Удалить? Да/Нет»: рецепт с составом
 * восстанавливать руками, а промахнуться по одной кнопке слишком легко.
 */
const props = defineProps<{
  dish: Dish
  /** Все группы книги: системные и личные. */
  groups: DishGroup[]
  /** Идёт запрос по этому блюду: поля гасятся, повторное нажатие не шлёт второе. */
  busy?: boolean
}>()

const emit = defineEmits<{
  /** Название, заметка, группа или публикация. */
  patch: [patch: DishPatch]
  /** Удалить рецепт — подтверждение уже получено. */
  remove: []
  /** Новый продукт в составе. */
  addIngredient: [payload: { product: Product; amount: number; isMeat: boolean }]
  /** Количество и/или мясной флаг строки состава. */
  updateIngredient: [payload: { ingredient: DishIngredient; amount: number; isMeat: boolean }]
  /** Убрать строку состава. */
  removeIngredient: [ingredient: DishIngredient]
}>()

/** Подтверждение удаления — локальное состояние карточки. */
const confirmingDelete = ref(false)

/** Черновик нового продукта в составе. */
const draftProduct = ref<Product | null>(null)
const draftAmount = ref('')
const draftIsMeat = ref(false)

/**
 * В какой группе лежит рецепт.
 *
 * Если блюдо почему-то ссылается на неизвестную группу (старый кеш),
 * показываем «Прочее»: пустой выбор читался бы как поломка, а сервер
 * всё равно положит рецепт в группу по умолчанию.
 */
const currentGroup = computed(
  () =>
    props.groups.find((group) => group.id === props.dish.groupId) ??
    props.groups.find((group) => group.templateCode === 'other') ??
    null,
)

/** Публиковать можно только в Кашах, Супах, Салатах и Напитках. */
const canPublish = computed(() => isPublishableTemplate(currentGroup.value?.templateCode ?? null))

function saveTitle(event: Event): void {
  const input = event.target as HTMLInputElement
  const title = input.value.trim()

  if (title.length === 0) {
    input.value = props.dish.title
    return
  }
  if (title === props.dish.title) return

  emit('patch', { title })
}

function saveNote(event: Event): void {
  const input = event.target as HTMLInputElement
  const note = input.value.trim()

  if ((note || null) === props.dish.note) return

  emit('patch', { note: note || null })
}

function saveGroup(event: Event): void {
  const select = event.target as HTMLSelectElement
  const groupId = Number(select.value)

  if (!Number.isInteger(groupId) || groupId === props.dish.groupId) return

  emit('patch', { groupId })
}

function savePublish(event: Event): void {
  const input = event.target as HTMLInputElement
  emit('patch', { isPublished: input.checked })
}

function chooseProduct(product: Product): void {
  draftProduct.value = product
  draftAmount.value = ''
}

function submitIngredient(): void {
  const amount = Number(String(draftAmount.value).trim())

  if (!draftProduct.value || !Number.isFinite(amount) || amount <= 0) return

  emit('addIngredient', {
    product: draftProduct.value,
    amount,
    isMeat: draftIsMeat.value,
  })

  draftProduct.value = null
  draftAmount.value = ''
  draftIsMeat.value = false
}

function saveAmount(ingredient: DishIngredient, event: Event): void {
  const input = event.target as HTMLInputElement
  const amount = Number(input.value)

  if (!Number.isFinite(amount) || amount <= 0) {
    input.value = String(ingredient.amount)
    return
  }
  if (amount === ingredient.amount) return

  emit('updateIngredient', { ingredient, amount, isMeat: ingredient.isMeat })
}

function saveMeat(ingredient: DishIngredient, event: Event): void {
  const input = event.target as HTMLInputElement
  emit('updateIngredient', {
    ingredient,
    amount: ingredient.amount,
    isMeat: input.checked,
  })
}
</script>

<template>
  <article class="flex min-w-0 flex-col gap-2 rounded-xl border border-border bg-surface p-3" data-test="dish-card">
    <div class="flex flex-wrap items-center gap-2">
      <input
        :value="dish.title"
        type="text"
        maxlength="120"
        :disabled="busy"
        aria-label="Название рецепта"
        class="min-w-0 flex-1 rounded-lg border border-transparent bg-transparent px-2 py-1 text-base font-medium text-text transition-colors hover:border-border focus:border-primary focus:bg-field focus:outline-none disabled:opacity-60"
        data-test="dish-title"
        @change="saveTitle"
      />

      <select
        :value="currentGroup?.id ?? dish.groupId"
        :disabled="busy"
        aria-label="Группа рецепта"
        class="max-w-full cursor-pointer rounded-lg border border-border bg-field px-2 py-1 text-xs text-text focus:border-primary focus:outline-none disabled:opacity-60"
        data-test="dish-group"
        @change="saveGroup"
      >
        <option v-for="group in groups" :key="group.id" :value="group.id">
          {{ dishGroupTitle(group) }}
        </option>
      </select>

      <span class="shrink-0 text-xs text-muted" data-test="dish-weight">
        {{ formatWeight(dish.totalGrams) }}
      </span>

      <template v-if="confirmingDelete">
        <span class="text-xs text-muted">Удалить?</span>
        <button
          type="button"
          :disabled="busy"
          class="cursor-pointer rounded-xl border border-red-600 px-2 py-1 text-xs text-red-600 transition-colors hover:bg-red-600 hover:text-white disabled:opacity-50"
          data-test="dish-delete-confirm"
          @click="emit('remove')"
        >
          Да
        </button>
        <button
          type="button"
          class="cursor-pointer rounded-xl border border-border px-2 py-1 text-xs text-muted transition-colors hover:text-text"
          data-test="dish-delete-cancel"
          @click="confirmingDelete = false"
        >
          Нет
        </button>
      </template>
      <button
        v-else
        type="button"
        :disabled="busy"
        class="cursor-pointer text-xs text-muted underline transition-colors hover:text-text disabled:opacity-50"
        data-test="dish-delete"
        @click="confirmingDelete = true"
      >
        Удалить
      </button>
    </div>

    <div class="flex flex-wrap items-center gap-x-4 gap-y-1">
      <label class="flex items-center gap-1.5 text-xs text-text">
        <input
          type="checkbox"
          :checked="dish.isPublished"
          :disabled="busy || !canPublish"
          class="h-4 w-4 cursor-pointer accent-[var(--theme-primary)] disabled:cursor-not-allowed"
          data-test="dish-publish"
          @change="savePublish"
        />
        Опубликован
      </label>

      <span v-if="dish.isPublished" class="text-xs text-muted" data-test="dish-rating">
        ★ {{ dish.rating }}
      </span>

      <span
        v-if="!canPublish"
        class="text-xs text-muted"
        data-test="dish-publish-hint"
      >
        {{ DISH_PUBLISH_GROUP_HINT }}
      </span>
    </div>

    <input
      :value="dish.note ?? ''"
      type="text"
      maxlength="500"
      placeholder="Как готовить: «варить 15 минут, солить в конце»"
      :disabled="busy"
      aria-label="Заметка к рецепту"
      class="w-full rounded-lg border border-transparent bg-transparent px-2 py-1 text-xs text-muted transition-colors hover:border-border focus:border-primary focus:bg-field focus:outline-none disabled:opacity-60"
      data-test="dish-note"
      @change="saveNote"
    />

    <!-- Состав -->
    <ul v-if="dish.ingredients.length > 0" class="flex flex-col">
      <li
        v-for="ingredient in dish.ingredients"
        :key="ingredient.id"
        class="grid grid-cols-[1fr_auto] gap-x-2 gap-y-1 border-t border-border py-1.5 sm:grid-cols-[1fr_5rem_4rem_4.5rem_auto] sm:items-center"
        data-test="ingredient-row"
      >
        <span class="min-w-0 text-sm text-text" data-test="ingredient-name">
          <span class="break-words">{{ ingredient.product.name }}</span>
          <span
            v-if="ingredient.isMeat"
            class="ml-1 rounded-full border border-border px-1.5 py-0.5 text-[10px] text-muted"
            data-test="ingredient-meat"
            title="В походе посчитается на едоков без вегетарианцев"
          >
            мясное
          </span>
        </span>

        <div class="col-start-2 row-span-2 flex items-center gap-1 sm:col-auto sm:row-auto">
          <input
            :value="ingredient.amount"
            type="number"
            min="0.001"
            step="0.001"
            :disabled="busy"
            aria-label="Количество"
            class="w-20 rounded-lg border border-transparent bg-transparent px-1 py-1 text-right text-sm text-text transition-colors hover:border-border focus:border-primary focus:bg-field focus:outline-none disabled:opacity-60"
            data-test="ingredient-amount"
            @change="saveAmount(ingredient, $event)"
          />
          <span class="shrink-0 text-xs text-muted">
            {{ PRODUCT_UNIT_LABELS[ingredient.product.unit] }}
          </span>
        </div>

        <label class="flex items-center gap-1 text-xs text-muted" title="Мясное: в походе считается без вегетарианцев">
          <input
            type="checkbox"
            :checked="ingredient.isMeat"
            :disabled="busy"
            class="h-4 w-4 cursor-pointer accent-[var(--theme-primary)]"
            data-test="ingredient-meat-input"
            @change="saveMeat(ingredient, $event)"
          />
          <span class="sm:hidden">мясное</span>
        </label>

        <span class="text-xs text-muted" data-test="ingredient-grams">
          {{ formatWeight(ingredient.grams) }}
        </span>

        <button
          type="button"
          :disabled="busy"
          class="cursor-pointer justify-self-start text-xs text-muted underline transition-colors hover:text-text disabled:opacity-50"
          data-test="ingredient-delete"
          @click="emit('removeIngredient', ingredient)"
        >
          Убрать
        </button>
      </li>
    </ul>

    <p v-else class="text-sm text-muted" data-test="ingredients-empty">
      Состав пуст — добавь продукты.
    </p>

    <!-- Новый продукт в составе -->
    <form class="flex flex-col gap-2 sm:flex-row sm:items-start" @submit.prevent="submitIngredient">
      <div class="min-w-0 flex-1">
        <ProductPicker :product="draftProduct" @select="chooseProduct" />

        <p v-if="draftProduct" class="mt-1 text-xs text-muted" data-test="chosen-product">
          Выбрано: {{ draftProduct.name }}
        </p>
      </div>

      <div class="flex flex-wrap items-center gap-2">
        <input
          v-model="draftAmount"
          type="number"
          min="0.001"
          step="0.001"
          placeholder="кол-во"
          class="w-24 rounded-xl border border-border bg-field px-2 py-1.5 text-sm text-text focus:border-primary focus:outline-none"
          data-test="ingredient-amount-input"
        />
        <span class="text-xs text-muted">
          {{ draftProduct ? PRODUCT_UNIT_LABELS[draftProduct.unit] : '—' }}
        </span>
        <label class="flex items-center gap-1 text-xs text-muted" title="Мясное: в походе считается без вегетарианцев">
          <input
            v-model="draftIsMeat"
            type="checkbox"
            class="h-4 w-4 cursor-pointer accent-[var(--theme-primary)]"
            data-test="ingredient-meat-input"
          />
          мясное
        </label>
        <button
          type="submit"
          :disabled="busy || !draftProduct"
          class="cursor-pointer rounded-xl border border-border px-3 py-1.5 text-sm text-text transition-colors hover:border-primary disabled:cursor-not-allowed disabled:opacity-50"
          data-test="add-ingredient"
        >
          Добавить
        </button>
      </div>
    </form>
  </article>
</template>

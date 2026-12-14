<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue'

import { copyDish, listUserDishes } from '@/api/meals'
import { ApiError } from '@/api/errors'
import DishResultCard from '@/components/meals/DishResultCard.vue'
import {
  SYSTEM_DISH_TEMPLATES,
  dishGroupTitle,
  type DishTemplateCode,
  type UserDishGroup,
} from '@/types/meals'

/**
 * «Кулинарная книга» чужого человека (14.12.2026).
 *
 * Показываем только опубликованное и только непустые группы: книга —
 * исключение из правила «личных разделов в чужом профиле нет», но личного
 * здесь и не видно. Пункт меню появляется лишь при `publishedDishesCount > 0`,
 * однако раздел грузит данные сам: публичные разделы (`public-sections`)
 * к кулинарии не относятся.
 *
 * Карточка — та же, что в поиске, только без автора и дизлайка: автора
 * называет заголовок страницы, а оценивать чужую книгу целиком нечем.
 * «Взять рецепт себе» работает и здесь: копия не уникальна.
 */
const props = withDefaults(
  defineProps<{
    personId: string
    /** Свой профиль: копировать свои рецепты нельзя, сервер ответит 400. */
    canCopy?: boolean
  }>(),
  { canCopy: true },
)

const groups = ref<UserDishGroup[]>([])
const isLoading = ref(false)
const error = ref<string | null>(null)

/** Что сейчас копируется: повторное нажатие не шлёт второй запрос. */
const busyId = ref<string | null>(null)

/** Тост «Скопировано» — как в поиске. */
const toast = ref<string | null>(null)
let toastTimer: ReturnType<typeof setTimeout> | undefined

function messageOf(cause: unknown, fallback: string): string {
  return cause instanceof ApiError ? cause.message : fallback
}

/** Порядок системных групп: Каши, Супы, Салаты, Напитки, «Прочее» последним. */
function orderOf(group: UserDishGroup): number {
  if (group.templateCode === 'other') return 1_000
  const index = SYSTEM_DISH_TEMPLATES.indexOf(group.templateCode as DishTemplateCode)
  return index >= 0 ? index : 500
}

/** Пустые группы не показываем: раздел не должен состоять из заголовков. */
const visibleGroups = computed(() =>
  [...groups.value]
    .filter((group) => group.dishes.length > 0)
    .sort((left, right) => orderOf(left) - orderOf(right)),
)

const isEmpty = computed(() => !isLoading.value && visibleGroups.value.length === 0)

function showToast(text: string): void {
  toast.value = text
  if (toastTimer) clearTimeout(toastTimer)
  toastTimer = setTimeout(() => {
    toast.value = null
  }, 2_000)
}

async function load(): Promise<void> {
  isLoading.value = true
  error.value = null
  groups.value = []

  try {
    const book = await listUserDishes(props.personId)
    groups.value = book.groups
  } catch (cause) {
    error.value = messageOf(cause, 'Не удалось загрузить кулинарную книгу.')
  } finally {
    isLoading.value = false
  }
}

async function copy(dishId: string): Promise<void> {
  busyId.value = dishId
  error.value = null

  try {
    await copyDish(dishId)
    showToast('Скопировано')
  } catch (cause) {
    error.value = messageOf(cause, 'Не удалось взять рецепт.')
  } finally {
    busyId.value = null
  }
}

watch(() => props.personId, () => void load(), { immediate: true })

onUnmounted(() => {
  if (toastTimer) clearTimeout(toastTimer)
})
</script>

<template>
  <div class="flex min-w-0 flex-col gap-4" data-test="person-dishes">
    <p v-if="isLoading" class="text-sm text-muted" data-test="person-dishes-loading">
      Загружаем кулинарную книгу…
    </p>

    <p v-else-if="error" class="text-sm text-red-600" data-test="person-dishes-error">
      {{ error }}
    </p>

    <p
      v-else-if="isEmpty"
      class="rounded-xl border border-dashed border-border p-3 text-sm text-muted"
      data-test="person-dishes-empty"
    >
      Опубликованных рецептов пока нет.
    </p>

    <template v-else>
      <section
        v-for="group in visibleGroups"
        :key="group.id"
        class="min-w-0"
        data-test="person-dishes-group"
      >
        <h3 class="mb-2 text-base font-medium text-text" data-test="person-dishes-group-title">
          {{ dishGroupTitle(group) }}
          <span class="ml-1 text-xs font-normal text-muted">{{ group.dishes.length }}</span>
        </h3>

        <div class="flex flex-col gap-2">
          <DishResultCard
            v-for="dish in group.dishes"
            :key="dish.id"
            :dish="dish"
            :busy="busyId === dish.id"
            :can-copy="canCopy"
            @copy="copy(dish.id)"
          />
        </div>
      </section>
    </template>

    <div
      v-if="toast"
      class="fixed bottom-6 left-1/2 z-50 -translate-x-1/2 rounded-xl bg-text px-4 py-2 text-sm text-bg shadow-lg"
      role="status"
      data-test="person-dishes-toast"
    >
      {{ toast }}
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'

import {
  createDishGroup,
  deleteDishGroup,
  fetchDishGroups,
  moveDishGroup,
  updateDishGroup,
} from '@/api/meals'
import { ApiError } from '@/api/errors'
import { dishGroupTitle, type DishGroup, type DishGroupsResponse } from '@/types/meals'

/**
 * «Группы кулинарной книги» (14.12.2026).
 *
 * Заказчик: личные группы рецептов — как группировка снаряжения: создать,
 * переименовать, удалить и переставить. Системные группы (Каши, Супы,
 * Салаты, Напитки, Прочее) — не пользовательские: их нельзя переименовать
 * или удалить, в модалке они показаны списком с пометкой «системная»,
 * чтобы было видно, куда встанет новая личная группа.
 *
 * **«Прочее» — приёмник.** При удалении личной группы её рецепты уезжают
 * туда, поэтому подсказка об этом стоит прямо у кнопки удаления.
 *
 * **Порядок — стрелками**, как у групп снаряжения: на телефоне стрелка
 * работает так же, как мышью, и не требует отдельного кода перетаскивания.
 *
 * Все ручки отвечают списком групп целиком, поэтому после каждого действия
 * модалка берёт ответ сервера, а не склеивает его у себя.
 */
const props = defineProps<{
  /** Группы, уже загруженные книгой: лишний запрос при открытии не нужен. */
  groups: DishGroup[]
}>()

const emit = defineEmits<{
  /** Закрыть: книга перечитает себя при следующем действии. */
  close: []
  /** Группы изменились: родитель заменяет список и перечитывает блюда. */
  updated: [response: DishGroupsResponse]
}>()

const groups = ref<DishGroup[]>([...props.groups])
const error = ref<string | null>(null)
const busy = ref(false)
const newGroupName = ref('')
const confirmingGroupId = ref<number | null>(null)

/** Системные группы: их не переименовывают и не двигают. */
function isSystem(group: DishGroup): boolean {
  return group.templateCode !== null
}

/** Личные группы — единственные, у которых работают стрелки. */
const movable = computed(() => groups.value.filter((group) => !isSystem(group)))

function messageOf(cause: unknown, fallback: string): string {
  return cause instanceof ApiError ? cause.message : fallback
}

function apply(response: DishGroupsResponse): void {
  groups.value = response.groups
  emit('updated', response)
}

async function run(
  action: () => Promise<DishGroupsResponse>,
  fallback: string,
): Promise<boolean> {
  if (busy.value) return false

  busy.value = true
  error.value = null

  try {
    apply(await action())
    return true
  } catch (cause) {
    error.value = messageOf(cause, fallback)
    return false
  } finally {
    busy.value = false
  }
}

function movableIndex(groupId: number): number {
  return movable.value.findIndex((group) => group.id === groupId)
}

function canMoveUp(group: DishGroup): boolean {
  return !isSystem(group) && movableIndex(group.id) > 0
}

function canMoveDown(group: DishGroup): boolean {
  return !isSystem(group) && movableIndex(group.id) < movable.value.length - 1
}

async function move(group: DishGroup, direction: 'up' | 'down'): Promise<void> {
  await run(() => moveDishGroup(group.id, direction), 'Не удалось переставить группу')
}

/** Переименование по потере фокуса: пустое имя возвращаем, как у вещей. */
async function rename(group: DishGroup, event: Event): Promise<void> {
  const input = event.target as HTMLInputElement
  const name = input.value.trim()

  if (name.length === 0 || name === group.name) {
    input.value = group.name
    return
  }

  const saved = await run(
    () => updateDishGroup(group.id, name),
    'Не удалось переименовать группу',
  )
  if (!saved) input.value = group.name
}

async function addGroup(): Promise<void> {
  const name = newGroupName.value.trim()
  if (name.length === 0 || name.length > 100) return

  const saved = await run(() => createDishGroup(name), 'Не удалось создать группу')
  if (saved) newGroupName.value = ''
}

async function removeGroup(group: DishGroup): Promise<void> {
  confirmingGroupId.value = null

  // Удаление отвечает 204: списка групп в ответе нет, поэтому читаем его
  // заново тем же `GET` — число рецептов в «Прочем» уже другое.
  await run(async () => {
    await deleteDishGroup(group.id)
    return fetchDishGroups()
  }, 'Не удалось удалить группу')
}

function close(): void {
  emit('close')
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') close()
}

onMounted(() => window.addEventListener('keydown', onKeydown))
onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown))
</script>

<template>
  <div
    class="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/30 p-4"
    role="dialog"
    aria-modal="true"
    aria-labelledby="dish-grouping-title"
    data-test="dish-grouping-dialog"
    @click.self="close"
  >
    <div class="flex w-full max-w-2xl flex-col gap-4 rounded-xl border border-border bg-surface p-4">
      <div class="flex items-start justify-between gap-3">
        <div class="flex min-w-0 flex-col gap-1">
          <h3 id="dish-grouping-title" class="text-base font-medium text-text">
            Группы кулинарной книги
          </h3>
          <p class="text-xs text-muted">
            Личные группы собирают рецепты: переложи рецепт в карточке — он переедет вместе
            с составом. Системные группы неизменны, «Прочее» всегда последнее и принимает
            рецепты удалённой группы.
          </p>
        </div>

        <button
          type="button"
          class="shrink-0 cursor-pointer rounded-xl border border-border px-2 py-1 text-xs text-muted transition-colors hover:text-text"
          aria-label="Закрыть"
          data-test="dish-grouping-close"
          @click="close"
        >
          ✕
        </button>
      </div>

      <p v-if="error" class="text-sm text-red-600" data-test="dish-grouping-error">{{ error }}</p>

      <!-- Новая группа встаёт перед «Прочим», порядок потом двигают стрелками -->
      <form class="flex flex-col gap-2 sm:flex-row sm:items-end" @submit.prevent="addGroup">
        <label class="flex min-w-0 flex-1 flex-col gap-1">
          <span class="text-xs text-muted">Новая группа</span>
          <input
            v-model="newGroupName"
            type="text"
            maxlength="100"
            placeholder="Например, «Десерты»"
            class="w-full rounded-xl border border-border bg-field px-3 py-2 text-base text-text transition-colors focus:border-primary focus:outline-none"
            data-test="dish-grouping-new-name"
          />
        </label>

        <button
          type="submit"
          :disabled="busy || newGroupName.trim().length === 0 || newGroupName.trim().length > 100"
          class="cursor-pointer rounded-xl border border-primary bg-primary px-4 py-2 text-sm font-medium text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
          data-test="dish-grouping-add"
        >
          Добавить группу
        </button>
      </form>

      <div class="flex flex-col gap-2">
        <article
          v-for="group in groups"
          :key="group.id"
          class="flex flex-col gap-2 rounded-xl border border-border bg-base p-3"
          data-test="dish-grouping-group"
        >
          <div class="flex flex-wrap items-center gap-2">
            <div v-if="!isSystem(group)" class="flex items-center gap-1">
              <button
                type="button"
                :disabled="busy || !canMoveUp(group)"
                class="cursor-pointer rounded-lg border border-border px-2 py-0.5 text-xs text-muted transition-colors hover:border-primary hover:text-text disabled:cursor-not-allowed disabled:opacity-40"
                title="Выше"
                data-test="dish-grouping-move-up"
                @click="move(group, 'up')"
              >
                ↑
              </button>
              <button
                type="button"
                :disabled="busy || !canMoveDown(group)"
                class="cursor-pointer rounded-lg border border-border px-2 py-0.5 text-xs text-muted transition-colors hover:border-primary hover:text-text disabled:cursor-not-allowed disabled:opacity-40"
                title="Ниже"
                data-test="dish-grouping-move-down"
                @click="move(group, 'down')"
              >
                ↓
              </button>
            </div>

            <input
              :value="group.name"
              type="text"
              maxlength="100"
              :disabled="busy || isSystem(group)"
              class="min-w-0 flex-1 rounded-lg border border-border bg-field px-2 py-1 text-sm text-text transition-colors focus:border-primary focus:outline-none disabled:opacity-60"
              :aria-label="`Название группы «${dishGroupTitle(group)}»`"
              data-test="dish-grouping-name"
              @change="rename(group, $event)"
            />

            <span
              v-if="isSystem(group)"
              class="rounded-lg border border-border px-2 py-0.5 text-xs text-muted"
              data-test="dish-grouping-system"
            >
              системная
              <template v-if="group.templateCode === 'other'">, всегда последнее</template>
            </span>

            <template v-else-if="confirmingGroupId === group.id">
              <span class="text-xs text-muted">Удалить? Рецепты перейдут в «Прочее»</span>
              <button
                type="button"
                :disabled="busy"
                class="cursor-pointer rounded-xl border border-red-600 px-2 py-1 text-xs text-red-600 transition-colors hover:bg-red-600 hover:text-white disabled:opacity-50"
                data-test="dish-grouping-delete-confirm"
                @click="removeGroup(group)"
              >
                Да
              </button>
              <button
                type="button"
                class="cursor-pointer rounded-xl border border-border px-2 py-1 text-xs text-muted transition-colors hover:text-text"
                data-test="dish-grouping-delete-cancel"
                @click="confirmingGroupId = null"
              >
                Нет
              </button>
            </template>

            <button
              v-else
              type="button"
              :disabled="busy"
              class="cursor-pointer rounded-xl border border-border px-2 py-1 text-xs text-muted transition-colors hover:border-red-600 hover:text-red-600 disabled:opacity-50"
              data-test="dish-grouping-delete"
              @click="confirmingGroupId = group.id"
            >
              Удалить
            </button>
          </div>

          <p class="text-xs text-muted" data-test="dish-grouping-count">
            <template v-if="group.dishCount === 0">Рецептов нет</template>
            <template v-else>
              {{ group.dishCount }}
              {{ group.dishCount === 1 ? 'рецепт' : group.dishCount < 5 ? 'рецепта' : 'рецептов' }}
            </template>
            <template v-if="group.templateCode === 'other'">
              · сюда попадают рецепты без своей группы
            </template>
          </p>
        </article>
      </div>

      <div class="flex justify-end">
        <button
          type="button"
          class="cursor-pointer rounded-xl border border-border px-4 py-2 text-sm text-muted transition-colors hover:text-text"
          data-test="dish-grouping-done"
          @click="close"
        >
          Готово
        </button>
      </div>
    </div>
  </div>
</template>

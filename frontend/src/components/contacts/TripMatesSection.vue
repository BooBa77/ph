<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { RouterLink } from 'vue-router'

import { ApiError } from '@/api/errors'
import {
  excludeTripMate,
  listTripMates,
  restoreTripMate,
  type ContactPerson,
  type TripMate,
} from '@/api/contacts'
import UserAvatar from '@/components/ui/UserAvatar.vue'

/**
 * «Одногруппники» в «Контактах» (30.11.2026).
 *
 * Заказчик: «Добавляем встроенную секцию „Одногруппники“. В эту группу
 * попадают участники, с которыми пользователь сходил в поход, именно
 * сходил, т.е. они оба going и поход завершён. В эту группу нельзя
 * добавлять вручную, но можно исключить. И если исключить кого-то,
 * а потом сходить с ним в поход, он опять добавится».
 *
 * Поэтому на экране нет ни поиска, ни «добавить»: состав считает сервер
 * из походов (`contacts.service.ts`), а у человека здесь только одно
 * действие — «Исключить». Исключение — не удаление: человек вернётся
 * сам после следующего совместного завершённого похода, поэтому строка
 * «исключённые» с «Вернуть» есть — ошибку можно отменить сразу.
 *
 * Открытость секции помнит родитель: в «Контактах» один ключ
 * `ph.contacts.open` на все секции, второй такой же набор здесь не нужен.
 */
defineProps<{ open: boolean }>()

const emit = defineEmits<{ toggle: [event: Event] }>()

const mates = ref<TripMate[]>([])
const excluded = ref<ContactPerson[]>([])

const isLoading = ref(true)
const loadError = ref<string | null>(null)
const actionError = ref<string | null>(null)
const notice = ref<string | null>(null)

/** Подтверждение исключения в два клика: случайное нажатие не уносит человека. */
const confirmingId = ref<string | null>(null)
const busyId = ref<string | null>(null)

function errorText(problem: unknown, fallback: string): string {
  return problem instanceof ApiError ? problem.message : fallback
}

async function load(): Promise<void> {
  isLoading.value = true
  loadError.value = null

  try {
    const response = await listTripMates()
    mates.value = response.mates
    excluded.value = response.excluded
  } catch (problem) {
    loadError.value = errorText(problem, 'Не удалось загрузить одногруппников')
  } finally {
    isLoading.value = false
  }
}

onMounted(load)

/** Дата последнего совместного похода по-русски: «5 декабря 2026». */
function lastTripLabel(tripMate: TripMate): string {
  return new Date(tripMate.lastTripAt).toLocaleDateString('ru-RU', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  })
}

function tripsLabel(count: number): string {
  const last = count % 10
  const tens = count % 100

  if (last === 1 && tens !== 11) return `${count} поход вместе`
  if (last >= 2 && last <= 4 && (tens < 12 || tens > 14)) return `${count} похода вместе`

  return `${count} походов вместе`
}

async function exclude(mate: TripMate): Promise<void> {
  if (busyId.value !== null) return

  if (confirmingId.value !== mate.userId) {
    confirmingId.value = mate.userId
    return
  }

  confirmingId.value = null
  busyId.value = mate.userId
  actionError.value = null
  notice.value = null

  try {
    await excludeTripMate(mate.userId)
    await load()
    notice.value = `«${mate.displayName}» больше не в одногруппниках`
  } catch (problem) {
    actionError.value = errorText(problem, 'Не удалось исключить')
  } finally {
    busyId.value = null
  }
}

async function restore(person: ContactPerson): Promise<void> {
  if (busyId.value !== null) return

  busyId.value = person.userId
  actionError.value = null
  notice.value = null

  try {
    await restoreTripMate(person.userId)
    await load()
    notice.value = `«${person.displayName}» снова в одногруппниках`
  } catch (problem) {
    actionError.value = errorText(problem, 'Не удалось вернуть')
  } finally {
    busyId.value = null
  }
}
</script>

<template>
  <!-- Зелёная секция: походы и люди, с которыми они пройдены. -->
  <details
    :open="open"
    class="mb-3 flex flex-col gap-3 rounded-2xl border border-green-300 bg-green-100 p-3"
    data-test="contacts-trip-mates"
    @toggle="emit('toggle', $event)"
  >
    <summary class="cursor-pointer select-none text-sm font-medium text-green-900">
      <span class="inline-block max-w-full truncate align-bottom">
        Одногруппники
        <span
          v-if="mates.length > 0"
          class="ml-2 rounded-full bg-white px-2 py-0.5 text-xs font-normal text-green-900"
          data-test="trip-mates-count"
        >
          {{ mates.length }}
        </span>
      </span>
    </summary>

    <div class="flex flex-col gap-3 rounded-xl border border-border bg-white p-3">
      <p class="text-xs text-muted" data-test="trip-mates-hint">
        Те, с кем ты вместе прошёл завершённый поход. Список собирается сам:
        добавить сюда вручную нельзя, а исключённый вернётся, если вы сходите
        в поход ещё раз.
      </p>

      <p v-if="isLoading" class="text-sm text-muted" data-test="trip-mates-loading">
        Загружаем…
      </p>
      <p v-else-if="loadError" class="text-sm text-red-600" data-test="trip-mates-error">
        {{ loadError }}
      </p>

      <template v-else>
        <p v-if="actionError" class="text-sm text-red-600" data-test="trip-mates-action-error">
          {{ actionError }}
        </p>
        <p v-if="notice" class="text-sm text-green-700" data-test="trip-mates-notice">
          {{ notice }}
        </p>

        <ul v-if="mates.length > 0" class="flex flex-col gap-2" data-test="trip-mates-list">
          <li
            v-for="mate in mates"
            :key="mate.userId"
            class="flex items-center gap-2 rounded-xl border border-border bg-surface p-2"
            data-test="trip-mate"
          >
            <UserAvatar :src="mate.avatarUrl" :alt="mate.displayName" :size="40" />

            <RouterLink
              :to="{ name: 'person', params: { id: mate.userId } }"
              class="min-w-0 flex-1 truncate text-sm text-text"
            >
              {{ mate.displayName }}
            </RouterLink>

            <span
              class="shrink-0 text-right text-xs text-muted"
              :title="`Последний совместный поход: ${lastTripLabel(mate)}`"
              data-test="trip-mate-meta"
            >
              {{ tripsLabel(mate.tripsCount) }}
            </span>

            <button
              type="button"
              class="shrink-0 cursor-pointer rounded-lg border border-border bg-white px-2 py-1 text-xs transition-colors disabled:opacity-60"
              :class="confirmingId === mate.userId
                ? 'border-red-600 bg-red-600 text-white'
                : 'text-muted hover:border-red-600 hover:text-red-600'"
              :disabled="busyId !== null"
              :aria-label="`Исключить «${mate.displayName}»`"
              data-test="trip-mates-exclude"
              @click="exclude(mate)"
            >
              {{ confirmingId === mate.userId ? 'Точно?' : 'Исключить' }}
            </button>
          </li>
        </ul>

        <p v-else class="text-sm text-muted" data-test="trip-mates-empty">
          Пока никого: одногруппники появятся сами, когда завершится поход,
          в котором вы оба шли.
        </p>

        <!--
          Исключённые — отдельным блоком: человек сам решает, кого не
          видеть, но ошибочное решение отменяется сразу, без ожидания
          следующего похода.
        -->
        <div v-if="excluded.length > 0" class="flex flex-col gap-2" data-test="trip-mates-excluded">
          <h3 class="text-xs font-medium text-muted">Исключённые</h3>

          <div
            v-for="person in excluded"
            :key="person.userId"
            class="flex items-center gap-2 rounded-xl border border-dashed border-border p-2"
            data-test="trip-mates-excluded-item"
          >
            <UserAvatar :src="person.avatarUrl" :alt="person.displayName" :size="32" />
            <span class="min-w-0 flex-1 truncate text-sm text-muted">
              {{ person.displayName }}
            </span>
            <button
              type="button"
              class="shrink-0 cursor-pointer border-0 bg-transparent p-0 text-xs text-muted underline transition-colors hover:text-text disabled:opacity-60"
              :disabled="busyId !== null"
              :aria-label="`Вернуть «${person.displayName}»`"
              data-test="trip-mates-restore"
              @click="restore(person)"
            >
              Вернуть
            </button>
          </div>
        </div>
      </template>
    </div>
  </details>
</template>

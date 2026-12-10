<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'

import { getTripImpressions, saveTripImpression } from '@/api/diary'
import { ApiError } from '@/api/errors'
import type { TripImpressions } from '@/types/diary'

/**
 * «Впечатления» — секция «Гостевой» под альманахом (12.12.2026).
 *
 * Заказчик 07.12.2026 (`almanac.md` §7): «одно сообщение на участника:
 * итоги, благодарности. Поле ввода — на „Гостевой“ под альманахом,
 * подпись „твои впечатления“, форма — чат без вставки картинок; секция
 * сворачиваемая. Добавляются в конец альманаха, после записей дневников,
 * и только по решению автора (после пересборки)».
 *
 * Отсюда устройство:
 *
 * - **Одно сообщение, не лента.** Повторное «Отправить» дописывает ту же
 *   строку (`PUT .../impressions/mine`), а не заводит второе.
 * - **Гость секцию не видит.** Ему сервер отвечает `canWrite = false`,
 *   и компонент не рисует ни поля, ни заголовка: впечатления гостя —
 *   в собранном снимке альманаха.
 * - **Чужого здесь нет.** В секции только своё поле; чужие впечатления
 *   появляются в альманахе после пересборки — так решил заказчик.
 * - **Форма без картинок.** Простая текстовая область и кнопка, без
 *   редактора и без загрузки файлов: это итог, а не рассказ с фото.
 * - **Состояние свёрнутости** — в том же ключе `localStorage`, что у чата
 *   и альманаха (`ph.tripGuestView.open.<tripId>`), своим значением.
 */
const props = defineProps<{
  tripId: string
  /**
   * Счётчик живых событий `scope = 'almanac'`: пересборка автором и чужая
   * правка. Секция перечитывает `GET /impressions`, чтобы метка
   * «в альманахе» не врала.
   */
  liveVersion?: number
}>()

const impressions = ref<TripImpressions | null>(null)
const isLoading = ref(false)
const error = ref<string | null>(null)

const draft = ref('')
const isSaving = ref(false)
const saveError = ref<string | null>(null)

const isOpen = ref(false)
const storageKey = computed(() => `ph.tripGuestView.open.${props.tripId}`)

/**
 * Перечитать секцию.
 *
 * Как и у альманаха: живое событие во время загрузки не теряется —
 * запрос повторяется после текущего, иначе второй кадр (правка сразу
 * после первой) пропал бы.
 */
let pendingReload = false

async function load(): Promise<void> {
  if (isLoading.value) {
    pendingReload = true
    return
  }

  isLoading.value = true
  error.value = null

  try {
    const next = await getTripImpressions(props.tripId)
    impressions.value = next

    // Поле заполняется серверным текстом, только если человек ничего
    // не набирает: живое обновление не должно затирать черновик.
    if (draft.value.trim().length === 0) {
      draft.value = next.mine?.body ?? ''
    }
  } catch (problem) {
    error.value =
      problem instanceof ApiError
        ? problem.message
        : 'Не удалось открыть впечатления. Попробуй ещё раз.'
  } finally {
    isLoading.value = false
  }

  if (pendingReload) {
    pendingReload = false
    void load()
  }
}

function readOpenState(): boolean {
  try {
    const raw = window.localStorage.getItem(storageKey.value)
    if (!raw) return false

    const parsed = JSON.parse(raw) as Record<string, unknown>
    return parsed.impressions === true
  } catch {
    return false
  }
}

function writeOpenState(open: boolean): void {
  try {
    const raw = window.localStorage.getItem(storageKey.value)
    const parsed = raw ? (JSON.parse(raw) as Record<string, unknown>) : {}
    window.localStorage.setItem(
      storageKey.value,
      JSON.stringify({ ...parsed, impressions: open }),
    )
  } catch {
    // Приватный режим или переполненное хранилище: свёрнутость — удобство.
  }
}

function onToggle(event: Event): void {
  const details = event.target as HTMLDetailsElement
  isOpen.value = details.open
  writeOpenState(details.open)
}

onMounted(() => {
  isOpen.value = readOpenState()
  void load()
})
watch(
  () => props.liveVersion,
  (version, previous) => {
    if (version === previous) return
    void load()
  },
)

/** Секция нужна только тому, кто может писать: у гостя её нет вовсе. */
const canWrite = computed(() => impressions.value?.canWrite ?? false)
const mine = computed(() => impressions.value?.mine ?? null)
const canSend = computed(() => draft.value.trim().length > 0 && !isSaving.value)

async function send(): Promise<void> {
  const body = draft.value.trim()
  if (body.length === 0 || isSaving.value) return

  isSaving.value = true
  saveError.value = null

  try {
    impressions.value = await saveTripImpression(props.tripId, body)
    draft.value = impressions.value.mine?.body ?? body
  } catch (problem) {
    saveError.value =
      problem instanceof ApiError
        ? problem.message
        : 'Не удалось сохранить впечатление. Попробуй ещё раз.'
  } finally {
    isSaving.value = false
  }
}

const savedAt = computed(() => {
  const value = mine.value?.updatedAt
  if (!value) return ''

  return new Date(value).toLocaleString('ru-RU', {
    day: 'numeric',
    month: 'long',
    hour: '2-digit',
    minute: '2-digit',
  })
})
</script>

<template>
  <details
    v-if="canWrite"
    :open="isOpen"
    class="rounded-2xl border border-border bg-surface"
    data-test="trip-impressions"
    @toggle="onToggle"
  >
    <summary class="cursor-pointer select-none px-4 py-3 text-sm font-medium text-text">
      Впечатления
    </summary>

    <div class="flex flex-col gap-3 border-t border-border px-4 py-4">
      <p v-if="error" class="text-sm text-muted" data-test="impressions-error">
        {{ error }}
      </p>

      <p v-else-if="isLoading" class="text-sm text-muted" data-test="impressions-loading">
        Открываем впечатления…
      </p>

      <template v-else>
        <p class="text-xs text-muted">
          Итоги похода и благодарности — одно сообщение. Оно появится
          в альманахе после того, как автор похода пересоберёт его.
        </p>

        <label class="flex flex-col gap-1 text-xs text-muted">
          твои впечатления
          <textarea
            v-model="draft"
            rows="4"
            class="w-full resize-y rounded-xl border border-border bg-field px-3 py-2 text-sm text-text transition-colors focus:border-primary focus:outline-none"
            placeholder="Что запомнилось, за что спасибо…"
            data-test="impressions-input"
          />
        </label>

        <div class="flex flex-wrap items-center gap-2">
          <button
            type="button"
            class="cursor-pointer rounded-xl bg-primary px-4 py-2 text-sm font-medium text-white transition-opacity disabled:cursor-not-allowed disabled:opacity-50"
            :disabled="!canSend"
            data-test="impressions-save"
            @click="send"
          >
            {{ isSaving ? 'Сохраняем…' : mine ? 'Сохранить' : 'Отправить' }}
          </button>

          <span
            v-if="mine"
            class="text-[11px] text-muted"
            data-test="impressions-status"
          >
            {{ mine.inSnapshot
              ? `в альманахе · ${savedAt}`
              : 'появится после пересборки альманаха' }}
          </span>
        </div>

        <p v-if="saveError" class="text-sm text-red-600" data-test="impressions-save-error">
          {{ saveError }}
        </p>
      </template>
    </div>
  </details>
</template>

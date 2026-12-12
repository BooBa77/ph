<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'

import { getTripImpressions, saveTripImpression } from '@/api/diary'
import { ApiError } from '@/api/errors'
import type { TripImpressions } from '@/types/diary'

/**
 * «твои впечатления» — поле внутри Альманаха (12.12.2026).
 *
 * Заказчик 12.12.2026: «Секции „Впечатления“ нет — её не планировали».
 * Итоги похода и благодарности — одно сообщение на участника, и живут они
 * **в самом альманахе**, последними строками после «и подводя итоги».
 * Отсюда устройство:
 *
 * - **Это блок, а не секция.** Ни своего `<details>`, ни заголовка,
 *   ни состояния свёрнутости: поле стоит внутри Альманаха и скрывается
 *   вместе с его инструментами («⋯»).
 * - **Одно сообщение, не лента.** Повторное «Сохранить» дописывает ту же
 *   строку (`PUT .../impressions/mine`), а не заводит второе.
 * - **Публикуется сразу.** После сохранения сервер дописывает впечатление
 *   в снимок альманаха; компонент сообщает родителю (`saved`), и тот
 *   перечитывает альманах — вручную пересобирать ничего не нужно.
 * - **Гость поля не видит.** Ему сервер отвечает `canWrite = false`;
 *   чужие впечатления гость читает в альманахе.
 * - **Форма без картинок.** Простая текстовая область и кнопка, без
 *   редактора и загрузки файлов: это итог, а не рассказ с фото.
 */
const props = defineProps<{
  tripId: string
  /**
   * Счётчик живых событий `scope = 'almanac'`: чужая правка или
   * пересборка. Блок перечитывает `GET /impressions`, чтобы статус
   * «в альманахе» не врал.
   */
  liveVersion?: number
}>()

const emit = defineEmits<{ saved: [] }>()

const impressions = ref<TripImpressions | null>(null)
const isLoading = ref(false)
const error = ref<string | null>(null)

const draft = ref('')
const isSaving = ref(false)
const saveError = ref<string | null>(null)

/**
 * Перечитать блок.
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

onMounted(() => {
  void load()
})
watch(
  () => props.liveVersion,
  (version, previous) => {
    if (version === previous) return
    void load()
  },
)

/** Поле нужно только тому, кто может писать: у гостя его нет вовсе. */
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
    // Впечатление уже в снимке альманаха — родитель перечитывает текст.
    emit('saved')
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
  <div
    v-if="canWrite"
    class="flex flex-col gap-3 rounded-2xl border border-border bg-field/40 p-3"
    data-test="trip-impressions"
  >
    <p v-if="error" class="text-sm text-muted" data-test="impressions-error">
      {{ error }}
    </p>

    <p v-else-if="isLoading" class="text-sm text-muted" data-test="impressions-loading">
      Открываем впечатления…
    </p>

    <template v-else>
      <p class="text-xs text-muted">
        Итоги похода и благодарности — одно сообщение. Оно появляется
        в альманахе сразу после сохранения.
      </p>

      <label class="flex flex-col gap-1 text-xs text-muted">
        твои впечатления
        <textarea
          v-model="draft"
          rows="4"
          class="w-full resize-y rounded-xl border border-border bg-surface px-3 py-2 text-sm text-text transition-colors focus:border-primary focus:outline-none"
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
          {{ mine.inSnapshot ? `в альманахе · ${savedAt}` : 'публикуется в альманахе' }}
        </span>
      </div>

      <p v-if="saveError" class="text-sm text-red-600" data-test="impressions-save-error">
        {{ saveError }}
      </p>
    </template>
  </div>
</template>

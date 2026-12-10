<script setup lang="ts">
import { onBeforeUnmount, onMounted } from 'vue'

/**
 * Вопрос о присутствии — неблокирующая модалка (11.12.2026).
 *
 * Владелец: вопрос должен появляться сам в момент старта и окончания похода,
 * а не жить строкой в разделе. «Неблокирующая» — значит человек может её
 * закрыть, не отвечая: Escape, крестик или клик мимо. Тогда вопрос
 * повторится через полчаса (`utils/presencePrompt`), а не при следующем
 * входе и не никогда.
 *
 * Компонент нарочно ничего не решает про поход: он рисует текст и кнопки
 * и говорит родителю, что нажали. Какое действие отправить на сервер и что
 * запомнить в `localStorage`, знает `TripView` — там уже есть вся перекличка.
 */
defineProps<{
  /** Заголовок: «Поход «Витязь» начался…». */
  text: string
  /** Главная кнопка: «Я на маршруте», «Я вернулся». */
  primaryLabel: string
  /** Вторая кнопка: «Ещё не вышел», «Ещё на маршруте». */
  secondaryLabel: string
  /** Идёт отметка: кнопки гаснут, закрытие не мешает. */
  busy?: boolean
  /** Ошибка отметки — остаётся в модалке, чтобы её было видно. */
  error?: string | null
}>()

const emit = defineEmits<{
  primary: []
  secondary: []
  /** Закрыли, не ответив: крестик, Escape или клик мимо. */
  close: []
}>()

/** Escape — привычка из остальных модалок проекта. */
function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') emit('close')
}

onMounted(() => {
  document.addEventListener('keydown', onKeydown)
})

onBeforeUnmount(() => {
  document.removeEventListener('keydown', onKeydown)
})
</script>

<template>
  <div
    class="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
    role="dialog"
    aria-modal="true"
    aria-labelledby="presence-question-text"
    data-test="presence-question"
    @click.self="emit('close')"
  >
    <div class="flex w-full max-w-md flex-col gap-3 rounded-2xl bg-surface p-4 shadow-xl">
      <div class="flex items-start justify-between gap-2">
        <p
          id="presence-question-text"
          class="text-base font-semibold text-text"
          data-test="presence-question-text"
        >
          {{ text }}
        </p>

        <button
          type="button"
          class="shrink-0 cursor-pointer rounded-lg px-1.5 text-lg leading-none text-muted transition-colors hover:text-text"
          aria-label="Закрыть вопрос"
          title="Закрыть"
          data-test="presence-close"
          @click="emit('close')"
        >
          ×
        </button>
      </div>

      <p class="text-xs text-muted">
        Это перекличка, а не факт похода: даты похода отметка не меняет.
      </p>

      <p v-if="error" class="text-sm text-red-600" data-test="presence-error">{{ error }}</p>

      <div class="flex flex-wrap justify-end gap-2">
        <button
          type="button"
          class="cursor-pointer rounded-xl border border-border bg-field px-3 py-1.5 text-sm text-text transition-colors hover:border-primary disabled:opacity-50"
          :disabled="busy"
          data-test="presence-later"
          @click="emit('secondary')"
        >
          {{ secondaryLabel }}
        </button>

        <button
          type="button"
          class="cursor-pointer rounded-xl border border-primary bg-primary px-3 py-1.5 text-sm text-white transition-opacity hover:opacity-90 disabled:opacity-50"
          :disabled="busy"
          data-test="presence-primary"
          @click="emit('primary')"
        >
          {{ busy ? 'Отмечаем…' : primaryLabel }}
        </button>
      </div>
    </div>
  </div>
</template>

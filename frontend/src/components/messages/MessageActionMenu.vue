<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref } from 'vue'

/**
 * Меню действий своего непрочитанного сообщения — три вертикальные точки.
 *
 * Заказчик 02.12.2026: карандаш и крестик отдельной строкой под текстом
 * «очень громоздко»; нужна одна маленькая кнопка сразу за текстом, а по ней
 * вплывают те же две иконки. Поэтому подвал сообщения больше не занимает
 * целую строку: у зафиксированного остаётся только время, у своего
 * непрочитанного — время и «⋯».
 *
 * **Почему `<details>`, а не свой попап.** Меню открывается и закрывается
 * без JS и без глобальных слушателей: в ленте десятки сообщений, и один
 * общий обработчик клика по документу на каждую строку — лишняя работа
 * ради того, что браузер умеет сам. Клик по иконке внутри меню не
 * сворачивает `<details>`: кнопки стоят в его теле, а не в `summary`.
 *
 * **Доступность.** `summary` — настоящая кнопка с подписью «Действия
 * с сообщением»; у иконок есть `title`/`aria-label`, поэтому меню понятно
 * и без наведения. `data-test` сохраняют прежние имена (`message-edit`,
 * `message-delete` / `chat-edit`, `chat-delete`): тесты и живая проверка
 * ищут действия по ним.
 */
const props = defineProps<{
  /** Префикс `data-test`: `message` у личной переписки, `chat` у чата похода. */
  testPrefix: string
}>()

const emit = defineEmits<{ edit: []; delete: [] }>()

const root = ref<HTMLDetailsElement | null>(null)

/** Закрыть меню после выбора: строка уходит в правку или в подтверждение. */
async function close(): Promise<void> {
  await nextTick()
  if (root.value) root.value.open = false
}

function edit(): void {
  emit('edit')
  void close()
}

function remove(): void {
  emit('delete')
  void close()
}

/**
 * `Escape` закрывает меню. Слушатель вешается только на открытое меню:
 * у закрытого ничего не перехватывается.
 */
function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape' && root.value?.open) {
    root.value.open = false
    root.value.querySelector<HTMLElement>('summary')?.focus()
  }
}

onBeforeUnmount(() => {
  document.removeEventListener('keydown', onKeydown)
})

function onToggle(): void {
  if (root.value?.open) {
    document.addEventListener('keydown', onKeydown)
  } else {
    document.removeEventListener('keydown', onKeydown)
  }
}
</script>

<template>
  <details
    ref="root"
    class="message-actions relative shrink-0"
    @toggle="onToggle"
  >
    <summary
      class="flex h-6 w-5 cursor-pointer list-none items-center justify-center rounded-md text-muted transition-colors hover:text-text"
      title="Действия с сообщением"
      aria-label="Действия с сообщением"
      :data-test="`${props.testPrefix}-actions`"
    >
      <svg
        width="16"
        height="16"
        viewBox="0 0 24 24"
        fill="currentColor"
        aria-hidden="true"
      >
        <circle cx="12" cy="5" r="1.7" />
        <circle cx="12" cy="12" r="1.7" />
        <circle cx="12" cy="19" r="1.7" />
      </svg>
    </summary>

    <div
      class="absolute right-0 top-6 z-20 flex items-center gap-1 rounded-lg border border-border bg-surface p-1 shadow-lg"
    >
      <button
        type="button"
        class="cursor-pointer rounded-md p-1 text-muted transition-colors hover:text-text"
        title="Изменить сообщение"
        aria-label="Изменить сообщение"
        :data-test="`${props.testPrefix}-edit`"
        @click="edit"
      >
        <svg
          width="20"
          height="20"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <path d="M12 20h9" />
          <path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z" />
        </svg>
      </button>

      <button
        type="button"
        class="cursor-pointer rounded-md p-1 text-muted transition-colors hover:text-text"
        title="Удалить сообщение"
        aria-label="Удалить сообщение"
        :data-test="`${props.testPrefix}-delete`"
        @click="remove"
      >
        <svg
          width="20"
          height="20"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <path d="M18 6 6 18" />
          <path d="m6 6 12 12" />
        </svg>
      </button>
    </div>
  </details>
</template>

<style scoped>
summary::-webkit-details-marker {
  display: none;
}

summary {
  list-style: none;
}
</style>

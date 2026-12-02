<script setup lang="ts">
import { computed, ref } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'

import { setConversationMuted } from '@/api/conversations'
import { ApiError } from '@/api/errors'
import ConversationThread from '@/components/messages/ConversationThread.vue'
import UserAvatar from '@/components/ui/UserAvatar.vue'
import { useConversationsStore } from '@/stores/conversations'
import type { Conversation } from '@/types/conversations'
import { tripTabOf } from '@/utils/chatTabs'

/**
 * Экран диалога `/messages/:id` — полный чат: шапка, «Назад» и история.
 *
 * **Тело переписки переехало в `ConversationThread`** (01.12.2026). Заказчик
 * попросил чат прямо в профиле человека; второй экземпляр ленты, правки,
 * удаления, «Прочитано» и денежных карточек означал бы второй мессенджер.
 * Поэтому общее тело живёт в компоненте, а экран остаётся его полным
 * вариантом: шапка с собеседником или походом, возврат и настройка
 * уведомлений. На экране, как и раньше, диалог отмечается прочитанным
 * сразу при открытии — это поведение задаёт `readOnVisible = false`
 * у компонента (по умолчанию).
 *
 * **Полный и короткий чат** (02.12.2026). Это канонический экран для
 * мобильника: история 50 сообщений и «Показать более ранние». Короткая
 * версия — в профиле человека, последние 5 без истории. Галочка
 * «Уведомлять об этом чате» осталась только у групповых чатов похода:
 * у личного диалога она убрана решением заказчика (уведомления по p2p
 * будут в свойствах переписки — отдельной сессией).
 *
 * **Шапка остаётся здесь, а не в компоненте:** у профиля шапки нет —
 * там над перепиской стоит карточка человека, и вторая шапка была бы
 * дублем. Диалог компонент отдаёт наверх событием `update:conversation`,
 * поэтому имя, аватар и ссылка на поход берутся из одного загруженного
 * ответа, а не из второго запроса.
 */
const route = useRoute()
const router = useRouter()

const conversation = ref<Conversation | null>(null)
const isMuting = ref(false)
const muteError = ref<string | null>(null)
const isHiding = ref(false)
const hideError = ref<string | null>(null)

/**
 * Скрытие личного чата идёт через стор переписки: отметка одна на крестик
 * в разделе «Сообщения» и на флаг здесь, а строка колонки должна исчезнуть
 * сразу, не дожидаясь минутного опроса.
 */
const feed = useConversationsStore()

/** id диалога из адреса; компонент сам следит за его сменой. */
const conversationId = computed(() => {
  const id = route.params.id

  return typeof id === 'string' && id.length > 0 ? id : null
})

/** Заголовок шапки: имя собеседника или название чата. */
const heading = computed(
  () => conversation.value?.peer?.displayName ?? conversation.value?.title ?? '',
)

/** Ссылка на поход для чата похода — в нужную вкладку. */
const tripLink = computed(() => {
  const row = conversation.value

  if (!row?.tripId) return null

  const tab = tripTabOf(row.kind)

  return { path: `/trips/${row.tripId}`, query: tab ? { tab } : {} }
})

/**
 * Переключить «Уведомлять об этом чате».
 *
 * Состояние меняем после ответа сервера: галочка — настройка, и показать её
 * снятой, не сохранив, значит соврать. При ошибке возвращаем как было.
 */
async function toggleMuted(): Promise<void> {
  const row = conversation.value

  if (!row || isMuting.value) return

  const next = !row.muted

  isMuting.value = true
  muteError.value = null

  try {
    await setConversationMuted(row.id, next)
    conversation.value = { ...row, muted: next }
  } catch (problem) {
    muteError.value =
      problem instanceof ApiError ? problem.message : 'Не удалось изменить уведомления'
    conversation.value = { ...row }
  } finally {
    isMuting.value = false
  }
}

/**
 * «Показывать чат в уведомлениях» (02.12.2026).
 *
 * Флаг ставит ту же отметку `hidden_at`, что крестик у строки в колонке:
 * снятый флаг — чат исчезнет из «Сообщений», пока в нём не появится новое
 * непрочитанное. Состояние меняем после ответа сервера: галочка — настройка,
 * и показать её снятой, не сохранив, значит соврать.
 */
async function toggleShown(): Promise<void> {
  const row = conversation.value

  if (!row || isHiding.value) return

  const nextHidden = !row.hidden

  isHiding.value = true
  hideError.value = null

  try {
    await feed.setHidden(row.id, nextHidden)
    conversation.value = { ...row, hidden: nextHidden }
  } catch (problem) {
    hideError.value =
      problem instanceof ApiError
        ? problem.message
        : 'Не удалось изменить показ чата в разделе'
  } finally {
    isHiding.value = false
  }
}

function back(): void {
  router.back()
}
</script>

<template>
  <section class="flex flex-col gap-3" data-test="message-screen">
    <button
      type="button"
      class="self-start cursor-pointer text-sm text-muted transition-colors hover:text-text"
      data-test="message-back"
      @click="back"
    >
      ← Назад
    </button>

    <!-- Шапка: с кем и о каком походе -->
    <header
      v-if="conversation"
      class="flex flex-wrap items-center gap-3 rounded-xl border border-border bg-surface px-4 py-3"
      data-test="message-header"
    >
      <!--
        Собеседник кликабелен (заказчик, 02.12.2026): из переписки можно
        перейти в его профиль. У чата похода человека в шапке нет — там
        остаётся название чата и ссылка на поход.
      -->
      <RouterLink
        v-if="conversation.peer"
        :to="{ name: 'person', params: { id: conversation.peer.id } }"
        class="shrink-0"
        :aria-label="`Профиль: ${conversation.peer.displayName}`"
        data-test="message-peer-avatar"
      >
        <UserAvatar
          :src="conversation.peer.avatarUrl"
          :alt="conversation.peer.displayName"
          :size="40"
        />
      </RouterLink>

      <div class="flex min-w-0 flex-col">
        <RouterLink
          v-if="conversation.peer"
          :to="{ name: 'person', params: { id: conversation.peer.id } }"
          class="min-w-0 truncate text-lg font-semibold text-text underline-offset-2 transition-colors hover:text-primary hover:underline"
          data-test="message-peer"
        >
          {{ heading }}
        </RouterLink>

        <h1
          v-else
          class="truncate text-lg font-semibold text-text"
          data-test="message-title"
        >
          {{ heading }}
        </h1>

        <RouterLink
          v-if="tripLink"
          :to="tripLink"
          class="truncate text-xs text-muted underline-offset-2 hover:text-text hover:underline"
          data-test="message-trip"
        >
          {{ conversation.tripTitle ?? 'Поход' }}
        </RouterLink>
      </div>

      <!--
        Личный чат (02.12.2026): не «уведомлять», а «показывать в разделе».
        Флаг ставит ту же отметку, что крестик в правой колонке; скрытый чат
        вернётся сам, когда придёт новое сообщение, и снова спрячется после
        прочтения. У групповых чатов похода остаётся заглушение уведомлений.
      -->
      <label
        v-if="conversation.kind === 'direct'"
        class="ml-auto flex cursor-pointer items-center gap-2 text-xs text-muted"
      >
        <input
          type="checkbox"
          class="h-4 w-4 cursor-pointer accent-primary"
          :checked="!conversation.hidden"
          :disabled="isHiding"
          data-test="message-shown"
          @change="toggleShown"
        />
        Показывать чат в уведомлениях
      </label>

      <label
        v-else
        class="ml-auto flex cursor-pointer items-center gap-2 text-xs text-muted"
      >
        <input
          type="checkbox"
          class="h-4 w-4 cursor-pointer accent-primary"
          :checked="!conversation.muted"
          :disabled="isMuting"
          data-test="message-mute"
          @change="toggleMuted"
        />
        Уведомлять об этом чате
      </label>
    </header>

    <p v-if="muteError" class="text-xs text-muted" data-test="message-mute-error">
      {{ muteError }}
    </p>

    <p v-if="hideError" class="text-xs text-muted" data-test="message-hide-error">
      {{ hideError }}
    </p>

    <ConversationThread
      :conversation-id="conversationId"
      @update:conversation="conversation = $event"
    />
  </section>
</template>

<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'

import { listConversationMessages, sendConversationMessage } from '@/api/conversations'
import { ApiError } from '@/api/errors'
import { listObjectsByIds } from '@/api/objects'
import { listUsersByIds } from '@/api/users'
import UserAvatar from '@/components/ui/UserAvatar.vue'
import { useAuthStore } from '@/stores/auth'
import { useOfflineStore } from '@/stores/offline'
import { useConversationsStore } from '@/stores/conversations'
import type { Conversation } from '@/types/conversations'
import type { TripMessage } from '@/types/trips'
import {
  conversationSubtitle,
  conversationTime,
  canHideConversation,
} from '@/utils/conversations'
import {
  extractObjectIds,
  extractUserIds,
  markdownToHtml,
  objectToken,
  userToken,
  type MentionLinks,
  type MentionNames,
} from '@/utils/markdown'

/**
 * Строка личного чата в разделе «Сообщения» (02.12.2026).
 *
 * Заказчик: в правой колонке — все p2p-диалоги, включая прочитанные;
 * строка сама и есть уведомление, отдельных карточек-дублей нет. Свёрнутая
 * строка показывает аватар, имя, последнюю строку, время и число
 * непрочитанных; раскрытая — последние три сообщения и быстрое поле ответа.
 *
 * **Прочтение.** Свёрнутая строка не читает: иначе весь список прочитался бы
 * сам при загрузке. Раскрытая — читает, но только когда реально видна
 * (`IntersectionObserver`, тот же приём, что в профиле). Пришло сообщение,
 * пока чат раскрыт и виден, — читается сразу; свернул, ничего не
 * откатывается: прочитанное остаётся прочитанным.
 *
 * **Скрытие.** Крестик есть только у прочитанной **свёрнутой** строки:
 * скрыть непрочитанное значило бы спрятать уведомление, а у раскрытой
 * крестик попадал под курсор при сворачивании и срабатывал сам (замечание
 * заказчика 02.12.2026). Отметка та же, что у флага «Показывать чат
 * в разделе» в шапке `/messages/:id`.
 */
const props = defineProps<{
  row: Conversation
  expanded: boolean
  /** Префикс `data-test`: у колонки `rail`, у мобильной панели `mobile-messages`. */
  testPrefix: string
}>()

const emit = defineEmits<{ toggle: [] }>()

const feed = useConversationsStore()
const offline = useOfflineStore()
const auth = useAuthStore()

/** Последние три сообщения раскрытой строки. */
const messages = ref<TripMessage[]>([])
const isLoadingMessages = ref(false)
const isSending = ref(false)
const isHiding = ref(false)
const error = ref<string | null>(null)
const draft = ref('')

const rootEl = ref<HTMLElement | null>(null)
const bodyEl = ref<HTMLElement | null>(null)

/** Имена и адреса упоминаний — как в переписке, чтобы не показывать токен. */
const mentionNames = ref<MentionNames>({})
const mentionLinks = ref<MentionLinks>({})
const resolvedMentions = new Set<string>()

let observer: IntersectionObserver | null = null

const heading = computed(
  () => props.row.peer?.displayName ?? props.row.title ?? 'Диалог',
)

const subtitle = computed(() => conversationSubtitle(props.row))

const time = computed(() => conversationTime(props.row.lastMessage?.createdAt))

const unread = computed(() => props.row.unreadCount)

const canHide = computed(() => canHideConversation(props.row))

const isUnread = computed(() => unread.value > 0)

const myId = computed(() => auth.user?.id ?? null)

function isOwn(message: TripMessage): boolean {
  return message.senderId !== null && message.senderId === myId.value
}

/** Автор реплики в раскрытии: у личного чата либо «Вы», либо имя собеседника. */
function authorOf(message: TripMessage): string {
  if (message.isSystem) return ''
  if (isOwn(message)) return 'Вы'

  return message.senderName ?? props.row.peer?.displayName ?? 'Собеседник'
}

function messageHtml(message: TripMessage): string {
  return markdownToHtml(message.body, mentionNames.value, mentionLinks.value)
}

/** Блок строки виден на экране хотя бы частично. */
function isOnScreen(): boolean {
  const el = rootEl.value

  if (!el) return false

  const rect = el.getBoundingClientRect()
  const height = window.innerHeight || document.documentElement.clientHeight

  return rect.bottom > 0 && rect.top < height
}

/**
 * Подтянуть имена упоминаний в загруженных сообщениях.
 *
 * Токены в базе не меняются (решение части 4), поэтому имена нужны и здесь:
 * иначе раскрытая строка показала бы `[[object:716]]`. Каждый токен
 * опрашивается один раз за жизнь строки.
 */
async function resolveMentions(): Promise<void> {
  if (!offline.isOnline) return

  const text = messages.value.map((message) => message.body).join('\n')
  const objectIds = extractObjectIds(text).filter(
    (id) => !resolvedMentions.has(objectToken(id)),
  )
  const userIds = extractUserIds(text).filter(
    (id) => !resolvedMentions.has(userToken(id)),
  )

  if (objectIds.length === 0 && userIds.length === 0) return

  const tokens = [...objectIds.map(objectToken), ...userIds.map(userToken)]
  for (const token of tokens) resolvedMentions.add(token)

  try {
    const [objects, users] = await Promise.all([
      objectIds.length > 0 ? listObjectsByIds(objectIds) : Promise.resolve([]),
      userIds.length > 0 ? listUsersByIds(userIds) : Promise.resolve([]),
    ])

    const names: MentionNames = { ...mentionNames.value }
    const links: MentionLinks = { ...mentionLinks.value }

    for (const object of objects) {
      names[objectToken(object.id)] = object.name
      if (object.url) links[objectToken(object.id)] = object.url
    }

    for (const user of users) {
      names[userToken(user.id)] = user.displayName
      links[userToken(user.id)] = `/people/${user.id}`
    }

    mentionNames.value = names
    mentionLinks.value = links
  } catch {
    for (const token of tokens) resolvedMentions.delete(token)
  }
}

/** Последние три сообщения раскрытой строки. */
async function loadMessages(): Promise<void> {
  if (isLoadingMessages.value) return

  isLoadingMessages.value = true
  error.value = null

  try {
    const page = await listConversationMessages(props.row.id, { limit: 3 })

    messages.value = page.messages
    await resolveMentions()
  } catch (problem) {
    error.value =
      problem instanceof ApiError ? problem.message : 'Не удалось загрузить сообщения'
  } finally {
    isLoadingMessages.value = false
  }
}

/**
 * Отметить чат прочитанным: раскрыт и виден.
 *
 * Через стор, а не прямым запросом: счётчик секции и строка обязаны
 * обнулиться там же, где живёт отметка. Ошибку глотаем — непрочитанное
 * не повод не показывать переписку, следующий опрос поправит.
 */
async function markRead(): Promise<void> {
  if (unread.value === 0) return

  try {
    await feed.markRead(props.row)
  } catch {
    // См. комментарий выше.
  }
}

/** Раскрытая и видимая строка читает; свёрнутая — нет. */
function considerRead(): void {
  if (!props.expanded) return
  if (!isOnScreen()) return

  void markRead()
}

/**
 * Наблюдать за видимостью раскрытого тела строки.
 *
 * Без `IntersectionObserver` (jsdom, старый браузер) считаем видимым: иначе
 * в тестах и на древнем браузере чат не прочитался бы никогда.
 */
async function setupObserver(): Promise<void> {
  observer?.disconnect()
  observer = null

  await nextTick()

  if (!props.expanded) return

  if (typeof IntersectionObserver === 'undefined') {
    // Как в переписке профиля: без наблюдателя считаем блок видимым, иначе
    // на старом браузере (и в jsdom) раскрытый чат не прочитался бы никогда.
    void markRead()
    return
  }

  observer = new IntersectionObserver(
    (entries) => {
      if (entries.some((entry) => entry.isIntersecting)) considerRead()
    },
    { threshold: 0.2 },
  )

  if (bodyEl.value) observer.observe(bodyEl.value)
}

function teardownObserver(): void {
  observer?.disconnect()
  observer = null
}

/**
 * Скрыть чат крестиком. Крестик нарисован только у прочитанного, но и здесь
 * проверяем: случайный вызов не должен спрятать непрочитанное уведомление.
 */
async function hide(): Promise<void> {
  if (!canHide.value || isHiding.value) return

  isHiding.value = true
  error.value = null

  try {
    await feed.setHidden(props.row.id, true)
  } catch (problem) {
    error.value =
      problem instanceof ApiError ? problem.message : 'Не удалось скрыть чат'
  } finally {
    isHiding.value = false
  }
}

/** Быстрый ответ: отправили — значит прочитали. */
async function send(): Promise<void> {
  const body = draft.value.trim()

  if (!body || isSending.value) return

  isSending.value = true
  error.value = null

  try {
    const message = await sendConversationMessage(props.row.id, body)

    messages.value = [...messages.value, message].slice(-3)
    draft.value = ''
    feed.rememberMessage(props.row.id, message)
    await resolveMentions()

    if (props.expanded) await markRead()
  } catch (problem) {
    error.value =
      problem instanceof ApiError ? problem.message : 'Не удалось отправить сообщение'
  } finally {
    isSending.value = false
  }
}

/** Раскрыли — загрузить последние сообщения и включить наблюдатель. */
watch(
  () => props.expanded,
  async (expanded) => {
    if (!expanded) {
      teardownObserver()
      return
    }

    error.value = null
    await loadMessages()
    await setupObserver()
  },
  { immediate: true },
)

/** Новое сообщение в раскрытой и видимой строке читается сразу. */
watch(
  () => props.row.unreadCount,
  (value) => {
    if (value > 0) considerRead()
  },
)

/** Пришло новое сообщение — обновить раскрытие без F5. */
watch(
  () => props.row.lastMessage?.id,
  () => {
    if (props.expanded) void loadMessages()
  },
)

onUnmounted(teardownObserver)
</script>

<template>
  <article
    ref="rootEl"
    class="rounded-xl border bg-bg"
    :class="isUnread ? 'border-primary/50' : 'border-border'"
    :data-test="`${testPrefix}-chat-${row.id}`"
  >
    <div class="flex items-start gap-2 px-2 py-2">
      <button
        type="button"
        class="flex min-w-0 flex-1 cursor-pointer items-start gap-2 text-left"
        :aria-expanded="expanded"
        :data-test="`${testPrefix}-chat-toggle-${row.id}`"
        @click="emit('toggle')"
      >
        <UserAvatar
          :src="row.peer?.avatarUrl ?? null"
          :alt="heading"
          :size="32"
        />

        <span class="min-w-0 flex-1">
          <span class="flex items-baseline gap-2">
            <span
              class="truncate text-sm text-text"
              :class="isUnread ? 'font-semibold' : 'font-medium'"
              :data-test="`${testPrefix}-chat-name-${row.id}`"
            >
              {{ heading }}
            </span>
            <span class="ml-auto shrink-0 text-xs text-muted">
              {{ time }}
            </span>
          </span>

          <span
            class="mt-0.5 block truncate text-xs text-muted"
            :data-test="`${testPrefix}-chat-subtitle-${row.id}`"
          >
            {{ subtitle }}
          </span>
        </span>

        <span
          v-if="isUnread"
          class="shrink-0 rounded-full bg-primary px-1.5 text-xs font-medium text-white"
          :data-test="`${testPrefix}-chat-unread-${row.id}`"
        >
          {{ unread }}
        </span>
      </button>

      <!--
        Крестик — только у прочитанного и только у свёрнутой строки
        (замечание заказчика 02.12.2026): при сворачивании он появлялся
        под курсором и тот же клик скрывал чат. Раскрытая строка крестика
        не показывает — скрыть можно после сворачивания.
        Стоит вне кнопки раскрытия, иначе вложенная кнопка ломала бы клик
        по строке.
      -->
      <button
        v-if="canHide && !expanded"
        type="button"
        class="shrink-0 cursor-pointer rounded-md p-1 text-muted transition-colors hover:text-text disabled:cursor-not-allowed disabled:opacity-50"
        title="Скрыть чат из раздела"
        aria-label="Скрыть чат из раздела"
        :disabled="isHiding"
        :data-test="`${testPrefix}-chat-hide-${row.id}`"
        @click="hide()"
      >
        <svg
          width="16"
          height="16"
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

    <div
      v-if="expanded"
      ref="bodyEl"
      class="flex flex-col gap-2 border-t border-border px-2 pb-2 pt-2"
      :data-test="`${testPrefix}-chat-body-${row.id}`"
    >
      <p v-if="error" class="text-xs text-red-600" :data-test="`${testPrefix}-chat-error`">
        {{ error }}
      </p>

      <p v-if="isLoadingMessages" class="text-xs text-muted">Загружаем…</p>

      <p
        v-else-if="messages.length === 0"
        class="text-xs text-muted"
        :data-test="`${testPrefix}-chat-empty-${row.id}`"
      >
        Пока пусто — напиши первым.
      </p>

      <ol v-else class="flex flex-col gap-1">
        <li
          v-for="message in messages"
          :key="message.id"
          class="rounded-lg bg-field px-2 py-1"
        >
          <span
            v-if="!message.isSystem"
            class="block text-xs font-medium text-text"
          >
            {{ authorOf(message) }}
          </span>
          <span
            class="chat-message block text-xs leading-relaxed text-text"
            v-html="messageHtml(message)"
          />
        </li>
      </ol>

      <form class="flex gap-1" @submit.prevent="send">
        <input
          v-model="draft"
          type="text"
          class="min-w-0 flex-1 rounded-lg border border-border bg-field px-2 py-1 text-xs text-text outline-none focus:border-primary"
          placeholder="Ответить…"
          aria-label="Быстрый ответ"
          :data-test="`${testPrefix}-chat-reply-input-${row.id}`"
        />
        <button
          type="submit"
          class="cursor-pointer rounded-lg border border-border px-2 py-1 text-xs text-text disabled:cursor-not-allowed disabled:opacity-50"
          :disabled="!draft.trim() || isSending"
          :data-test="`${testPrefix}-chat-reply-send-${row.id}`"
        >
          →
        </button>
      </form>

      <RouterLink
        :to="{ name: 'messages', params: { id: row.id } }"
        class="self-start text-xs text-primary underline-offset-2 hover:underline"
        :data-test="`${testPrefix}-chat-open-${row.id}`"
      >
        Открыть чат
      </RouterLink>
    </div>
  </article>
</template>

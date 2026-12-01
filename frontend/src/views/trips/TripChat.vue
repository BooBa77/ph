<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'

import { setConversationMuted } from '@/api/conversations'
import { ApiError } from '@/api/errors'
import {
  deleteTripMessage,
  editTripMessage,
  listTripChats,
  listTripMessages,
  markTripChatRead,
  sendTripMessage,
} from '@/api/trips'
import MarkdownEditor from '@/components/ui/MarkdownEditor.vue'
import UserAvatar from '@/components/ui/UserAvatar.vue'
import { useAuthStore } from '@/stores/auth'
import { useConversationsStore } from '@/stores/conversations'
import { markdownToHtml } from '@/utils/markdown'
import { CHAT_KIND_LABELS, type ChatKind, type SystemChatUser, type TripChat as ChatInfo, type TripMessage } from '@/types/trips'

/**
 * Чат похода: гостевой — на «Гостевой», членский — на «Участниках».
 *
 * Переписка на бэкенде готова с Ф1; здесь только экран: страница сообщений,
 * отправка и системные сообщения. Отдельной вкладки «Чаты» нет — цель,
 * к которой шли с самого начала: чат живёт внутри своей вкладки
 * (`tabs.md` §7).
 *
 * **Действия в сообщениях** (денежные подтверждения) сюда не рисуются:
 * они нужны Бухгалтерии, а не походному чату. Ответ приходит в DTO, но
 * кнопок «Да/Нет» здесь нет.
 *
 * **Галочка «Уведомлять об этом чате»** (23.11.2026) — та же настройка,
 * что «Скрыть чат» в правой колонке: `conversation_members.muted_at`.
 * Заказчик просил её и под самим чатом. Сам чат открыт по паре
 * «поход + вид», а галочке нужен id диалога, поэтому список чатов
 * похода читается отдельно (`GET /trips/:id/chats`); там же приходит
 * текущее состояние. Гостю публичного похода галочка не показывается:
 * глушить ему нечего, а ручка ответила бы 403.
 */
const props = withDefaults(
  defineProps<{ tripId: string; kind: ChatKind; active?: boolean }>(),
  { active: true },
)

const messages = ref<TripMessage[]>([])
const chat = ref<ChatInfo | null>(null)
const isLoading = ref(true)
const isSending = ref(false)
const isMuting = ref(false)
const error = ref<string | null>(null)
const muteError = ref<string | null>(null)
const draft = ref('')

const listEl = ref<HTMLElement | null>(null)

/**
 * Правка и удаление своего сообщения в чате похода (25.11.2026).
 *
 * Те же правила, что на экране диалога: правится одна строка за раз, чужое
 * и системное не трогается, денежные сообщения сервер не даст править.
 * Подтверждение удаления — на месте, а не `window.confirm`: нативный диалог
 * блокирует вкладку и живую проверку через CDP.
 */
const editingId = ref<string | null>(null)
const editDraft = ref('')
const isSavingEdit = ref(false)
const deletingId = ref<string | null>(null)
const isDeleting = ref(false)

const auth = useAuthStore()

/** Мой id: по нему отличаем свои сообщения от чужих. */
const myId = computed(() => auth.user?.id ?? null)

const title = computed(() => CHAT_KIND_LABELS[props.kind])

/** Своё ли сообщение: системное автора не имеет и своим не бывает. */
function isOwn(message: TripMessage): boolean {
  return message.senderId !== null && message.senderId === myId.value
}

/**
 * Зафиксировано ли сообщение (02.12.2026).
 *
 * Правило заказчика: править и удалять можно только непрочитанное.
 * «Прочитано» здесь — всё, что создано не позже последней отметки другого
 * участника (`othersLastReadAt` из `GET /trips/:id/chats`): автор читателем
 * не считается. Метка обновляется кадром `read` — без него карандаш у автора
 * исчезал бы только после F5.
 */
function isFixed(message: TripMessage): boolean {
  const readAt = chat.value?.othersLastReadAt

  return readAt !== null && readAt !== undefined && message.createdAt <= readAt
}

/** Можно ли править и удалять: только своё, непрочитанное и только реплику. */
function canModify(message: TripMessage): boolean {
  if (message.isSystem || !isOwn(message)) return false
  if (isFixed(message)) return false

  return message.action === null || message.action === undefined
}

function startEdit(message: TripMessage): void {
  if (!canModify(message) || isSavingEdit.value) return

  editingId.value = message.id
  editDraft.value = message.body
  deletingId.value = null
  error.value = null
}

function cancelEdit(): void {
  editingId.value = null
  editDraft.value = ''
}

/**
 * Сохранить правку: ответ ручки — уже новое сообщение, история не
 * перечитывается. Собеседнику текст приходит кадром `message_updated`.
 */
async function saveEdit(): Promise<void> {
  const messageId = editingId.value
  const body = editDraft.value.trim()

  if (!messageId || !body || isSavingEdit.value) return

  isSavingEdit.value = true
  error.value = null

  try {
    const updated = await editTripMessage(
      props.tripId,
      props.kind,
      messageId,
      body,
    )

    messages.value = messages.value.map((message) =>
      message.id === updated.id ? updated : message,
    )
    editingId.value = null
    editDraft.value = ''
  } catch (problem) {
    error.value =
      problem instanceof ApiError ? problem.message : 'Не удалось изменить сообщение'
  } finally {
    isSavingEdit.value = false
  }
}

function askDelete(message: TripMessage): void {
  if (!canModify(message) || isDeleting.value) return

  deletingId.value = message.id
  editingId.value = null
  error.value = null
}

function cancelDelete(): void {
  deletingId.value = null
}

/** Удалить сообщение физически: строки в базе и в списке больше нет. */
async function confirmDelete(): Promise<void> {
  const messageId = deletingId.value

  if (!messageId || isDeleting.value) return

  isDeleting.value = true
  error.value = null

  try {
    await deleteTripMessage(props.tripId, props.kind, messageId)

    messages.value = messages.value.filter((message) => message.id !== messageId)
    deletingId.value = null
  } catch (problem) {
    error.value =
      problem instanceof ApiError ? problem.message : 'Не удалось удалить сообщение'
  } finally {
    isDeleting.value = false
  }
}

/** Время реплики: «14:05». У системной строки рядом ещё и дата. */
function time(iso: string): string {
  return new Date(iso).toLocaleTimeString('ru-RU', {
    hour: '2-digit',
    minute: '2-digit',
  })
}

/**
 * Дата и время системной строки: «27.11.2026 19:29» (27.11.2026).
 *
 * Заказчик: «даты в системных сообщениях в чатах похода нужно в одну строку
 * {текст} + дата + время». Раньше время стояло отдельной строкой под текстом
 * и без даты: по истории за несколько дней не понять, когда это было.
 * У обычных реплик дата по-прежнему не нужна — они идут подряд, и время
 * рядом с именем читается без шума.
 */
function dateTime(iso: string): string {
  const date = new Date(iso).toLocaleDateString('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  })

  return `${date} ${time(iso)}`
}

/**
 * Тело сообщения — markdown. Имена объектов не подставляем: в чате
 * ссылки на объекты не нужны, а лишний запрос за ними — на каждое
 * сообщение.
 */
function bodyHtml(message: TripMessage): string {
  return markdownToHtml(message.body, {}, {})
}

/**
 * Аватарка при наведении на имя в системном сообщении (28.11.2026).
 *
 * Заказчик: «все имена в системных сообщениях в чатах будут кликабельными
 * со всплывающей аватаркой при наведении». Карточку рисуем один раз на чат,
 * а не у каждой ссылки: сообщений много, и подсказка нужна только той,
 * на которую сейчас смотрят.
 */
const hoveredPerson = ref<{
  user: SystemChatUser
  left: number
  top: number
} | null>(null)

function systemUserOf(
  message: TripMessage,
  userId: string,
): SystemChatUser | null {
  return message.system?.users.find((user) => user.id === userId) ?? null
}

function showPerson(
  event: MouseEvent,
  message: TripMessage,
  userId: string,
): void {
  const user = systemUserOf(message, userId)
  if (!user) return

  const rect = (event.currentTarget as HTMLElement).getBoundingClientRect()
  hoveredPerson.value = {
    user,
    left: rect.left + rect.width / 2,
    top: rect.top - 8,
  }
}

function hidePerson(): void {
  hoveredPerson.value = null
}

/**
 * Порядок показа: новые сверху (28.11.2026).
 *
 * Заказчик: «Разворачиваем сортировку в чатах, сперва новые». Внутри
 * `messages` остаётся хронология (её присылает сервер и на ней держатся
 * правка/удаление), а разворачиваем только показ. Так свежая реплика
 * всегда видна без прокрутки — в походном чате это важнее истории.
 */
const displayMessages = computed(() => [...messages.value].reverse())

/**
 * Прокрутка к свежему — вверх, а не вниз.
 *
 * `force` — после загрузки и своей отправки: человек должен увидеть новое.
 * На чужое сообщение уводим к началу, только если он и так читал верх;
 * иначе перечитывание выдернуло бы его из середины истории.
 */
async function scrollToTop(force = false) {
  await nextTick()

  const list = listEl.value
  if (!list) return
  if (force || list.scrollTop <= 24) list.scrollTop = 0
}

async function load() {
  isLoading.value = true
  error.value = null
  editingId.value = null
  editDraft.value = ''
  deletingId.value = null

  try {
    const page = await listTripMessages(props.tripId, props.kind)
    messages.value = page.messages
    await scrollToTop(true)
  } catch (problem) {
    error.value =
      problem instanceof ApiError ? problem.message : 'Не удалось загрузить чат'
  } finally {
    isLoading.value = false
  }
}

async function send() {
  const body = draft.value.trim()
  if (!body || isSending.value) return

  isSending.value = true
  error.value = null

  try {
    const message = await sendTripMessage(props.tripId, props.kind, body)
    messages.value.push(message)
    draft.value = ''
    await scrollToTop(true)
  } catch (problem) {
    error.value =
      problem instanceof ApiError ? problem.message : 'Не удалось отправить сообщение'
  } finally {
    isSending.value = false
  }
}

onMounted(load)

/**
 * Загрузить состояние галочки.
 *
 * Отдельно от сообщений и с глушением ошибки: если список чатов не пришёл,
 * переписка всё равно читается — просто без галочки. Ронять весь чат
 * из-за настройки уведомлений незачем.
 */
async function loadChatState(): Promise<void> {
  try {
    const chats = await listTripChats(props.tripId)
    chat.value = chats.find((row) => row.kind === props.kind) ?? null
  } catch {
    chat.value = null
  }
}

onMounted(loadChatState)

/**
 * Отметить чат прочитанным, пока он открыт на экране (28.11.2026).
 *
 * Заказчик: сообщение видно в чате, а карточка «новое сообщение» в панели
 * всё равно висит — «логический баг». Отметка закрывает её на сервере
 * (`POST /trips/:id/messages/read`) и заодно двигает `last_read_at`.
 *
 * `active` — открыта ли сама секция: у «Гостевой» чат можно свернуть,
 * и тогда карточка о новом сообщении полезна. В остальных вкладках чат
 * всегда раскрыт, поэтому по умолчанию `true`.
 */
async function markSeen(): Promise<void> {
  if (!props.active || chat.value === null) return

  try {
    await markTripChatRead(props.tripId, props.kind)
  } catch {
    // Не смогли отметить — не беда: карточка закроется следующим открытием,
    // а переписка на экране уже прочитана.
  }
}

watch([() => props.active, () => chat.value?.id], () => {
  if (props.active && chat.value !== null) void markSeen()
})

/**
 * Перечитать переписку по чужому сообщению (27.11.2026).
 *
 * Событие `message` — сигнал без DTO: текст и автор у каждого свои по
 * правам, поэтому дотягиваем страницу. Отдельно от `load()`: тот сбрасывает
 * правку и показывает «Загружаем…», а пришедшее сообщение не должно
 * закрывать форму, которую человек уже открыл.
 */
async function reloadMessages(): Promise<void> {
  try {
    const page = await listTripMessages(props.tripId, props.kind)
    messages.value = page.messages
    // Чужое сообщение могло прийти, пока чат был свёрнут: показываем его,
    // только если человек читал верх, — иначе не выдёргиваем из истории.
    await scrollToTop()
  } catch {
    // Следующий кадр, фокус окна или F5 догонят: переписка уже на сервере.
  }
}

/**
 * Переписанный текст в открытом чате (24.11.2026).
 *
 * Поток событий переписки держит стор ленты (`stores/conversations.ts`) —
 * здесь только наблюдатель, своего соединения чат не открывает. Событие
 * `message_updated` значит «сообщение изменилось»: заменяем тело уже
 * показанной строки, а не дописываем вторую. Новое сообщение (27.11.2026)
 * приходит тем же потоком: гость публичного похода не в составе, и раньше
 * до него не доходило даже событие — теперь кадр общий, а текст чат
 * дотягивает сам.
 *
 * Диалог узнаётся по id из `GET /trips/:id/chats`: у чата похода нет
 * своего id в адресе экрана.
 */
const feed = useConversationsStore()

/**
 * Держать ленту, пока чат открыт (25.11.2026).
 *
 * Правая колонка и мобильная панель с 24.11.2026 держат стор уведомлений:
 * до этого поток переписки был открыт и на вкладке чата, а после переезда
 * его перестал открывать кто-либо, и наблюдатель ниже молчал. `hold()`
 * заводит поток на первого держателя и снимает на последнем.
 */
const releaseFeed = feed.hold()

const stopEvents = feed.onEvent((event) => {
  const conversationId = chat.value?.id

  if (!conversationId || String(event.conversationId) !== conversationId) {
    return
  }

  if (event.kind === 'message') {
    void reloadMessages()
    // Чужое сообщение уже видно на экране: карточка в панели лишняя.
    void markSeen()
    return
  }

  if (event.kind === 'read') {
    // Другой участник прочитал чат — мои сообщения до этой минуты
    // зафиксированы, карандаш и жирный уходят без F5. Свою же отметку
    // пропускаем: иначе она зафиксировала бы только что отправленное.
    if (event.actorId === myId.value || chat.value === null) return
    chat.value = { ...chat.value, othersLastReadAt: event.at }
    return
  }

  if (event.kind !== 'message_updated' && event.kind !== 'message_deleted') {
    return
  }

  const { messageId } = event

  if (messageId === undefined) return

  if (event.kind === 'message_deleted') {
    // Удалённой строки в базе нет — убираем её и из списка, а не черкаем.
    messages.value = messages.value.filter((message) => message.id !== messageId)

    if (editingId.value === messageId) cancelEdit()
    if (deletingId.value === messageId) deletingId.value = null

    return
  }

  const { body } = event

  if (body === undefined) return

  messages.value = messages.value.map((message) =>
    message.id === messageId ? { ...message, body } : message,
  )
})

onUnmounted(stopEvents)
onUnmounted(releaseFeed)

/**
 * Переключить «Уведомлять об этом чате».
 *
 * Состояние переключаем после ответа сервера, а не до: галочка — это
 * настройка, и показать её снятой, не сохранив, значит соврать. При ошибке
 * возвращаем её же в прежнее положение.
 */
async function toggleMuted(): Promise<void> {
  if (!chat.value || chat.value.muted === null || isMuting.value) return

  const next = !chat.value.muted

  isMuting.value = true
  muteError.value = null

  try {
    await setConversationMuted(chat.value.id, next)
    chat.value = { ...chat.value, muted: next }
  } catch (problem) {
    muteError.value =
      problem instanceof ApiError ? problem.message : 'Не удалось изменить уведомления'
    // Тот же объект — Vue не перерисует, а чекбокс человек уже переключил.
    chat.value = { ...chat.value }
  } finally {
    isMuting.value = false
  }
}
</script>

<template>
  <section class="flex flex-col gap-3 rounded-xl border border-border bg-surface p-4" data-test="trip-chat">
    <h2 class="text-sm text-muted">{{ title }}</h2>

    <p v-if="isLoading" class="text-sm text-muted" data-test="chat-loading">Загружаем…</p>

    <p v-else-if="error" class="text-sm text-muted" data-test="chat-error">{{ error }}</p>

    <p v-else-if="messages.length === 0" class="text-sm text-muted" data-test="chat-empty">
      Пока пусто — напиши первым.
    </p>

    <ol
      v-else
      ref="listEl"
      class="flex max-h-80 flex-col gap-2 overflow-y-auto"
      data-test="chat-messages"
    >
      <li v-for="message in displayMessages" :key="message.id" :data-test="`chat-message-${message.id}`">
        <!--
          Системная строка — с временем и кликабельными именами (28.11.2026).
          `system` приходит у новых сообщений; у старых его нет, и тогда
          показывается прежний плоский текст.
        -->
        <div
          v-if="message.isSystem"
          class="text-center text-xs text-muted"
          data-test="chat-system"
        >
          <p class="whitespace-pre-wrap" data-test="chat-system-text">
            <template v-if="message.system && message.system.segments.length">
              <template
                v-for="(segment, index) in message.system.segments"
                :key="`${message.id}-${index}`"
              >
                <RouterLink
                  v-if="segment.userId && !systemUserOf(message, segment.userId)?.isVirtual"
                  :to="{ name: 'person', params: { id: segment.userId } }"
                  class="text-primary underline-offset-2 transition-colors hover:underline"
                  data-test="chat-system-person"
                  @mouseenter="showPerson($event, message, segment.userId)"
                  @mouseleave="hidePerson"
                >
                  {{ segment.text }}
                </RouterLink>
                <span
                  v-else-if="segment.userId"
                  class="text-primary"
                  data-test="chat-system-person"
                  @mouseenter="showPerson($event, message, segment.userId)"
                  @mouseleave="hidePerson"
                >
                  {{ segment.text }}
                </span>
                <span v-else>{{ segment.text }}</span>
              </template>
            </template>
            <template v-else>{{ message.body }}</template>
            <!-- Дата и время — в той же строке, что текст (27.11.2026). -->
            <span class="whitespace-nowrap text-[11px]" data-test="chat-system-time">{{ ' · ' + dateTime(message.createdAt) }}</span>
          </p>
        </div>
        <div
          v-else
          class="flex items-start gap-3 rounded-xl px-3 py-2"
          :class="isOwn(message) ? 'bg-chat-own' : 'bg-field'"
          :data-test="`chat-bubble-${message.id}`"
        >
          <!--
            Автор кликабельный, с аватаркой (28.11.2026). В гостевой чат
            публичного похода пишут незнакомые люди, и «кто это» — первое,
            что нужно узнать по имени. Ссылка ведёт в публичный профиль,
            как имя организатора в шапке похода.
          -->
          <RouterLink
            v-if="message.senderId"
            :to="{ name: 'person', params: { id: message.senderId } }"
            class="shrink-0"
            :aria-label="`Профиль: ${message.senderName ?? 'участник'}`"
            data-test="chat-author-avatar"
          >
            <UserAvatar
              :src="message.senderAvatarUrl"
              :alt="message.senderName ?? 'Участник'"
              :size="40"
            />
          </RouterLink>

          <div class="min-w-0 flex-1">
            <div class="flex items-baseline justify-between gap-2">
              <RouterLink
                v-if="message.senderId"
                :to="{ name: 'person', params: { id: message.senderId } }"
                class="text-xs font-medium text-text underline-offset-2 transition-colors hover:text-primary hover:underline"
                data-test="chat-author"
              >
                {{ message.senderName ?? 'Кто-то' }}
              </RouterLink>
              <span v-else class="text-xs font-medium text-text">
                {{ message.senderName ?? 'Кто-то' }}
              </span>
              <span class="text-xs text-muted">{{ time(message.createdAt) }}</span>
            </div>

            <div
              v-if="editingId === message.id"
              class="mt-1 flex flex-col gap-2"
              data-test="chat-edit-form"
            >
              <textarea
                v-model="editDraft"
                rows="2"
                class="w-full resize-y rounded-xl border border-border bg-field px-3 py-2 text-sm text-text outline-none focus:border-primary"
                aria-label="Новый текст сообщения"
                data-test="chat-edit-input"
                @keydown.enter.exact.prevent="saveEdit"
              />
              <div class="flex justify-end gap-3 text-xs">
                <button
                  type="button"
                  class="cursor-pointer text-muted"
                  data-test="chat-edit-cancel"
                  @click="cancelEdit"
                >
                  Отмена
                </button>
                <button
                  type="button"
                  class="cursor-pointer text-primary disabled:cursor-not-allowed disabled:opacity-50"
                  :disabled="!editDraft.trim() || isSavingEdit"
                  data-test="chat-edit-save"
                  @click="saveEdit"
                >
                  Сохранить
                </button>
              </div>
            </div>

            <div
              v-else
              class="chat-message text-sm leading-relaxed text-text"
              :class="isOwn(message) && !isFixed(message) ? 'font-semibold' : ''"
              v-html="bodyHtml(message)"
            />

            <div
              v-if="deletingId === message.id"
              class="mt-1 flex flex-wrap items-center justify-end gap-2 text-xs"
              data-test="chat-delete-row"
            >
              <span class="text-muted">Удалить сообщение?</span>
              <button
                type="button"
                class="cursor-pointer text-muted"
                data-test="chat-delete-cancel"
                @click="cancelDelete"
              >
                Отмена
              </button>
              <button
                type="button"
                class="cursor-pointer text-primary disabled:cursor-not-allowed disabled:opacity-50"
                :disabled="isDeleting"
                data-test="chat-delete-confirm"
                @click="confirmDelete"
              >
                Удалить
              </button>
            </div>

            <!--
              Карандаш и крестик (02.12.2026) — тот же подвал, что в личной
              переписке: у своих непрочитанных, всегда, без наведения.
              Прочитали — остаётся только время.
            -->
            <div
              v-else-if="canModify(message) && editingId !== message.id"
              class="mt-1 flex items-center justify-end gap-1"
            >
              <button
                type="button"
                class="cursor-pointer rounded-md p-1 text-muted transition-colors hover:text-text"
                title="Изменить сообщение"
                aria-label="Изменить сообщение"
                data-test="chat-edit"
                @click="startEdit(message)"
              >
                <svg
                  width="24"
                  height="24"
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
                data-test="chat-delete"
                @click="askDelete(message)"
              >
                <svg
                  width="24"
                  height="24"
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
          </div>
        </div>
      </li>
    </ol>

    <form class="flex flex-col gap-2" @submit.prevent="send">
      <MarkdownEditor
        v-model="draft"
        :objects="false"
        :emoji="true"
        min-height="4rem"
        placeholder="Написать в чат…"
      />
      <button
        type="submit"
        class="self-end cursor-pointer rounded-xl bg-primary px-4 py-2 text-sm font-medium text-white transition-opacity disabled:cursor-not-allowed disabled:opacity-50"
        :disabled="!draft.trim() || isSending"
        data-test="chat-send"
      >
        Отправить
      </button>
    </form>

    <div v-if="chat && chat.muted !== null" class="flex flex-col gap-1 border-t border-border pt-2">
      <label class="flex cursor-pointer items-center gap-2 text-xs text-muted">
        <input
          type="checkbox"
          class="h-4 w-4 cursor-pointer accent-primary"
          :checked="!chat.muted"
          :disabled="isMuting"
          data-test="chat-mute"
          @change="toggleMuted"
        />
        Уведомлять об этом чате
      </label>

      <p v-if="muteError" class="text-xs text-muted" data-test="chat-mute-error">
        {{ muteError }}
      </p>
    </div>

    <!-- Аватарка имени из системной строки: появляется при наведении. -->
    <Teleport to="body">
      <div
        v-if="hoveredPerson"
        class="pointer-events-none fixed z-50 -translate-x-1/2 -translate-y-full rounded-xl border border-border bg-surface p-2 shadow-lg"
        :style="{
          left: `${hoveredPerson.left}px`,
          top: `${hoveredPerson.top}px`,
        }"
        data-test="chat-person-card"
      >
        <div class="flex items-center gap-2">
          <UserAvatar
            :src="hoveredPerson.user.avatarUrl"
            :alt="hoveredPerson.user.name"
            :size="40"
          />
          <span class="text-sm text-text">{{ hoveredPerson.user.name }}</span>
        </div>
      </div>
    </Teleport>
  </section>
</template>

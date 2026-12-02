<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'

import {
  deleteConversationMessage,
  editConversationMessage,
  getConversation,
  listConversationMessages,
  listConversations,
  markConversationRead,
  openDirectConversation,
  sendConversationMessage,
} from '@/api/conversations'
import { ApiError } from '@/api/errors'
import { respondAction, respondToAction } from '@/api/message-actions'
import { listObjectsByIds } from '@/api/objects'
import { listUsersByIds, searchUsers } from '@/api/users'
import MessageActionMenu from '@/components/messages/MessageActionMenu.vue'
import MarkdownEditor from '@/components/ui/MarkdownEditor.vue'
import { useAuthStore } from '@/stores/auth'
import { useConversationsStore } from '@/stores/conversations'
import { useOfflineStore } from '@/stores/offline'
import type { Conversation } from '@/types/conversations'
import type { TripMessage } from '@/types/trips'
import {
  conversationHeading,
  firstUnreadIndex,
  isPaymentRequest,
  rowAction,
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
 * Виды чатов, где нужна кнопка «Объект» (план 02.12.2026, §3).
 *
 * В «Участниках», «Аптечке» и «Бухгалтерии» её нет: там пишут о людях,
 * лекарствах и деньгах, а не о географических объектах. «Гостевой» в
 * перечислении заказчика не звучал, но и в «не нужна» не попал — включён.
 * «Дневник» — не чат, у него свой редактор.
 */
const OBJECT_CHAT_KINDS = new Set([
  'direct',
  'trip_guest',
  'trip_transfer',
  'trip_route',
  'trip_meals',
  'trip_gear',
])

/**
 * Переписка диалога: лента, поле ввода, правка/удаление, карточка действия
 * и живость (01.12.2026).
 *
 * **Зачем отдельный компонент.** До этого вся переписка жила в
 * `MessageView.vue` — экране `/messages/:id`. Заказчик попросил чат прямо
 * в профиле человека, и второй экземпляр той же логики означал бы второй
 * мессенджер: разъехались бы правка, удаление, действия и живость. Поэтому
 * тело переписки вынесено сюда, а хозяева (`MessageView` и `PersonProfile`)
 * дают ему место, шапку и ссылку. Экран `/messages/:id` остаётся полным
 * вариантом того же диалога.
 *
 * **Подвал сообщения** (02.12.2026; меню «⋯» — 02.12.2026 по замечанию
 * заказчика). У своего непрочитанного сразу за текстом стоит маленькая
 * кнопка с тремя вертикальными точками, по ней вплывают карандаш и крестик;
 * у зафиксированного — только время. Отдельной строки под иконки больше нет.
 *
 * **Два режима адресации.** `conversationId` — диалог уже известен (экран
 * `/messages/:id`). `peerUserId` — известен человек (профиль): компонент
 * ищет **свой** личный диалог с ним в `GET /api/conversations` и не создаёт
 * пустой диалог от простого просмотра профиля. Если переписки ещё не было,
 * показывается пустое состояние и поле ввода; первое отправленное сообщение
 * открывает диалог идемпотентным `POST /api/conversations/direct`.
 *
 * **Прочтение** (заказчик, 01.12.2026). На экране диалога оно ставится при
 * открытии, как раньше. В профиле — только когда блок реально виден на
 * экране (`IntersectionObserver`): на 1440 чат виден сразу, на 390 он ниже
 * карточки, и заход в профиль не должен гасить непрочитанное, которое
 * человек ещё не видел. Отметка идёт через стор ленты, поэтому счётчики
 * правой колонки и мобильной панели не расходятся с перепиской.
 *
 * **Живость.** Пока компонент смонтирован, он держит поток переписки через
 * `stores/conversations.ts` (`hold()`), а событие применяет к открытой
 * ленте. Второе соединение не открывается: поток на человека один на всё
 * приложение.
 *
 * **Две длины переписки** (02.12.2026). Полный экран `/messages/:id` —
 * первая страница 50 сообщений и «Показать более ранние» по курсору
 * `before` (курсор — id, а не дата: две записи с одинаковым `created_at` —
 * обычное дело). Короткая версия в профиле — только последние 5 без
 * истории: `pageSize = 5` и `showHistory = false`; поле ввода остаётся,
 * а за полной историей ведёт ссылка «Вся переписка».
 *
 * **Инструменты** (02.12.2026). И отправка, и правка — общий
 * `MarkdownEditor`: дата, жирный, смайлики, ссылка, объект и упоминание.
 * «Объект» есть только там, где он уместен (личный, «Гостевой»,
 * «Трансфер», «Ночёвки», «Питание», «Снаряжение»), а в офлайне он
 * и «Участник» скрываются: поиск всё равно не работает. Имена объектов
 * и людей подтягиваются по токенам одним запросом, поэтому в тексте
 * видно «Витязь» и имя-ссылку, а не uuid.
 */
const props = withDefaults(
  defineProps<{
    /** Диалог известен (экран `/messages/:id`). */
    conversationId?: string | null
    /** Человек известен (профиль): искать свой личный диалог с ним. */
    peerUserId?: string | null
    /** Не отмечать прочитанным, пока блок не попал в видимую область. */
    readOnVisible?: boolean
    /** Классы высоты списка: у профиля блок ниже, чем полный экран. */
    listClass?: string
    /** Сколько сообщений грузить за раз: 50 на полном экране, 5 в профиле. */
    pageSize?: number
    /** Показывать ли историю и кнопку «Показать более ранние». */
    showHistory?: boolean
  }>(),
  {
    conversationId: null,
    peerUserId: null,
    readOnVisible: false,
    listClass: 'max-h-[60vh]',
    pageSize: 50,
    showHistory: true,
  },
)

const emit = defineEmits<{
  'update:conversation': [conversation: Conversation | null]
}>()

const router = useRouter()
const auth = useAuthStore()
const offline = useOfflineStore()

const conversation = ref<Conversation | null>(null)
const messages = ref<TripMessage[]>([])
const hasMore = ref(false)
const isLoading = ref(true)
const isLoadingMore = ref(false)
const isSending = ref(false)
const error = ref<string | null>(null)
const draft = ref('')

/**
 * Подписи и адреса сущностей из текста (02.12.2026).
 *
 * Сообщение хранит `[[object:10]]` и `[[user:uuid]]`, а человек должен
 * видеть «Витязь» и имя. Для объектов справочник уже умел отдавать список
 * по id; для людей в этой сессии появилась ручка `/users/by-ids`.
 */
const mentionNames = ref<MentionNames>({})
const mentionLinks = ref<MentionLinks>({})

/**
 * За какими токенами уже сходили.
 *
 * Без этой отметки каждое новое сообщение заново просило бы имена всех
 * старых: в переписке их десятки, и запрос повторялся бы на каждую реплику.
 * Токены, которые не нашлись, тоже считаются опрошенными — иначе удалённый
 * объект дёргал бы сервер бесконечно.
 */
const resolvedMentions = new Set<string>()

/**
 * «Сообщение отправителю» к ответу на перевод (24.11.2026) — отдельно от
 * `draft`: это поле живёт в карточке действия и уходит либо вместе
 * с «Подтверждаю», либо само по себе обычным сообщением.
 */
const replyDraft = ref('')
const isAnswering = ref(false)
const actionError = ref<string | null>(null)

const listEl = ref<HTMLElement | null>(null)
const rootEl = ref<HTMLElement | null>(null)

/** Правка и удаление своего сообщения (25.11.2026). */
const editingId = ref<string | null>(null)
const editDraft = ref('')
const isSavingEdit = ref(false)
const deletingId = ref<string | null>(null)
const isDeleting = ref(false)

/**
 * Граница прочтения, снятая из диалога при открытии (25.11.2026):
 * разделитель «Новые сообщения» относится к моменту входа, а не к текущему
 * `last_read_at`, который после отметки уже сдвинут.
 */
const readBoundary = ref<string | null>(null)
const hasUnread = ref(false)

/** Наблюдатель видимости блока в профиле (только при `readOnVisible`). */
let observer: IntersectionObserver | null = null

/** Мой id: по нему отличаем свои сообщения от чужих. */
const myId = computed(() => auth.user?.id ?? null)

/**
 * Вид нынешнего чата.
 *
 * У профиля диалога ещё нет — там заведомо личный, и кнопка «Объект» должна
 * быть уже в пустом поле. У экрана `/messages/:id` вид приходит с сервером.
 */
const conversationKind = computed<string | null>(() => {
  const kind = conversation.value?.kind

  if (kind) return kind

  return props.peerUserId ? 'direct' : null
})

/** Нужна ли в этом чате кнопка «Объект». */
const canInsertObject = computed(
  () => conversationKind.value !== null && OBJECT_CHAT_KINDS.has(conversationKind.value),
)

/**
 * Показывать ли вставку объекта прямо сейчас: в офлайне справочник
 * недоступен, а кнопка, которая заведомо не сработает, хуже, чем её
 * отсутствие. Дата, жирный, смайлики и ссылка остаются.
 */
const objectTools = computed(() => canInsertObject.value && offline.isOnline)

/** Заголовок для aria-подписи поля ввода. */
const heading = computed(
  () => conversation.value?.peer?.displayName ?? conversation.value?.title ?? 'диалог',
)

/** Действие диалога — одно, и какое именно, решает сервер (24.11.2026). */
const action = computed(() =>
  conversation.value ? rowAction(conversation.value) : null,
)

const isConfirmable = computed(() => action.value?.canRespond === true)

const isClaimAction = computed(
  () => action.value?.kind === 'virtual_claim' && action.value.canRespond === true,
)

const isPaymentRequestAction = computed(
  () => conversation.value !== null && isPaymentRequest(conversation.value),
)

const actionTitle = computed(() => {
  const row = conversation.value

  if (!row) return ''

  if (isClaimAction.value) return 'Передача аккаунта'

  return isConfirmable.value ? conversationHeading(row) : 'Организатор запросил платёж'
})

function isOwn(message: TripMessage): boolean {
  return message.senderId !== null && message.senderId === myId.value
}

/**
 * Можно ли править и удалять это сообщение: только своё, только реплику
 * и только пока его не прочитал никто другой (02.12.2026).
 * Системное — история событий, у неё нет автора; сообщение с денежным
 * действием принадлежит серверу.
 */
function canModify(message: TripMessage): boolean {
  if (message.isSystem || !isOwn(message)) return false
  if (isFixed(message)) return false

  return message.action === null || message.action === undefined
}

async function startEdit(message: TripMessage): Promise<void> {
  if (!canModify(message) || isSavingEdit.value) return

  editingId.value = message.id
  editDraft.value = message.body
  deletingId.value = null
  error.value = null

  // Редактор правки выше поля ввода: после скрытия формы чата он может
  // оказаться за краем. Если правится последнее сообщение — прокручиваем
  // список до конца: под формой остаётся запас (paddingBottom в разметке),
  // и «Отмена/Сохранить» не упираются в край. Для старого сообщения
  // подводим форму к видимой части, не уводя список в самый низ.
  await nextTick()
  const list = listEl.value
  const form = list?.querySelector<HTMLElement>(
    '[data-test="message-edit-form"]',
  )

  if (form && list) {
    const item = form.closest('li')
    const isLast = item !== null && item.nextElementSibling === null

    if (isLast) {
      list.scrollTop = list.scrollHeight
    } else if (typeof form.scrollIntoView === 'function') {
      form.scrollIntoView({ block: 'nearest' })

      // Запас по нижней границе списка, а не окна: список может
      // заканчиваться выше viewport, и тогда `innerHeight` ничего не ловит.
      const limit = list.getBoundingClientRect().bottom - 24
      const overflow = form.getBoundingClientRect().bottom - limit

      if (overflow > 0) list.scrollTop += overflow
    }
  }
}

function cancelEdit(): void {
  editingId.value = null
  editDraft.value = ''
}

async function saveEdit(): Promise<void> {
  const row = conversation.value
  const messageId = editingId.value
  const body = editDraft.value.trim()

  if (!row || !messageId || !body || isSavingEdit.value) return

  isSavingEdit.value = true
  error.value = null

  try {
    const updated = await editConversationMessage(row.id, messageId, body)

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

async function confirmDelete(): Promise<void> {
  const row = conversation.value
  const messageId = deletingId.value

  if (!row || !messageId || isDeleting.value) return

  isDeleting.value = true
  error.value = null

  try {
    await deleteConversationMessage(row.id, messageId)

    messages.value = messages.value.filter((message) => message.id !== messageId)
    deletingId.value = null
    await feed.refresh()
  } catch (problem) {
    error.value =
      problem instanceof ApiError ? problem.message : 'Не удалось удалить сообщение'
  } finally {
    isDeleting.value = false
  }
}

const unreadFromIndex = computed<number | null>(() => {
  if (!hasUnread.value) return null

  return firstUnreadIndex(messages.value, readBoundary.value, myId.value)
})

/**
 * Зафиксировано ли сообщение (02.12.2026).
 *
 * Правило заказчика: править и удалять можно только непрочитанное;
 * прочитал хоть один человек — текст зафиксирован навсегда. Метка одна на
 * диалог, поэтому «прочитано» — всё, что создано не позже последнего
 * прочтения другим участником. Автор читателем не считается: сервер считает
 * `othersLastReadAt` без него. У личного диалога метка та же, что
 * `peerLastReadAt`; старое поле оставлено запасным путём для ответов,
 * пришедших до 02.12.2026.
 */
function isFixed(message: TripMessage): boolean {
  const readAt =
    conversation.value?.othersLastReadAt ?? conversation.value?.peerLastReadAt

  return readAt !== null && readAt !== undefined && message.createdAt <= readAt
}

function time(iso: string): string {
  return new Date(iso).toLocaleTimeString('ru-RU', {
    hour: '2-digit',
    minute: '2-digit',
  })
}

function day(iso: string): string {
  return new Date(iso).toLocaleDateString('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  })
}

function startsDay(index: number): boolean {
  if (index === 0) return true

  const current = messages.value[index]
  const previous = messages.value[index - 1]

  if (!current || !previous) return true

  return day(current.createdAt) !== day(previous.createdAt)
}

function bodyHtml(message: TripMessage): string {
  return markdownToHtml(message.body, mentionNames.value, mentionLinks.value)
}

/**
 * Поиск человека для вставки упоминания (02.12.2026).
 *
 * Кнопка «Участник» открывает поиск любого человека системы, в том числе
 * в личной переписке: упомянуть третьего — нормальная практика. API-ручка
 * живёт здесь, а не в редакторе: редактор общий и про `/users` знать
 * не должен.
 */
async function searchParticipants(
  query: string,
): Promise<{ id: string; name: string; avatarUrl: string | null }[]> {
  const found = await searchUsers(query)

  return found.map((user) => ({
    id: user.id,
    name: user.displayName,
    avatarUrl: user.avatarUrl,
  }))
}

/**
 * Подтянуть имена объектов и людей, встретившихся в переписке.
 *
 * Каждый токен опрашивается один раз за жизнь компонента. Список id берётся
 * из всех сообщений сразу, поэтому одно новое сообщение с новым объектом
 * вызывает один запрос, а не по запросу на каждую реплику.
 *
 * В офлайне не ходим вовсе: покажем запасное «объект 10»/«участник uuid»,
 * а имена подтянутся при возврате связи (на это есть отдельный `watch`).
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
      // Внешнюю страницу объекта подставляем только если она есть:
      // иначе имя останется просто подписью.
      if (object.url) links[objectToken(object.id)] = object.url
    }

    for (const user of users) {
      names[userToken(user.id)] = user.displayName
      links[userToken(user.id)] = `/people/${user.id}`
    }

    mentionNames.value = names
    mentionLinks.value = links
  } catch {
    // Сеть подвела — вернём токены в «неопрошенные», следующий заход
    // попробует снова. Текст сообщения от этого не страдает.
    for (const token of tokens) resolvedMentions.delete(token)
  }
}

/**
 * Ссылка на человека внутри сообщения — через роутер, без перезагрузки.
 *
 * Объекты ведут на внешний сайт: их не перехватываем, пусть браузер
 * открывает вкладку сам.
 */
function onMessageClick(event: MouseEvent): void {
  const target = event.target

  if (!(target instanceof Element)) return

  const link = target.closest('a[data-user-id]')
  if (!link) return

  event.preventDefault()

  const userId = link.getAttribute('data-user-id')
  if (userId) void router.push({ name: 'person', params: { id: userId } })
}

async function scrollToBottom(): Promise<void> {
  await nextTick()

  if (listEl.value) listEl.value.scrollTop = listEl.value.scrollHeight
}

async function scrollToFirstUnread(): Promise<boolean> {
  await nextTick()

  const list = listEl.value
  const divider = list?.querySelector<HTMLElement>('[data-test="message-unread"]')

  if (!list || !divider) return false

  const gap = 8
  const top =
    divider.getBoundingClientRect().top -
    list.getBoundingClientRect().top +
    list.scrollTop -
    gap

  list.scrollTop = Math.max(0, top)

  return true
}

/** Сбросить состояние перед новым диалогом или человеком. */
function reset(): void {
  observer?.disconnect()
  observer = null

  conversation.value = null
  emit('update:conversation', null)

  messages.value = []
  hasMore.value = false
  isLoading.value = true
  isLoadingMore.value = false
  isSending.value = false
  error.value = null
  draft.value = ''
  replyDraft.value = ''
  actionError.value = null
  isAnswering.value = false
  editingId.value = null
  editDraft.value = ''
  deletingId.value = null
  readBoundary.value = null
  hasUnread.value = false
}

/** Блок переписки виден на экране хотя бы частично. */
function isOnScreen(): boolean {
  const el = rootEl.value

  if (!el) return false

  const rect = el.getBoundingClientRect()
  const height = window.innerHeight || document.documentElement.clientHeight

  return rect.bottom > 0 && rect.top < height
}

/**
 * Отметить диалог прочитанным.
 *
 * `force` — пришло новое сообщение, пока блок на экране: отметку нужно
 * повторить, хотя первая уже была. Без `force` повторный показ блока
 * запрос не дублирует.
 */
async function markReadNow(force = false): Promise<void> {
  const row = conversation.value

  if (!row) return
  if (!force && row.unreadCount === 0) return

  try {
    await markConversationRead(row.id)
    conversation.value = { ...row, unreadCount: 0 }
    feed.clearUnread(row.id)
  } catch {
    // Счётчик в колонке промолчит до следующего обновления — не беда.
  }
}

/**
 * Отметка прочтения, когда блок виден.
 *
 * В профиле отметка идёт через стор (`feed.markRead`), чтобы строка ленты
 * и бейдж обнулились там же; если строки ещё нет — обычным запросом.
 */
async function markVisibleRead(row: Conversation | null): Promise<void> {
  if (row) {
    await feed.markRead(row)
    conversation.value = { ...conversation.value!, unreadCount: 0 }
    return
  }

  await markReadNow()
}

/**
 * Наблюдать за видимостью блока (профиль).
 *
 * Без `IntersectionObserver` (старый браузер, jsdom) считаем блок видимым:
 * иначе непрочитанное не гасло бы никогда. В обычном браузере наблюдатель
 * есть, и на 390 чат ниже карточки остаётся непрочитанным до прокрутки.
 */
function setupVisibility(): void {
  observer?.disconnect()

  if (typeof IntersectionObserver === 'undefined') {
    void markReadNow()
    return
  }

  observer = new IntersectionObserver(
    (entries) => {
      if (entries.some((entry) => entry.isIntersecting)) void markReadNow()
    },
    { threshold: 0.2 },
  )

  if (rootEl.value) observer.observe(rootEl.value)
}

/**
 * Открыть диалог по id: диалог, первая страница, прокрутка и прочтение.
 *
 * Отметку ставим последней и молча: непрочитанное — счётчик, а не условие
 * показа переписки. Ошибка отметки не должна прятать чат.
 */
async function open(id: string): Promise<void> {
  reset()

  try {
    const fresh = await getConversation(id)

    conversation.value = fresh
    emit('update:conversation', fresh)
  } catch (problem) {
    error.value =
      problem instanceof ApiError && (problem.status === 403 || problem.status === 404)
        ? 'Диалог не найден или недоступен'
        : 'Не удалось открыть диалог'
    isLoading.value = false
    return
  }

  /**
   * Границу прочтения запоминаем сразу, до отметки: после `POST /read`
   * первое непрочитанное уже не вычислить.
   */
  readBoundary.value = conversation.value.myLastReadAt ?? null
  hasUnread.value = conversation.value.unreadCount > 0

  try {
    const page = await listConversationMessages(id, { limit: props.pageSize })

    messages.value = page.messages
    hasMore.value = page.hasMore
  } catch (problem) {
    error.value =
      problem instanceof ApiError ? problem.message : 'Не удалось загрузить сообщения'
  } finally {
    isLoading.value = false
  }

  const moved = await scrollToFirstUnread()

  if (!moved) await scrollToBottom()

  if (props.readOnVisible) setupVisibility()
  else void markReadNow(true)
}

/**
 * Найти свой личный диалог с человеком (профиль).
 *
 * Пустой диалог от просмотра профиля не создаём: `GET /conversations`
 * показывает только то, что уже есть. Создастся он первым сообщением.
 */
async function findByPeer(peerUserId: string): Promise<void> {
  try {
    const data = await listConversations()
    const found = data.conversations.find(
      (row) => row.kind === 'direct' && row.peer?.id === peerUserId,
    )

    if (!found) {
      isLoading.value = false
      return
    }

    await open(found.id)
  } catch (problem) {
    error.value =
      problem instanceof ApiError ? problem.message : 'Не удалось открыть диалог'
    isLoading.value = false
  }
}

async function start(): Promise<void> {
  const id = props.conversationId

  if (id) {
    await open(id)
    return
  }

  const peerUserId = props.peerUserId

  if (!peerUserId) {
    reset()
    isLoading.value = false
    error.value = 'Диалог не найден'
    return
  }

  reset()
  await findByPeer(peerUserId)
}

/**
 * Страница истории выше — по курсору `before`. Прокрутку держим на месте:
 * после вставки сообщений сверху компенсируем высоту.
 */
async function loadOlder(): Promise<void> {
  if (!props.showHistory) return

  const first = messages.value[0]

  if (!first || !hasMore.value || isLoadingMore.value) return

  isLoadingMore.value = true
  const list = listEl.value

  const before = list ? list.scrollHeight : 0
  const keepTop = list ? list.scrollTop : 0

  try {
    const page = await listConversationMessages(conversation.value?.id ?? '', {
      before: first.id,
      limit: props.pageSize,
    })

    messages.value = [...page.messages, ...messages.value]
    hasMore.value = page.hasMore

    await nextTick()

    if (listEl.value && list) {
      listEl.value.scrollTop = listEl.value.scrollHeight - before + keepTop
    }
  } catch (problem) {
    error.value =
      problem instanceof ApiError ? problem.message : 'Не удалось загрузить историю'
  } finally {
    isLoadingMore.value = false
  }
}

function onScroll(): void {
  if (!props.showHistory) return

  const list = listEl.value

  if (list && list.scrollTop <= 24) void loadOlder()
}

/** Диалог, к которому можно отправлять: существующий или только что созданный. */
async function ensureConversation(): Promise<Conversation | null> {
  if (conversation.value) return conversation.value

  if (!props.peerUserId) return null

  const created = await openDirectConversation(props.peerUserId)

  conversation.value = created
  emit('update:conversation', created)

  return created
}

async function send(): Promise<void> {
  const body = draft.value.trim()

  if (!body || isSending.value) return

  isSending.value = true
  error.value = null

  try {
    const row = await ensureConversation()

    if (!row) return

    const message = await sendConversationMessage(row.id, body)

    messages.value = [...messages.value, message]
    draft.value = ''
    // Строка ленты должна показать это же сообщение: событие своего автора
    // стор не применяет, а ответ ручки уже всё принёс.
    feed.rememberMessage(row.id, message)
    await scrollToBottom()

    // Человек только что писал в чате — переписка прочитана.
    if (props.readOnVisible) await markReadNow(true)
  } catch (problem) {
    error.value =
      problem instanceof ApiError ? problem.message : 'Не удалось отправить сообщение'
  } finally {
    isSending.value = false
  }
}

/** Перечитать диалог и строку ленты после ответа на действие (24.11.2026). */
async function reloadAfterAnswer(): Promise<void> {
  const row = conversation.value

  if (!row) return

  try {
    const fresh = await getConversation(row.id)

    conversation.value = fresh
    emit('update:conversation', fresh)

    const incoming = fresh.lastMessage

    if (incoming && !messages.value.some((message) => message.id === incoming.id)) {
      messages.value = [...messages.value, incoming]
      await scrollToBottom()
    }
  } catch {
    // Ответ уже прошёл; следующий опрос догонит.
  }

  await feed.refresh()
}

async function answerClaim(result: 'confirmed' | 'disputed'): Promise<void> {
  const current = action.value

  if (!current || isAnswering.value) return

  isAnswering.value = true
  actionError.value = null

  try {
    await respondAction(current.id, result)
    await reloadAfterAnswer()
  } catch (problem) {
    actionError.value =
      problem instanceof ApiError ? problem.message : 'Не удалось ответить'
  } finally {
    isAnswering.value = false
  }
}

async function answer(): Promise<void> {
  const current = action.value

  if (!current || isAnswering.value) return

  isAnswering.value = true
  actionError.value = null

  try {
    await respondToAction(current.id, replyDraft.value)
    replyDraft.value = ''
    await reloadAfterAnswer()
  } catch (problem) {
    actionError.value =
      problem instanceof ApiError ? problem.message : 'Не удалось ответить'
  } finally {
    isAnswering.value = false
  }
}

async function replyToSender(): Promise<void> {
  const row = conversation.value
  const body = replyDraft.value.trim()

  if (!row || !body || isAnswering.value) return

  isAnswering.value = true
  actionError.value = null

  try {
    const message = await sendConversationMessage(row.id, body)

    messages.value = [...messages.value, message]
    replyDraft.value = ''
    feed.rememberMessage(row.id, message)
    await scrollToBottom()
    await reloadAfterAnswer()
  } catch (problem) {
    actionError.value =
      problem instanceof ApiError ? problem.message : 'Не удалось отправить сообщение'
  } finally {
    isAnswering.value = false
  }
}

/** «Перейти» из просьбы организатора о платеже (24.11.2026). */
function openFinance(): void {
  const tripId = action.value?.payload?.tripId

  if (typeof tripId !== 'string') return

  void router.push({ path: `/trips/${tripId}`, query: { tab: 'finance' } })
}

/** Лента диалогов: через неё приходят события и уходит отметка прочтения. */
const feed = useConversationsStore()

/**
 * Держать поток, пока блок на странице (25.11.2026). Второго соединения
 * не будет: `hold()` стор считает подписчиков, а поток на человека один.
 */
const releaseFeed = feed.hold()

const stopEvents = feed.onEvent((event, row) => {
  const openId = conversation.value?.id

  if (!openId || String(event.conversationId) !== openId) return
  if (event.actorId === myId.value) return

  if (event.kind === 'read') {
    if (!conversation.value) return
    // Прочитал другой человек — мои сообщения до этой минуты зафиксированы:
    // карандаш и крестик у них исчезают без F5. У личного диалога метка
    // одна, поэтому двигаем и `peerLastReadAt`.
    conversation.value = {
      ...conversation.value,
      othersLastReadAt: event.at,
      peerLastReadAt:
        conversation.value.kind === 'direct'
          ? event.at
          : conversation.value.peerLastReadAt,
    }
    return
  }

  if (event.kind === 'message_updated') {
    const { messageId, body } = event

    if (messageId === undefined || body === undefined) return

    messages.value = messages.value.map((message) =>
      message.id === messageId ? { ...message, body } : message,
    )
    return
  }

  if (event.kind === 'message_deleted') {
    const { messageId } = event

    if (messageId === undefined) return

    messages.value = messages.value.filter((message) => message.id !== messageId)

    if (editingId.value === messageId) cancelEdit()
    if (deletingId.value === messageId) deletingId.value = null

    return
  }

  const incoming = row?.lastMessage
  const list = listEl.value
  /**
   * Прокрутку догоняем, только если человек читал последние сообщения:
   * иначе приход нового выдернул бы его из истории, которую он листает.
   */
  const atBottom = !list || list.scrollHeight - list.scrollTop - list.clientHeight < 120

  if (incoming && !messages.value.some((message) => message.id === incoming.id)) {
    messages.value = [...messages.value, incoming]
    if (atBottom) void scrollToBottom()
  }

  /**
   * Локальный счётчик тоже растёт. Без этого профиль, до чата которого
   * ещё не долистали, не отметил бы его прочитанным позже: `markReadNow`
   * смотрит на `unreadCount` диалога, а он приходит только при открытии.
   */
  if (conversation.value) {
    conversation.value = {
      ...conversation.value,
      unreadCount: conversation.value.unreadCount + 1,
    }
  }

  // Диалог виден — пришедшее сообщение прочитано сразу: бейдж не растёт.
  if (!props.readOnVisible || isOnScreen()) {
    void markVisibleRead(row)
  }
})

onUnmounted(() => {
  observer?.disconnect()
  observer = null
  stopEvents()
  releaseFeed()
})

watch(
  () => [props.conversationId, props.peerUserId] as const,
  () => {
    void start()
  },
  { immediate: true },
)

/** Новое или изменённое сообщение — дотянуть имена, которых ещё нет. */
watch(
  () => messages.value.map((message) => `${message.id}:${message.body}`).join('\n'),
  () => {
    void resolveMentions()
  },
)

/** Вернулась связь — добрать имена, которые не удалось получить в офлайне. */
watch(
  () => offline.isOnline,
  (online) => {
    if (online) void resolveMentions()
  },
)
</script>

<template>
  <div ref="rootEl" class="flex flex-col gap-3" data-test="conversation-thread">
    <p v-if="isLoading" class="text-sm text-muted" data-test="message-loading">
      Загружаем переписку…
    </p>

    <template v-else-if="conversation || peerUserId">
      <!--
        Действие диалога (24.11.2026). Та же карточка, что в правой колонке
        и мобильной панели, но здесь: человек, открывший переписку по прямой
        ссылке или в профиле, должен подтвердить перевод на месте. Действие
        одно — его выбрал сервер (`Conversation.action`).
      -->
      <section
        v-if="action"
        class="flex flex-col gap-2 rounded-xl border border-border bg-surface px-4 py-3"
        data-test="message-action"
      >
        <p class="text-sm font-medium text-text" data-test="message-action-title">
          {{ actionTitle }}
        </p>

        <p
          v-if="actionError"
          class="text-xs text-muted"
          data-test="message-action-error"
        >
          {{ actionError }}
        </p>

        <template v-if="isClaimAction">
          <p class="text-xs text-muted">
            Этот аккаунт раньше вёл человек без аккаунта. Подтверди, что запись
            твоя, — история походов перейдёт к тебе, а запись исчезнет.
          </p>

          <div class="flex flex-wrap gap-2">
            <button
              type="button"
              class="cursor-pointer rounded-xl bg-primary px-4 py-2 text-sm font-medium text-white disabled:cursor-not-allowed disabled:opacity-50"
              :disabled="isAnswering"
              data-test="message-claim-confirm"
              @click="answerClaim('confirmed')"
            >
              ОК
            </button>
            <button
              type="button"
              class="cursor-pointer rounded-xl border border-border px-4 py-2 text-sm text-text disabled:cursor-not-allowed disabled:opacity-50"
              :disabled="isAnswering"
              data-test="message-claim-decline"
              @click="answerClaim('disputed')"
            >
              Не знаю такого
            </button>
          </div>
        </template>

        <template v-else-if="isConfirmable">
          <div class="flex gap-2">
            <input
              v-model="replyDraft"
              type="text"
              class="min-w-0 flex-1 rounded-xl border border-border bg-field px-3 py-2 text-sm text-text outline-none focus:border-primary"
              placeholder="Сообщение отправителю:"
              aria-label="Сообщение отправителю"
              data-test="message-reply-input"
            />
            <button
              type="button"
              class="shrink-0 cursor-pointer rounded-xl border border-border px-3 py-2 text-sm text-text disabled:cursor-not-allowed disabled:opacity-50"
              :disabled="!replyDraft.trim() || isAnswering"
              data-test="message-reply-send"
              @click="replyToSender"
            >
              →
            </button>
          </div>

          <button
            type="button"
            class="w-full cursor-pointer rounded-xl bg-primary px-4 py-2 text-sm font-medium text-white disabled:cursor-not-allowed disabled:opacity-50"
            :disabled="isAnswering"
            data-test="message-confirm"
            @click="answer"
          >
            Подтверждаю
          </button>
        </template>

        <!-- Просьба организатора о платеже: отвечать нечем, только «Перейти». -->
        <button
          v-else-if="isPaymentRequestAction"
          type="button"
          class="w-full cursor-pointer rounded-xl bg-primary px-4 py-2 text-sm font-medium text-white"
          data-test="message-go-finance"
          @click="openFinance"
        >
          Перейти
        </button>
      </section>

      <p v-if="error" class="text-sm text-muted" data-test="message-error">{{ error }}</p>

      <p
        v-if="messages.length === 0"
        class="text-sm text-muted"
        data-test="message-empty"
      >
        Пока пусто — напиши первым.
      </p>

      <ol
        v-else
        ref="listEl"
        :class="[
          'flex flex-col gap-2 overflow-y-auto rounded-xl border border-border bg-surface p-3',
          listClass,
        ]"
        :style="editingId !== null ? { paddingBottom: '5rem' } : undefined"
        data-test="message-list"
        @scroll.passive="onScroll"
        @click="onMessageClick"
      >
        <li v-if="showHistory && hasMore" class="text-center">
          <button
            type="button"
            class="cursor-pointer text-xs text-primary hover:underline disabled:opacity-50"
            :disabled="isLoadingMore"
            data-test="message-more"
            @click="loadOlder"
          >
            {{ isLoadingMore ? 'Загружаем…' : 'Показать более ранние' }}
          </button>
        </li>

        <li v-for="(message, index) in messages" :key="message.id" class="flex flex-col gap-1">
          <p
            v-if="startsDay(index)"
            class="text-center text-xs text-muted"
            :data-test="`message-day-${index}`"
          >
            {{ day(message.createdAt) }}
          </p>

          <!--
            Разделитель «Новые сообщения» (25.11.2026): перед первым
            непрочитанным; граница снята до `POST /read` и не двигается,
            пока блок открыт.
          -->
          <p
            v-if="index === unreadFromIndex"
            class="flex items-center gap-2 text-center text-xs text-primary"
            data-test="message-unread"
          >
            <span class="h-px flex-1 bg-primary/40" />
            Новые сообщения
            <span class="h-px flex-1 bg-primary/40" />
          </p>

          <div v-if="message.isSystem" class="text-center text-xs text-muted">
            {{ message.body }}
          </div>

          <div
            v-else
            class="max-w-[85%] rounded-xl px-3 py-2"
            :class="[
              // Форма правки — на всю ширину: в узком пузыре текст
              // обрезался бы, а править его вслепую нельзя.
              editingId === message.id ? 'w-full max-w-full' : '',
              isOwn(message)
                ? 'self-end border border-primary/40 bg-primary/10'
                : 'self-start bg-field',
            ]"
            :data-test="`message-${message.id}`"
          >
            <div
              v-if="!isOwn(message) && conversation?.kind !== 'direct'"
              class="mb-1 text-xs font-medium text-text"
            >
              {{ message.senderName ?? 'Кто-то' }}
            </div>

            <div
              v-if="editingId === message.id"
              class="flex flex-col gap-2"
              data-test="message-edit-form"
            >
              <MarkdownEditor
                v-model="editDraft"
                :objects="objectTools"
                :emoji="true"
                :participant-search="offline.isOnline ? searchParticipants : undefined"
                :mentions="mentionNames"
                min-height="4rem"
                placeholder="Новый текст сообщения"
                label="Новый текст сообщения"
                data-test="message-edit-input"
              />
              <div class="flex justify-end gap-3 text-xs">
                <button
                  type="button"
                  class="cursor-pointer text-muted"
                  data-test="message-edit-cancel"
                  @click="cancelEdit"
                >
                  Отмена
                </button>
                <button
                  type="button"
                  class="cursor-pointer text-primary disabled:cursor-not-allowed disabled:opacity-50"
                  :disabled="!editDraft.trim() || isSavingEdit"
                  data-test="message-edit-save"
                  @click="saveEdit"
                >
                  Сохранить
                </button>
              </div>
            </div>

            <!--
              Текст и «⋯» — в одной строке (заказчик, 02.12.2026): три
              вертикальные точки стоят сразу за сообщением, а не отдельной
              строкой под ним. Карандаш и крестик открываются по ним.
            -->
            <div v-else class="flex items-start gap-1">
              <div
                class="chat-message min-w-0 text-sm leading-relaxed text-text"
                :class="isOwn(message) && !isFixed(message) ? 'font-semibold' : ''"
                v-html="bodyHtml(message)"
              />

              <MessageActionMenu
                v-if="canModify(message) && deletingId !== message.id"
                test-prefix="message"
                @edit="startEdit(message)"
                @delete="askDelete(message)"
              />
            </div>

            <div
              v-if="deletingId === message.id"
              class="mt-1 flex flex-wrap items-center justify-end gap-2 text-xs"
              data-test="message-delete-row"
            >
              <span class="text-muted">Удалить сообщение?</span>
              <button
                type="button"
                class="cursor-pointer text-muted"
                data-test="message-delete-cancel"
                @click="cancelDelete"
              >
                Отмена
              </button>
              <button
                type="button"
                class="cursor-pointer text-primary disabled:cursor-not-allowed disabled:opacity-50"
                :disabled="isDeleting"
                data-test="message-delete-confirm"
                @click="confirmDelete"
              >
                Удалить
              </button>
            </div>

            <div class="mt-1 flex items-baseline justify-end gap-2 text-xs text-muted">
              <span>{{ time(message.createdAt) }}</span>
            </div>
          </div>
        </li>
      </ol>

      <!--
        Пока правится сообщение, форма чата скрыта (заказчик, 02.12.2026):
        два набора инструментов и поле ввода внизу мешали видеть само
        редактируемое сообщение.
      -->
      <form v-if="editingId === null" class="flex flex-col gap-2" @submit.prevent="send">
        <MarkdownEditor
          v-model="draft"
          :objects="objectTools"
          :emoji="true"
          :participant-search="offline.isOnline ? searchParticipants : undefined"
          :mentions="mentionNames"
          submit-on-enter
          min-height="4rem"
          placeholder="Написать…"
          :label="`Написать в ${heading}`"
          data-test="message-input"
          @submit="send"
        />

        <button
          type="submit"
          class="self-end cursor-pointer rounded-xl bg-primary px-4 py-2 text-sm font-medium text-white transition-opacity disabled:cursor-not-allowed disabled:opacity-50"
          :disabled="!draft.trim() || isSending"
          data-test="message-send"
        >
          Отправить
        </button>
      </form>
    </template>

    <p v-else-if="error" class="text-sm text-muted" data-test="message-error">{{ error }}</p>
  </div>
</template>

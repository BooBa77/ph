<script setup lang="ts">
import { computed, ref } from 'vue'
import { RouterLink, useRouter } from 'vue-router'

import { openDirectConversation, sendConversationMessage } from '@/api/conversations'
import { ApiError } from '@/api/errors'
import { confirmTripCompensation } from '@/api/finance'
import {
  approveGeoDeletion,
  approveGeoObjectTrack,
  declineGeoDeletion,
  rejectGeoObjectTrack,
} from '@/api/geo'
import { closeNotification } from '@/api/notifications'
import { acceptRequest, deleteRequest } from '@/api/trips'
import UserAvatar from '@/components/ui/UserAvatar.vue'
import { useNotificationsStore } from '@/stores/notifications'
import type { AppNotification } from '@/types/notifications'
import { conversationTime } from '@/utils/conversations'
import {
  chatUnreadOf,
  isChatNotification,
  notificationActionLabel,
  notificationPreview,
  openAlmanacSection,
  plainText,
  previewLine,
  shoppingRoute,
  tripTabOf,
} from '@/utils/notifications'

/**
 * Карточка уведомления — одна на колонку и мобильную панель (24.11.2026).
 *
 * Карточка раскрывается в текст и кнопки **своего вида** (§14.2): деньги
 * подтверждают, просьба о платеже ведёт в «Бухгалтерию», альманах
 * предлагает «ОК» и переход в гостевую, чаты дают последние сообщения
 * и быстрый ответ. Общая на две поверхности намеренно: правила одной
 * карточки в двух копиях разошлись бы при первой правке — ровно так
 * колонка и мобильная панель однажды уже считали непрочитанное по-разному.
 *
 * **Раскрыта всегда одна карточка.** Это решает родитель (`expandedId`),
 * карточка лишь сообщает о клике: иначе выбор второй карточки оставлял бы
 * первую открытой, а панель 352 px на две раскрытые не рассчитана.
 *
 * **Чего карточка не делает.** Не архивирует деньги: «ОК» для них сервер
 * отвергнет (`400`), а состояние перевода меняет только подтверждение или
 * оплата. Клиента архива здесь нет — экрана архива в этом шаге нет
 * (§10 п.8).
 */
const props = defineProps<{
  notification: AppNotification
  expanded: boolean
  /** Префикс `data-test`: у колонки `rail`, у мобильной панели `mobile-messages`. */
  testPrefix: string
}>()

const emit = defineEmits<{ toggle: [] }>()

const router = useRouter()
const store = useNotificationsStore()

/** Ответ в поле: и «Сообщение отправителю», и быстрый ответ в чат. */
const draft = ref('')
const error = ref<string | null>(null)
const isBusy = ref(false)
/** Вопрос при отклонении объекта: автор адекватный или конченый (шаг 6). */
const rejectGeoOpen = ref(false)

const item = computed(() => props.notification)
const isChat = computed(() => isChatNotification(item.value))
const isTransfer = computed(() => item.value.kind === 'money_transfer')
const isPaymentRequest = computed(() => item.value.kind === 'payment_request')
/**
 * Залог — `trip_deposit` (миграция 103 перевела прежний `trip_finance`).
 * Карточка ведёт в «Бухгалтерию» и закрывается «ОК» без архива.
 */
const isTripFinance = computed(() => item.value.kind === 'trip_deposit')
/**
 * Альманах — оба вида (26.11.2026): `almanac_created` появился в части 3,
 * но ведёт себя так же, как `almanac_changed` — «Перейти» в гостевую
 * с раскрытой секцией. Иначе первая же запись альманаха приходила бы
 * карточкой без действий.
 */
const isAlmanac = computed(
  () =>
    item.value.kind === 'almanac_changed' ||
    item.value.kind === 'almanac_created',
)
const isDirectChat = computed(() => item.value.kind === 'direct_chat')
const unread = computed(() => chatUnreadOf(item.value))

/** Приёмка треков «Треки и маршруты» (15.12.2026). */
const isGeoReview = computed(() => item.value.kind === 'geo_track_review')
const isGeoDeleteRequest = computed(
  () => item.value.kind === 'geo_track_delete_request',
)
const isGeoNotice = computed(
  () =>
    item.value.kind === 'geo_track_approved' ||
    item.value.kind === 'geo_track_rejected' ||
    item.value.kind === 'geo_track_delete_requested' ||
    item.value.kind === 'geo_track_deleted' ||
    item.value.kind === 'geo_track_delete_declined' ||
    item.value.kind === 'geo_track_delete_expired' ||
    item.value.kind === 'geo_track_attention' ||
    item.value.kind === 'geo_riddle_solved' ||
    item.value.kind === 'geo_track_mismatch' ||
    item.value.kind === 'geo_topographer_promoted' ||
    item.value.kind === 'geo_photo_proposal' ||
    item.value.kind === 'geo_author_banned',
)
/** «Просит обратить внимание»: имя трека берём из текста карточки. */
const isGeoAttention = computed(() => item.value.kind === 'geo_track_attention')
/**
 * «Сообщение о несоответствии»: у карточки нет ни «ОК», ни «Открыть трек» —
 * это замечание, которое снимается действием, а не прочтением. Имя объекта
 * в тексте кликабельно (20.12.2026).
 */
const isGeoMismatch = computed(() => item.value.kind === 'geo_track_mismatch')
/** Загадка разгадана: имя разгадавшего уже внутри текста карточки. */
const isGeoRiddle = computed(() => item.value.kind === 'geo_riddle_solved')
const attentionTrackName = computed(() => {
  const match =
    /«([^»]+)»/.exec(item.value.body) ??
    /«([^»]+)»/.exec(item.value.announce)
  return match?.[1] ?? 'трек'
})
/**
 * Текст «Сообщения о несоответствии» с именем объекта:
 * `На объекте «…» отмечено несоответствие: …`. Имя вынимаем из первых
 * кавычек, чтобы сделать его ссылкой, а остальной текст оставить как есть.
 */
const mismatchText = computed(() => {
  if (!isGeoMismatch.value || item.value.geoObjectId === null) return null
  const match = /^(.*?«)([^»]+)(»[\s\S]*)$/.exec(item.value.body)
  if (!match) return null
  return { before: match[1], name: match[2], after: match[3] }
})
const isGeo = computed(
  () => isGeoReview.value || isGeoDeleteRequest.value || isGeoNotice.value,
)
const canOpenGeo = computed(
  () =>
    isGeo.value &&
    item.value.geoObjectId !== null &&
    // У «обратить внимание» и «несоответствия» имя объекта уже кликабельно
    // в тексте, а отдельная кнопка «Открыть трек» только дублирует ссылку.
    !isGeoAttention.value &&
    !isGeoMismatch.value,
)
const canGeoReply = computed(
  () => isGeoReview.value && item.value.subjectUserId !== null,
)

/**
 * Заявка на участие (28.11.2026).
 *
 * У карточки свои кнопки («Принять», «Чат», «Отклонить») и нет «ОК»:
 * уведомление закрывается не человеком, а решением по тикету. Содержимое
 * собирается здесь из `subject*`: аватарка и имя кандидата кликабельны,
 * а `body` сервера остаётся простым текстом для остальных потребителей.
 */
const isParticipantRequest = computed(
  () => item.value.kind === 'participant_request',
)

/**
 * Приглашение в поход — одна кнопка «Посмотреть» (09.12.2026).
 *
 * Заказчик: «ОК» в этой карточке читается как «игнор» — приглашение
 * закрывали, не заходя в поход. Теперь карточка ведёт в «Участники», где
 * лежит блок «Тебя пригласили» с ответом, и **не архивируется кнопкой**:
 * закрыть её можно двойной галочкой секции или крестиком-«ОК» на других
 * карточках — у приглашения такого действия нет.
 */
const isTripInvite = computed(() => item.value.kind === 'trip_invite')

const canActOnRequest = computed(
  () =>
    isParticipantRequest.value &&
    item.value.tripId !== null &&
    item.value.subjectUserId !== null,
)

/**
 * «Текущий список общих продуктов» — только у закупки (§3.14).
 *
 * Карточка закупки ведёт двумя путями: сразу в модалку закупки и просто
 * в «Питание». Первый — основное действие, поэтому стоит первым.
 */
const isMealsPurchase = computed(() => item.value.kind === 'meals_purchase')

/**
 * Вкладка для остальных видов похода — одна таблица `tripTabOf` (§8).
 *
 * Деньги к действию (`money_transfer`), просьба о платеже, залог, альманах
 * и чаты рисуют свои кнопки выше: у них не просто «перейти на вкладку».
 * Остальные виды (трансфер, палатка, раскладка, участники, роли, расход)
 * получают кнопку с названием вкладки — «Трансфер», «Ночёвки», «Питание»,
 * «Участники», «Бухгалтерия».
 */
const genericTab = computed(() => {
  const kind = item.value.kind

  if (
    kind === 'money_transfer' ||
    kind === 'payment_request' ||
    kind === 'trip_deposit' ||
    kind === 'almanac_created' ||
    kind === 'almanac_changed' ||
    kind === 'direct_chat' ||
    kind === 'trip_chat' ||
    /**
     * Заявка на участие (28.11.2026): кнопки решают тикет, перехода
     * на вкладку не нужно. Вторая кнопка «Участники» отвлекала бы
     * от «Принять»/«Отклонить».
     */
    kind === 'participant_request' ||
    /**
     * Приёмка треков (15.12.2026): у карточки свои кнопки, перехода на
     * вкладку похода нет.
     */
    kind === 'geo_track_review' ||
    kind === 'geo_track_approved' ||
    kind === 'geo_track_rejected' ||
    kind === 'geo_track_delete_request' ||
    kind === 'geo_track_delete_requested' ||
    kind === 'geo_track_deleted' ||
    kind === 'geo_track_delete_declined' ||
    kind === 'geo_track_delete_expired' ||
    kind === 'geo_track_attention' ||
    kind === 'geo_riddle_solved' ||
    kind === 'geo_track_mismatch' ||
    kind === 'geo_topographer_promoted' ||
    kind === 'geo_photo_proposal' ||
    kind === 'geo_author_banned' ||
    /**
     * Отмена похода (26.11.2026, §3.3): у карточки только «ОК». Перехода
     * нет намеренно — поход отменён, и вести человека в закрытую правку
     * или в «Гостевую» с историей некуда. Деньги открыты, но это его
     * решение, а не действие по карточке.
     */
    kind === 'trip_cancelled'
  ) {
    return null
  }

  return tripTabOf(kind)
})

/** Подпись кнопки перехода: «Трансфер», «Ночёвки», «Питание»… */
const genericTabLabel = computed(() => {
  // У приглашения кнопка называется действием, а не вкладкой: «Участники»
  // рядом с «ОК» читались как «зайти или проигнорировать».
  if (isTripInvite.value) return 'Посмотреть'

  return notificationActionLabel(item.value.kind, genericTab.value)
})

/**
 * «ОК» есть у всего, что сервер закрывает.
 *
 * Исключения прежние: перевод закрывается только подтверждением (`400`),
 * а у просьбы о платеже действие — «Перейти», кнопка «ОК» там не нужна.
 * Остальные виды, включая все новые, закрываются удалением карточки.
 */
const canMarkOk = computed(
  () =>
    !isTransfer.value &&
    !isPaymentRequest.value &&
    // Заявку не закрывают «ОК»: она уходит, когда её приняли или отклонили.
    !isParticipantRequest.value &&
    // Запрос на проверку трека закрывается только решением топографа.
    !isGeoReview.value &&
    // Запрос на удаление закрывается только решением утвердившего топографа.
    !isGeoDeleteRequest.value &&
    // «Просит обратить внимание» уходит само, когда топограф откроет
    // объект: «ОК» закрыл бы замечание, не показав его. У «несоответствия»
    // тот же смысл: карточка снимается, когда топограф открывает объект.
    !isGeoAttention.value &&
    !isGeoMismatch.value &&
    // Приглашение не архивируется «ОК» (09.12.2026): у карточки одно
    // действие — «Посмотреть», закрытие — двойной галочкой секции.
    !isTripInvite.value,
)

/**
 * Перевод человеку, который уже вышел из похода (25.11.2026).
 *
 * «Бухгалтерия» ушедшему закрыта, но деньги адресованы ему, и только он
 * может сказать «получил». Сервер это разрешает, а карточка объясняет
 * словами, почему кнопка здесь, и что будет без ответа.
 */
const isWithdrawnTransfer = computed(
  () => isTransfer.value && item.value.viewerDeclined === true,
)

/**
 * Анонс под заголовком — только в свёрнутом виде (25.11.2026; отдельное
 * поле `announce` — 26.11.2026, §1.4).
 *
 * Заказчик: превью «дублируется при раскрытии». Поэтому у свёрнутой
 * карточки — `announce`, обрезанный до 75 символов, у раскрытой строки-анонса
 * нет вовсе: у нечата виден полный `body`, у чата — последние 1–3 сообщения.
 * Анонс и содержимое — разные тексты, поэтому обрезка `body` больше
 * не используется.
 */
const announceText = computed(() =>
  props.expanded ? '' : notificationPreview(item.value),
)

/**
 * Текст одного сообщения в раскрытии чата.
 *
 * У чата похода — до 75 символов (§3.20: заказчик уменьшил с 300),
 * у личного диалога остаётся полный текст: §3.21 менять не просил.
 */
function messageText(body: string): string {
  return isDirectChat.value ? plainText(body) : previewLine(body)
}

/**
 * Поле ответа рисуется, только когда есть куда ответить.
 *
 * У «Сообщения отправителю» это диалог перевода. У перевода владельцу
 * виртуального диалога нет вовсе (25.11.2026): писать некому — человека
 * без аккаунта в приложении нет, поэтому и поля нет.
 */
const canReply = computed(
  () =>
    item.value.conversationId !== null &&
    (isChat.value || isTransfer.value),
)

/** Подтверждение возможно, только если сервер дал и поход, и перевод. */
const canConfirm = computed(
  () =>
    isTransfer.value &&
    item.value.tripId !== null &&
    item.value.compensationId !== null,
)

/** Простой текст: пробелы и переводы строк схлопнуты в один. */
function plain(text: string): string {
  return plainText(text)
}

function describe(problem: unknown, fallback: string): string {
  return problem instanceof ApiError ? problem.message : fallback
}

/**
 * «Подтвердить» — та же ручка, что у «Бухгалтерии».
 *
 * Она архивирует карточку с причиной `confirmed` на сервере, поэтому
 * отдельного id действия искать не нужно: ответ на перевод один, и его
 * состояние живёт в компенсации, а не в карточке. После ответа секции
 * перечитываются: карточка исчезает, счётчик уменьшается.
 */
async function confirm(): Promise<void> {
  const { tripId, compensationId } = item.value

  if (!canConfirm.value || tripId === null || compensationId === null) return
  if (isBusy.value) return

  isBusy.value = true
  error.value = null

  try {
    await confirmTripCompensation(tripId, compensationId)
    await store.refresh()
  } catch (problem) {
    error.value = describe(problem, 'Не удалось подтвердить перевод')
  } finally {
    isBusy.value = false
  }
}

/**
 * «OK» — убрать карточку без архива.
 *
 * Так закрываются чаты и альманах: следующее новое сообщение или редакция
 * заведёт карточку заново. Деньгам кнопка не рисуется вовсе.
 */
async function markOk(): Promise<void> {
  if (isBusy.value) return

  isBusy.value = true
  error.value = null

  try {
    await closeNotification(item.value.id)
    await store.refresh()
  } catch (problem) {
    error.value = describe(problem, 'Не удалось закрыть уведомление')
  } finally {
    isBusy.value = false
  }
}

/**
 * «Принять» заявку — та же ручка, что у вкладки «Участники» (28.11.2026).
 *
 * Решение принимает сервер; карточку он же удаляет из панели (она теряет
 * предмет), поэтому после ответа перечитываем секции. `going` — человек
 * сразу идёт: у заявки нет промежуточного «пока не решил», это ответ
 * организатора, а не приглашённого.
 */
async function acceptApplication(): Promise<void> {
  const { tripId, subjectUserId } = item.value

  if (!canActOnRequest.value || tripId === null || subjectUserId === null) return
  if (isBusy.value) return

  isBusy.value = true
  error.value = null

  try {
    await acceptRequest(tripId, subjectUserId, 'going')
    await store.refresh()
  } catch (problem) {
    error.value = describe(problem, 'Не удалось принять заявку')
  } finally {
    isBusy.value = false
  }
}

/** «Отклонить» заявку — `DELETE /trips/:id/requests/:userId`. */
async function declineApplication(): Promise<void> {
  const { tripId, subjectUserId } = item.value

  if (!canActOnRequest.value || tripId === null || subjectUserId === null) return
  if (isBusy.value) return

  isBusy.value = true
  error.value = null

  try {
    await deleteRequest(tripId, subjectUserId)
    await store.refresh()
  } catch (problem) {
    error.value = describe(problem, 'Не удалось отклонить заявку')
  } finally {
    isBusy.value = false
  }
}

/**
 * «Чат» с кандидатом — обычный личный диалог (заказчик, 28.11.2026;
 * включено 02.12.2026).
 *
 * Раньше кнопка была неактивна: считалось, что `POST
 * /api/conversations/direct` требует общего похода. На самом деле с
 * 01.12.2026 сервер открывает личный диалог любому человеку — общий поход
 * и заявка ничего не ограничивают. Поэтому кнопка заводит диалог и ведёт
 * на канонический экран `/messages/:id`, где дальше действуют обычные
 * правила личных диалогов.
 */
async function openCandidateChat(): Promise<void> {
  const subjectUserId = item.value.subjectUserId

  if (!subjectUserId || isBusy.value) return

  isBusy.value = true
  error.value = null

  try {
    const conversation = await openDirectConversation(subjectUserId)

    await router.push({ name: 'messages', params: { id: conversation.id } })
  } catch (problem) {
    error.value =
      problem instanceof ApiError ? problem.message : 'Не удалось открыть переписку'
  } finally {
    isBusy.value = false
  }
}

/**
 * Поле ответа — обычное личное сообщение.
 *
 * У денег это «Сообщение отправителю»: уходит в диалог через обычную ручку
 * сообщений и **таймер автосогласия не трогает** — через 72 часа перевод
 * засчитается сам, а реплика «деньги ещё не пришли» останется в переписке.
 * У чатов — быстрый ответ, чтобы не открывать экран.
 */
async function send(): Promise<void> {
  const body = draft.value.trim()

  if (!body || isBusy.value) return

  isBusy.value = true
  error.value = null

  try {
    if (canGeoReply.value && item.value.subjectUserId !== null) {
      // Топограф пишет автору в обычный личный диалог — без
      // отдельного мессенджера и без хранения текста в уведомлении.
      const conversation = await openDirectConversation(item.value.subjectUserId)
      await sendConversationMessage(conversation.id, body)
      draft.value = ''
      return
    }

    const conversationId = item.value.conversationId
    if (conversationId === null) return

    await sendConversationMessage(conversationId, body)
    draft.value = ''
    // Предпросмотр карточки собирает сервер из сообщений: своё сообщение
    // появится в нём только после перечитывания.
    await store.refresh()
  } catch (problem) {
    error.value = describe(problem, 'Не удалось отправить сообщение')
  } finally {
    isBusy.value = false
  }
}

/** «Открыть трек» — страница «Треки и маршруты» с выбранным объектом. */
async function openGeoTrack(): Promise<void> {
  const id = item.value.geoObjectId
  if (!id) return
  await router.push({ path: '/tracks', query: { object: id } })
}

async function approveGeo(): Promise<void> {
  const id = item.value.geoObjectId
  if (!isGeoReview.value || !id || isBusy.value) return

  isBusy.value = true
  error.value = null
  try {
    await approveGeoObjectTrack(id)
    await store.refresh()
  } catch (problem) {
    error.value = describe(problem, 'Не удалось утвердить трек')
  } finally {
    isBusy.value = false
  }
}

async function rejectGeo(verdict: 'adequate' | 'scoundrel'): Promise<void> {
  const id = item.value.geoObjectId
  if (!isGeoReview.value || !id || isBusy.value) return

  isBusy.value = true
  error.value = null
  try {
    await rejectGeoObjectTrack(id, verdict)
    rejectGeoOpen.value = false
    await store.refresh()
  } catch (problem) {
    error.value = describe(problem, 'Не удалось отклонить трек')
  } finally {
    isBusy.value = false
  }
}

/** Подтвердить удаление трека (утвердивший топограф). */
async function approveGeoDelete(): Promise<void> {
  const id = item.value.geoObjectId
  if (!isGeoDeleteRequest.value || !id || isBusy.value) return

  isBusy.value = true
  error.value = null
  try {
    await approveGeoDeletion(id)
    await store.refresh()
  } catch (problem) {
    error.value = describe(problem, 'Не удалось удалить трек')
  } finally {
    isBusy.value = false
  }
}

/** Оставить трек: запрос на удаление отклонён. */
async function declineGeoDelete(): Promise<void> {
  const id = item.value.geoObjectId
  if (!isGeoDeleteRequest.value || !id || isBusy.value) return

  isBusy.value = true
  error.value = null
  try {
    await declineGeoDeletion(id)
    await store.refresh()
  } catch (problem) {
    error.value = describe(problem, 'Не удалось отклонить запрос')
  } finally {
    isBusy.value = false
  }
}

/** «Перейти» у просьбы о платеже — «Бухгалтерия» похода. */
function goFinance(): void {
  if (item.value.tripId === null) return

  void router.push({ path: `/trips/${item.value.tripId}`, query: { tab: 'finance' } })
}

/**
 * Переход на вкладку похода для нового вида (§8).
 *
 * Вкладку выбирает `tripTabOf`, подпись — `tripTabLabel`. Так «Трансфер»,
 * «Ночёвки» и «Питание» не требуют по ветке условий на вид в карточке.
 */
function goTab(): void {
  const tab = genericTab.value
  if (item.value.tripId === null || tab === null) return

  void router.push({ path: `/trips/${item.value.tripId}`, query: { tab } })
}

/** «Текущий список общих продуктов» — «Питание» с открытой модалкой закупки. */
function goShopping(): void {
  if (item.value.tripId === null) return

  void router.push(shoppingRoute(item.value.tripId))
}

/**
 * «Перейти» у альманаха — гостевая похода с раскрытой секцией.
 *
 * Секция «Альманах» сворачиваемая и помнит состояние в `localStorage`
 * (`GuestTripView.vue`); без записи перехода человек попал бы на свёрнутую
 * секцию и не увидел, о чём уведомление.
 */
function goAlmanac(): void {
  if (item.value.tripId === null) return

  openAlmanacSection(item.value.tripId)
  void router.push({ path: `/trips/${item.value.tripId}`, query: { tab: 'guest' } })
}

/** «Открыть чат» у личного сообщения — экран переписки. */
function openDirectChat(): void {
  if (item.value.conversationId === null) return

  void router.push(`/messages/${item.value.conversationId}`)
}
</script>

<template>
  <article
    class="rounded-xl border border-border bg-bg"
    :data-test="`${testPrefix}-card-${item.id}`"
  >
    <button
      type="button"
      class="flex w-full cursor-pointer items-start gap-2 px-2 py-2 text-left"
      :aria-expanded="expanded"
      @click="emit('toggle')"
    >
      <span class="min-w-0 flex-1">
        <span class="flex items-baseline gap-2">
          <!--
            Заголовок карточки всегда жирный (25.11.2026, замечание
            заказчика: «заголовки у всех уведомлений должны быть жирные;
            про залог и требование компенсации не bold»). Прежнее правило
            «жирный только у непрочитанного» работало для чатов, но у денег
            и альманаха непрочитанного не бывает — они выглядели бледно.
            Непрочитанное по-прежнему показывает счётчик, а не вес шрифта.
          -->
          <span
            class="truncate text-sm font-semibold text-text"
            :data-test="`${testPrefix}-title-${item.id}`"
          >
            {{ item.title }}
          </span>
          <span class="ml-auto shrink-0 text-xs text-muted">
            {{ conversationTime(item.updatedAt) }}
          </span>
        </span>

        <!--
          Анонс — только у свёрнутой карточки и только из `announce`.
          У чата это «автор: последнее сообщение», обрезанное до 75
          символов, у денег и альманаха — свой анонс. В раскрытии строки
          нет: там полный текст или сообщения, и дубль был бы именно тем,
          на что жаловался заказчик.
        -->
        <span
          v-if="announceText"
          class="mt-0.5 block text-xs text-muted"
          :data-test="`${testPrefix}-announce-${item.id}`"
        >
          {{ announceText }}
        </span>
      </span>

      <span
        v-if="unread > 0"
        class="shrink-0 rounded-full bg-primary px-1.5 text-xs font-medium text-white"
        :data-test="`${testPrefix}-unread-${item.id}`"
      >
        {{ unread }}
      </span>
    </button>

    <div v-if="expanded" class="flex flex-col gap-2 px-2 pb-2">
      <p
        v-if="error"
        class="text-xs text-red-600"
        :data-test="`${testPrefix}-error`"
      >
        {{ error }}
      </p>

      <!--
        Текст карточки целиком — только у нечатов. У чата вместо текста
        последние сообщения: заголовок уже показывает последнее, повторять
        его абзацем незачем.
      -->
      <p v-if="!isChat && !isParticipantRequest && !isGeoAttention && !(isGeoMismatch && mismatchText)" class="text-xs leading-relaxed text-text">
        {{ plain(item.body) }}
      </p>

      <!-- «Сообщение о несоответствии»: имя объекта в тексте — ссылка;
           кнопок «Открыть трек» и «ОК» у карточки нет (20.12.2026). -->
      <p
        v-if="isGeoMismatch && mismatchText"
        class="text-xs leading-relaxed text-text"
        :data-test="`${testPrefix}-geo-mismatch-text`"
      >
        {{ mismatchText.before }}<RouterLink
          :to="{ path: '/tracks', query: { object: item.geoObjectId } }"
          class="font-medium text-primary hover:underline"
          :data-test="`${testPrefix}-geo-mismatch-track`"
        >{{ mismatchText.name }}</RouterLink>{{ mismatchText.after }}
      </p>

      <!--
        Упомянутый человек в уведомлениях по трекам — ссылка на профиль с
        аватаркой (15.12.2026). Имя в `body` не дублируем: оно приходит
        отдельным полем `subject*`.
      -->
      <div
        v-if="isGeo && item.subjectUserId && !isGeoRiddle"
        class="flex items-center gap-2 text-xs leading-relaxed text-text"
        :data-test="`${testPrefix}-geo-subject`"
      >
        <RouterLink
          :to="{ name: 'person', params: { id: item.subjectUserId } }"
          class="shrink-0"
          :aria-label="`Профиль: ${item.subjectName ?? 'участник'}`"
        >
          <UserAvatar
            :src="item.subjectAvatarUrl"
            :alt="item.subjectName ?? 'Участник'"
            :size="24"
          />
        </RouterLink>
        <RouterLink
          :to="{ name: 'person', params: { id: item.subjectUserId } }"
          class="font-medium text-text hover:text-primary hover:underline"
          :data-test="`${testPrefix}-geo-subject-name`"
        >
          {{ item.subjectName ?? 'Участник' }}
        </RouterLink>
      </div>

      <!-- «Просит обратить внимание»: пользователь (аватар и имя выше) +
           ссылка на трек (16.12.2026). -->
      <p
        v-if="isGeoAttention"
        class="text-xs leading-relaxed text-text"
        :data-test="`${testPrefix}-geo-attention-text`"
      >
        просит обратить внимание на
        <RouterLink
          :to="{ path: '/tracks', query: { object: item.geoObjectId } }"
          class="font-medium text-primary hover:underline"
          :data-test="`${testPrefix}-geo-attention-track`"
        >
          {{ attentionTrackName }}
        </RouterLink>
      </p>

      <!--
        Содержимое заявки (28.11.2026): аватарка и имя кандидата —
        кликабельные, ведут в его профиль. Собираем здесь, а не из `body`:
        аватарку и ссылку текстом не передать.
      -->
      <div
        v-if="isParticipantRequest && item.subjectUserId"
        class="flex items-center gap-2 text-xs leading-relaxed text-text"
        :data-test="`${testPrefix}-request-subject`"
      >
        <RouterLink
          :to="{ name: 'person', params: { id: item.subjectUserId } }"
          class="shrink-0"
          :aria-label="`Профиль: ${item.subjectName ?? 'кандидат'}`"
          :data-test="`${testPrefix}-request-avatar`"
        >
          <UserAvatar
            :src="item.subjectAvatarUrl"
            :alt="item.subjectName ?? 'Кандидат'"
            :size="32"
          />
        </RouterLink>

        <span>
          <RouterLink
            :to="{ name: 'person', params: { id: item.subjectUserId } }"
            class="font-medium text-text underline-offset-2 hover:text-primary hover:underline"
            :data-test="`${testPrefix}-request-name`"
          >
            {{ item.subjectName ?? 'Кандидат' }}
          </RouterLink>
          желает принять участие
        </span>
      </div>

      <!--
        Перевод ушедшему: «Бухгалтерия» закрыта, подтвердить можно только
        здесь. Вторая половина фразы — про срок автосогласия, чтобы человек
        понимал, что будет, если не ответить.
      -->
      <p
        v-if="isWithdrawnTransfer"
        class="text-xs leading-relaxed text-muted"
        :data-test="`${testPrefix}-declined-hint`"
      >
        Ты не идёшь в этом походе — «Бухгалтерия» тебе закрыта. Подтвердить
        получение можно здесь; без ответа перевод засчитается сам через
        72 часа.
      </p>

      <ol
        v-if="isChat && item.preview.length > 0"
        class="flex flex-col gap-1"
        :data-test="`${testPrefix}-messages-${item.id}`"
      >
        <li
          v-for="message in item.preview"
          :key="message.id"
          class="rounded-lg bg-field px-2 py-1"
        >
          <span class="block text-xs font-medium text-text">
            {{ message.senderName ?? 'Кто-то' }}
          </span>
          <span class="block text-xs leading-relaxed text-text">
            {{ messageText(message.body) }}
          </span>
        </li>
      </ol>

      <!-- Поле ответа: «Сообщение отправителю» у денег, быстрый ответ у чатов. -->
      <div v-if="canReply || canGeoReply" class="flex gap-1">
        <input
          v-model="draft"
          type="text"
          class="min-w-0 flex-1 rounded-lg border border-border bg-field px-2 py-1 text-xs text-text outline-none focus:border-primary"
          :placeholder="
            isTransfer
              ? 'Сообщение отправителю:'
              : canGeoReply
                ? 'Сообщение автору:'
                : 'Ответить…'
          "
          :aria-label="
            isTransfer
              ? 'Сообщение отправителю'
              : canGeoReply
                ? 'Сообщение автору'
                : 'Быстрый ответ'
          "
          :data-test="`${testPrefix}-reply-input`"
        />
        <button
          type="button"
          class="cursor-pointer rounded-lg border border-border px-2 py-1 text-xs text-text disabled:cursor-not-allowed disabled:opacity-50"
          :disabled="!draft.trim() || isBusy"
          :data-test="`${testPrefix}-reply-send`"
          @click="send()"
        >
          →
        </button>
      </div>

      <div class="flex flex-wrap items-center gap-2">
        <button
          v-if="canConfirm"
          type="button"
          class="cursor-pointer rounded-lg bg-primary px-2 py-1 text-xs font-medium text-white disabled:cursor-not-allowed disabled:opacity-50"
          :disabled="isBusy"
          :data-test="`${testPrefix}-confirm`"
          @click="confirm()"
        >
          Подтвердить
        </button>

        <button
          v-if="canOpenGeo"
          type="button"
          class="cursor-pointer rounded-lg border border-border px-2 py-1 text-xs text-text"
          :data-test="`${testPrefix}-geo-open`"
          @click="openGeoTrack()"
        >
          {{ isGeoRiddle ? 'Открыть загадку' : 'Открыть трек' }}
        </button>

        <button
          v-if="isGeoReview"
          type="button"
          class="cursor-pointer rounded-lg bg-primary px-2 py-1 text-xs font-medium text-white disabled:cursor-not-allowed disabled:opacity-50"
          :disabled="isBusy"
          :data-test="`${testPrefix}-geo-approve`"
          @click="approveGeo()"
        >
          Утвердить
        </button>

        <button
          v-if="isGeoReview"
          type="button"
          class="cursor-pointer rounded-lg border border-border px-2 py-1 text-xs text-text disabled:cursor-not-allowed disabled:opacity-50"
          :disabled="isBusy"
          :data-test="`${testPrefix}-geo-reject`"
          @click="rejectGeoOpen = true"
        >
          Отклонить
        </button>
      </div>

      <div
        v-if="isGeoReview && rejectGeoOpen"
        class="flex flex-col gap-2 rounded-lg border border-danger/40 bg-danger/5 p-2"
        :data-test="`${testPrefix}-geo-reject-question`"
      >
        <p class="text-xs leading-relaxed text-text">
          Причина отклонения не грубая, автор адекватный или конченый?
        </p>
        <div class="flex flex-wrap gap-1">
          <button
            type="button"
            class="cursor-pointer rounded-lg border border-border bg-surface px-2 py-1 text-xs text-text disabled:cursor-not-allowed disabled:opacity-50"
            :disabled="isBusy"
            :data-test="`${testPrefix}-geo-reject-adequate`"
            @click="rejectGeo('adequate')"
          >
            Адекватный
          </button>
          <button
            type="button"
            class="cursor-pointer rounded-lg border border-danger px-2 py-1 text-xs text-danger disabled:cursor-not-allowed disabled:opacity-50"
            :disabled="isBusy"
            :data-test="`${testPrefix}-geo-reject-scoundrel`"
            @click="rejectGeo('scoundrel')"
          >
            Конченый
          </button>
          <button
            type="button"
            class="cursor-pointer rounded-lg px-2 py-1 text-xs text-muted"
            :disabled="isBusy"
            :data-test="`${testPrefix}-geo-reject-cancel`"
            @click="rejectGeoOpen = false"
          >
            Отмена
          </button>
        </div>
      </div>

      <div class="flex flex-wrap items-center gap-2">
        <button
          v-if="isGeoDeleteRequest"
          type="button"
          class="cursor-pointer rounded-lg bg-primary px-2 py-1 text-xs font-medium text-white disabled:cursor-not-allowed disabled:opacity-50"
          :disabled="isBusy"
          :data-test="`${testPrefix}-geo-delete-approve`"
          @click="approveGeoDelete()"
        >
          Удалить объект
        </button>

        <button
          v-if="isGeoDeleteRequest"
          type="button"
          class="cursor-pointer rounded-lg border border-border px-2 py-1 text-xs text-text disabled:cursor-not-allowed disabled:opacity-50"
          :disabled="isBusy"
          :data-test="`${testPrefix}-geo-delete-decline`"
          @click="declineGeoDelete()"
        >
          Оставить
        </button>

        <button
          v-if="canActOnRequest"
          type="button"
          class="cursor-pointer rounded-lg bg-primary px-2 py-1 text-xs font-medium text-white disabled:cursor-not-allowed disabled:opacity-50"
          :disabled="isBusy"
          :data-test="`${testPrefix}-request-accept`"
          @click="acceptApplication()"
        >
          Принять
        </button>

        <!--
          «Чат» с кандидатом — обычный личный диалог (02.12.2026): сервер
          разрешает его до общего похода, кнопка ведёт на `/messages/:id`.
        -->
        <button
          v-if="canActOnRequest"
          type="button"
          class="cursor-pointer rounded-lg border border-border px-2 py-1 text-xs text-text disabled:cursor-not-allowed disabled:opacity-50"
          :disabled="isBusy"
          title="Открыть личный чат с кандидатом"
          :data-test="`${testPrefix}-request-chat`"
          @click="openCandidateChat()"
        >
          Чат
        </button>

        <button
          v-if="canActOnRequest"
          type="button"
          class="cursor-pointer rounded-lg border border-border px-2 py-1 text-xs text-text disabled:cursor-not-allowed disabled:opacity-50"
          :disabled="isBusy"
          :data-test="`${testPrefix}-request-decline`"
          @click="declineApplication()"
        >
          Отклонить
        </button>

        <button
          v-if="isPaymentRequest"
          type="button"
          class="cursor-pointer rounded-lg bg-primary px-2 py-1 text-xs font-medium text-white"
          :data-test="`${testPrefix}-go-finance`"
          @click="goFinance()"
        >
          Перейти
        </button>

        <!--
          Общегрупповое уведомление о деньгах похода (25.11.2026): не «ты
          должен», а приглашение разобраться самому. «ОК» закрывает карточку
          без архива — это напоминание, а не долг.
        -->
        <button
          v-if="isTripFinance"
          type="button"
          class="cursor-pointer rounded-lg bg-primary px-2 py-1 text-xs font-medium text-white"
          :data-test="`${testPrefix}-go-finance`"
          @click="goFinance()"
        >
          Перейти в бухгалтерию
        </button>

        <button
          v-if="isAlmanac"
          type="button"
          class="cursor-pointer rounded-lg border border-border px-2 py-1 text-xs text-text"
          :data-test="`${testPrefix}-go-almanac`"
          @click="goAlmanac()"
        >
          Перейти
        </button>

        <!--
          «Текущий список общих продуктов» — основное действие закупки
          (§3.14): сразу в модалку закупки, а не в общий экран «Питания».
        -->
        <button
          v-if="isMealsPurchase"
          type="button"
          class="cursor-pointer rounded-lg bg-primary px-2 py-1 text-xs font-medium text-white"
          :data-test="`${testPrefix}-go-shopping`"
          @click="goShopping()"
        >
          Текущий список общих продуктов
        </button>

        <!--
          Вкладка нового вида: «Трансфер», «Ночёвки», «Питание», «Участники»,
          «Бухгалтерия». Таблица переходов — `tripTabOf` в
          `utils/notifications.ts`, чтобы карточка и тесты не держали свои
          копии названий.
        -->
        <button
          v-if="genericTab !== null"
          type="button"
          class="cursor-pointer rounded-lg border border-border px-2 py-1 text-xs text-text"
          :data-test="`${testPrefix}-go-tab`"
          @click="goTab()"
        >
          {{ genericTabLabel }}
        </button>

        <button
          v-if="canMarkOk"
          type="button"
          class="cursor-pointer rounded-lg border border-border px-2 py-1 text-xs text-text disabled:cursor-not-allowed disabled:opacity-50"
          :disabled="isBusy"
          :data-test="`${testPrefix}-ok`"
          @click="markOk()"
        >
          ОК
        </button>

        <button
          v-if="isDirectChat"
          type="button"
          class="ml-auto cursor-pointer text-xs text-primary underline-offset-2 hover:underline"
          :data-test="`${testPrefix}-open-chat`"
          @click="openDirectChat()"
        >
          Открыть чат
        </button>
      </div>
    </div>
  </article>
</template>

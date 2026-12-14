<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue'
import { RouterLink, useRouter } from 'vue-router'

import { listContactGroups, type ContactGroup } from '@/api/contacts'
import { openDirectConversation } from '@/api/conversations'
import { ApiError } from '@/api/errors'
import { subscribeTripEvents } from '@/api/events'
import { getTripDeparture } from '@/api/finance'
import type { TripDeparture } from '@/types/finance'
import {
  acceptRequest,
  addVirtualParticipant,
  createRequest,
  createVirtualParticipant,
  deleteRequest,
  fetchRoles,
  listParticipants,
  listRequests,
  removeParticipant,
  setMyStatus,
  setParticipantRoles,
  setParticipantStatus,
  setTripPresence,
} from '@/api/trips'
import {
  listMyVirtual,
  searchUsers,
  type UserSearchResult,
  type VirtualUser,
} from '@/api/users'
import UserAvatar from '@/components/ui/UserAvatar.vue'
import { queuePresenceChange } from '@/offline/presenceOutbox'
import { useAuthStore } from '@/stores/auth'
import { useOfflineStore } from '@/stores/offline'
import { applyPresence, canMarkReturn } from '@/utils/presence'
import TripChat from '@/views/trips/TripChat.vue'
import {
  PARTICIPANT_STATUS_LABELS,
  PRESENCE_STATUS_LABELS,
  type ParticipantStatus,
  type PresenceAction,
  type PresenceStatus,
  type RoleOption,
  type Trip,
  type TripParticipant,
  type TripRequest,
  type TripRole,
} from '@/types/trips'
import type { Gender } from '@/api/types'

/**
 * Вкладка «Участники»: состав, роли и тикеты — приглашения и заявки.
 *
 * **Один экран, а не два.** Заявки и состав — про одно и то же: кто идёт
 * и кто просится. Разнести их по вкладкам значило бы заставлять
 * организатора ходить между экранами, чтобы решить, кого брать.
 *
 * **Что видит человек, зависит от его роли в походе**, и это не украшение:
 * участнику незачем кнопка «убрать», а постороннему — список чужих заявок
 * (его и не отдаёт бэкенд). Права решает сервер; интерфейс лишь не
 * показывает то, что заведомо не сработает.
 *
 * **Роли назначают организатор и соорганизатор** (20.11.2026: у
 * соорганизатора право на вкладку «Участники» — правило кода, а не строка
 * матрицы; это решает бэкенд, сюда приходит `canManageRoles`). Сами
 * участники ролями не управляют даже своими: роль — обязательство перед
 * походом, а не нашивка (решение заказчика 21.10.2026).
 *
 * **Люди без аккаунта (31.10.2026).** Организатор заводит человека, которого
 * нет на сайте («Дядя Витя»): строка `users` без входа, статус сразу «идёт».
 * Он живёт в походе как обычный участник — состав, палатки, трансфер,
 * питание, — но помечен «без аккаунта», и роли ему фронт не предлагает:
 * «по факту это только для информации, все действия совершает организатор».
 *
 * Заведённые им люди остаются в его личном списке (`GET /api/users/me/virtual`)
 * и добавляются в следующий поход одним нажатием: строка одна на человека.
 * **Правки и удаление самой записи живут в «Контактах»** (`/people`,
 * 10.11.2026 и 27.11.2026): переименование видно во всех походах сразу, а
 * удаление до начала похода уносит человека и из состава (после — бэкенд
 * отвечает 409, потому что участник прошедшего похода нужен истории).
 * В «Участниках» записи не правят: здесь только «Удалить» из состава —
 * текстовая кнопка, без модалки. Такое удаление обратимо одним нажатием
 * («В поход»), поэтому подтверждения не спрашиваем.
 *
 * Все действия перезагружают список целиком: состав и тикеты связаны
 * (приглашение сразу добавляет человека в состав), и собирать новое
 * состояние из ответов вручную — верный способ показать неправду.
 */
const props = withDefaults(
  defineProps<{
    trip: Trip
    /** Может ли смотрящий назначать роли: считает бэкенд по правам вкладки. */
    canManageRoles?: boolean
  }>(),
  { canManageRoles: false },
)

const emit = defineEmits<{ changed: [] }>()

const auth = useAuthStore()
const offline = useOfflineStore()
const router = useRouter()

/**
 * Свои варианты участия. «Не иду» подписано словами, а не статусом:
 * `declined` в кнопке читалось бы как системный код.
 *
 * `helping` — «помогаю, но не иду» (вернулся 20.11.2026): заказчик
 * разрешил соорганизатору быть `helping` и `maybe`. Вторая кнопка из трёх
 * здесь не потому, что так удобнее, а потому что это отдельное состояние:
 * человек помогает с подготовкой, а в поле не едет
 * ([lifecycle.md](../../../docs/ph/lifecycle.md) §4.5).
 */
const MY_STATUSES: ParticipantStatus[] = ['going', 'maybe', 'helping', 'declined']

const participants = ref<TripParticipant[]>([])
const requests = ref<TripRequest[]>([])
const isLoading = ref(true)
const error = ref<string | null>(null)
const actionError = ref<string | null>(null)
const pendingUserId = ref<string | null>(null)

/**
 * Роли без «Организатора» и без «Соорганизатора»: у обоих есть своя
 * подпись и свой бейдж ниже, и роль выводилась дважды —
 * «Организатор · организатор похода» (20.11.2026: то же у соорганизатора).
 */
function extraRoles(person: TripParticipant): TripRole[] {
  return person.roles.filter(
    (role) => role.code !== 'organizer' && role.code !== 'coOrganizer',
  )
}

const isOrganizer = computed(() => props.trip.organizerUserId === auth.user?.id)

const me = computed(
  () => participants.value.find((person) => person.userId === auth.user?.id) ?? null,
)

/** Соорганизатор — по роли: после старта состав добирают он и организатор. */
const isCoOrganizer = computed(() =>
  (me.value?.roles ?? []).some((role) => role.code === 'coOrganizer'),
)

/** Этот человек — соорганизатор: бейдж в его строке состава (20.11.2026). */
function isCoOrganizerOf(person: TripParticipant): boolean {
  return person.roles.some((role) => role.code === 'coOrganizer')
}

/**
 * Можно ли убрать человека из состава.
 *
 * Организатор — всегда (кроме автора похода), соорганизатор — тоже, но
 * **не другого соорганизатора**: убрать его значило бы снять с него
 * полномочия, а это решает только организатор (20.11.2026,
 * [lifecycle.md](../../../docs/ph/lifecycle.md) §4.5). Сервер отвечает так
 * же; здесь проверка, чтобы не предлагать кнопку, которая получит 403.
 */
function canRemovePerson(person: TripParticipant): boolean {
  if (isFrozen.value || person.isOrganizer) return false
  if (!isOrganizer.value && !isCoOrganizer.value) return false
  if (isOrganizer.value) return true
  return !isCoOrganizerOf(person)
}

/**
 * Кто добирает состав после старта (20.11.2026): организатор и соорганизатор.
 *
 * Проверка та же, что на сервере; здесь она нужна, чтобы не показывать
 * кнопки, которые заведомо ответят 403.
 */
const canManagePeople = computed(() => isOrganizer.value || isCoOrganizer.value)

/**
 * Поход завершён (20.11.2026): состав — история, и менять его нельзя даже
 * организатору. Присутствие после завершения **закрыто** (11.12.2026):
 * завершение само проставило возвращение всем идущим, и новая отметка
 * откатила бы факт. У отменённого похода отметки остаются.
 * Флаги ниже гасят кнопки, которые заведомо получат 409: сам статус,
 * «Взять в поход», «Убрать», приглашение и людей без аккаунта.
 */
const isCompleted = computed(() => Boolean(props.trip.completedAt))

/**
 * Отменённый поход заморожен так же, как завершённый (26.11.2026, §4.6):
 * состав — история, статусы и приглашения закрыты, сервер ответит 409.
 * Отметки присутствия остаются доступны, как и у завершённого: перекличка —
 * не содержимое похода, и после отмены людям тоже важно отметиться дома.
 */
const isCancelled = computed(() => Boolean(props.trip.cancelledAt))

/** Поход закрыт: завершён или отменён. */
const isFrozen = computed(() => isCompleted.value || isCancelled.value)

// ───────────────────────────── присутствие (17.11.2026) ─────────────────────────────

/**
 * «На маршруте / Вернулся / Не отметился» — перекличка, а не факт похода.
 *
 * Отмечает **любой идущий**: себе и любому другому, включая человека без
 * аккаунта (решение 16.11.2026: «они теперь в одной лодке»). Поэтому
 * кнопки есть у всех идущих, а не только у организатора.
 *
 * **Возвращение — только своё** (17.11.2026). Заказчик: «уберём возможность
 * отмечать возвращение за других живых участников». Приход по-прежнему
 * отмечают за любого — телефон мог остаться дома; «вернулся» человек
 * ставит сам, а за человека без аккаунта — любой идущий, у того нет входа.
 *
 * Отметки разрешены и без связи, кроме возвращения: «нельзя отметить
 * возвращение без связи». Без сети отметка прихода ложится в очередь и
 * уходит сама, когда связь появляется.
 */
const presenceBusyUserId = ref<string | null>(null)

/** Отметка легла в очередь: связи нет, отправится, когда появится. */
const presenceQueued = ref(false)

const canMarkPresence = computed(() => me.value?.status === 'going')

/** Статус присутствия: поле необязательное — старая копия его не знает. */
function presenceOf(person: TripParticipant): PresenceStatus {
  return person.presenceStatus ?? 'none'
}

/** Можно ли этому человеку поставить возвращение (себе или виртуальному). */
function canMarkPersonReturn(person: TripParticipant): boolean {
  return canMarkReturn(person, auth.user?.id ?? '', offline.isOnline)
}

/** Кто поставил отметку — имя из состава: автор всегда идущий участник. */
function presenceUpdaterName(person: TripParticipant): string | null {
  if (!person.presenceUpdatedByUserId) return null

  const author = participants.value.find(
    (item) => item.userId === person.presenceUpdatedByUserId,
  )
  if (author === undefined || author.userId === person.userId) return null

  return author.displayName
}

/**
 * Одна кнопка на строку: следующее осмысленное действие.
 *
 * `null` — действия нет: живому участнику на маршруте возвращение ставит
 * только он сам (и только со связью), а «Снять» рядом остаётся.
 */
function nextPresenceAction(person: TripParticipant): PresenceAction | null {
  if (presenceOf(person) === 'none') return 'route'
  if (presenceOf(person) !== 'route') return null

  return canMarkPersonReturn(person) ? 'returned' : null
}

function nextPresenceLabel(person: TripParticipant): string {
  return presenceOf(person) === 'route' ? 'Вернулся' : 'На маршруте'
}

/** Поход уже начался по плану — только тогда «не отметился» что-то значит. */
const hasStarted = computed(
  () => props.trip.startsAt !== null && new Date(props.trip.startsAt).getTime() <= Date.now(),
)

/** Поход уже закончился по плану: заявку подтвердить нельзя (20.11.2026). */
const hasEnded = computed(
  () => props.trip.endsAt !== null && new Date(props.trip.endsAt).getTime() <= Date.now(),
)

/**
 * Сам человек после старта в «иду» не переводится (20.11.2026): дверь
 * открыта только организатору и соорганизатору. Сервер отвечает 409,
 * кнопка просто не обещает лишнего.
 */
const canSetGoing = computed(() => !hasStarted.value || canManagePeople.value)

/**
 * Кнопки «Иду ли я». У автора нет «Не иду» (27.11.2026).
 *
 * Заказчик: «у автора не может быть кнопки „Не иду“». Автор не выходит из
 * состава — он его собирает; остальные варианты участия («Иду», «Пока не
 * решил», «Помогаю, но не иду») ему по-прежнему доступны. Правило живёт
 * здесь, а не в разметке: кнопки рисуются одним циклом, и вычёркивать одну
 * условием внутри цикла — верный способ забыть про неё в следующей правке.
 */
const myStatuses = computed(() =>
  MY_STATUSES.filter((value) => !(value === 'declined' && me.value?.isOrganizer)),
)

/**
 * Готовность ещё не выбрана — `maybe` («Пока не решил», 09.12.2026).
 *
 * Заказчик: у приглашённого кнопки ответа яркие, пока он не ответил,
 * и то же — у участника, который ещё не выбрал готовность. После клика
 * блок становится обычным: человек сказал, и подсвечивать больше нечего.
 */
const readinessUndecided = computed(() => me.value?.status === 'maybe')

/**
 * Показывать ли присутствие в строке: до старта «не отметился» — шум.
 *
 * Завершённый поход перекличку не показывает (11.12.2026): автор нажал
 * «Поход состоялся» — значит все дома, и «Сбросить / На маршруте» в истории
 * были бы приглашением откатить факт. У отменённого похода отметки
 * остаются: похода не будет, а «кто дома» знать надо.
 */
function showPresence(person: TripParticipant): boolean {
  if (person.status === 'declined') return false
  if (isCompleted.value) return false

  return presenceOf(person) !== 'none' || hasStarted.value
}

/** Цвет статуса: «на маршруте» — живой, «вернулся» и «не отметился» — тихие. */
function presenceClass(person: TripParticipant): string {
  return presenceOf(person) === 'route'
    ? 'border-emerald-700 text-emerald-700'
    : 'border-border text-muted'
}

async function markPresence(
  person: TripParticipant,
  action: PresenceAction,
): Promise<void> {
  if (presenceBusyUserId.value !== null) return

  // Возвращение — только своё и только со связью. Кнопки это уже
  // показывают, но очередь и сервер должны получить то же правило.
  if (action === 'returned' && !canMarkPersonReturn(person)) {
    actionError.value = offline.isOnline
      ? 'Вернулся участник отмечает сам; за человека без аккаунта — любой идущий'
      : 'Вернуться можно только со связью — отметь, когда появится сеть'
    return
  }

  presenceBusyUserId.value = person.userId
  actionError.value = null
  presenceQueued.value = false

  try {
    // Без связи — в очередь: отметка не правка похода, её можно отправить
    // позже. Экран показывает результат сразу, чтобы человек не нажимал
    // второй раз «на всякий случай».
    if (!offline.isOnline) {
      const at = new Date().toISOString()
      await queuePresenceChange(props.trip.id, {
        userId: person.userId,
        status: action,
        at,
      })

      const index = participants.value.findIndex(
        (item) => item.userId === person.userId,
      )
      if (index !== -1) {
        participants.value[index] = applyPresence(
          participants.value[index]!,
          action,
          auth.user?.id ?? person.userId,
          at,
        )
      }

      presenceQueued.value = true
      return
    }

    const updated = await setTripPresence(props.trip.id, person.userId, action)
    const index = participants.value.findIndex(
      (item) => item.userId === updated.userId,
    )
    if (index !== -1) participants.value[index] = updated
  } catch (problem) {
    actionError.value =
      problem instanceof ApiError
        ? problem.message
        : 'Не удалось поставить отметку присутствия'
  } finally {
    presenceBusyUserId.value = null
  }
}

/**
 * Кто приводит своих людей: приглашает и заводит без аккаунта.
 *
 * Организатор — всегда. Идущий участник — только пока у похода включено
 * открытое участие (13.11.2026, по умолчанию включено). Приглашённому рано:
 * он ещё не участник.
 *
 * **После старта — только организатор и соорганизатор** (20.11.2026):
 * набор закрыт, состав добирают они вдвоём.
 *
 * Флаг — правило похода, а не роли: в одном походе «свои» приветствуются,
 * в другом организатор собирает состав сам. Права решает сервер и отвечает
 * 403; здесь мы просто не показываем секции, которые заведомо не сработают.
 */
const canBringPeople = computed(
  () =>
    !isFrozen.value &&
    (canManagePeople.value ||
      (!hasStarted.value &&
        props.trip.openParticipation !== false &&
        me.value?.status === 'going')),
)

/**
 * Моя заявка, если я её подавал и она ещё висит.
 *
 * Только `direction === 'apply'` (09.12.2026): тикет приглашения приходит
 * в тот же список, и без фильтра приглашённый видел «Заявка отправлена,
 * ждём ответа организатора» — хотя это его позвали, а не он просился.
 */
const myRequest = computed(
  () =>
    requests.value.find(
      (request) =>
        request.direction === 'apply' && request.userId === auth.user?.id,
    ) ?? null,
)

/** Заявки решают организатор и соорганизатор: им и показываем. */
const applications = computed(() => requests.value.filter((item) => item.direction === 'apply'))

/**
 * Отправленные приглашения: организатору — все, участнику — свои.
 *
 * Сервер отдаёт участнику тикеты, где он приглашённый **или автор**
 * (`createdByUserId`), поэтому «ждём ответа» и «отозвать» работают у того,
 * кто пригласил, а не только у организатора.
 */
const invitations = computed(() => requests.value.filter((item) => item.direction === 'invite'))

const canApply = computed(
  () => !isOrganizer.value && me.value === null && myRequest.value === null,
)

/**
 * Назначение ролей.
 *
 * Справочник грузим при открытии диалога, а не при входе на вкладку:
 * большинству участников он не нужен, а лишний запрос на каждое открытие
 * состава — это лишний запрос на каждый поход.
 */
const roleOptions = ref<RoleOption[]>([])
const rolesTarget = ref<TripParticipant | null>(null)
const selectedRoleCodes = ref<string[]>([])
const isSavingRoles = ref(false)
/**
 * Снятие последнего завхоза требует второго подтверждения: сервер ответит
 * 409 и скажет, что общественная раскладка удалится. Показываем это здесь,
 * чтобы человек подтвердил осознанно (14.12.2026).
 */
const mealCleanupConfirm = ref(false)

async function openRoles(person: TripParticipant) {
  rolesTarget.value = person
  selectedRoleCodes.value = person.roles.map((role) => role.code)
  mealCleanupConfirm.value = false
  actionError.value = null

  if (roleOptions.value.length > 0) return

  try {
    roleOptions.value = await fetchRoles()
  } catch {
    actionError.value = 'Не удалось загрузить справочник ролей'
  }
}

function toggleRole(code: string) {
  selectedRoleCodes.value = selectedRoleCodes.value.includes(code)
    ? selectedRoleCodes.value.filter((value) => value !== code)
    : [...selectedRoleCodes.value, code]
  mealCleanupConfirm.value = false
}

async function saveRoles(confirmCleanup = false) {
  if (!rolesTarget.value || isSavingRoles.value) return

  isSavingRoles.value = true
  actionError.value = null

  try {
    await setParticipantRoles(
      props.trip.id,
      rolesTarget.value.userId,
      selectedRoleCodes.value,
      confirmCleanup,
    )
    rolesTarget.value = null
    mealCleanupConfirm.value = false
    // Роли меняют права: перечитываем состав и вкладки, а не собираем
    // новое состояние из ответа — прав у нас в ответе нет.
    emit('changed')
  } catch (cause) {
    // Снятие последнего завхоза: сервер просит подтверждение, и только
    // после него удаляет общественную раскладку.
    if (
      !confirmCleanup &&
      cause instanceof ApiError &&
      cause.status === 409 &&
      cause.message.includes('общественную раскладку')
    ) {
      mealCleanupConfirm.value = true
    } else {
      actionError.value =
        cause instanceof ApiError ? cause.message : 'Не удалось сохранить роли'
    }
  } finally {
    isSavingRoles.value = false
  }
}

async function load() {
  isLoading.value = true
  error.value = null

  try {
    const [people, tickets] = await Promise.all([
      listParticipants(props.trip.id),
      listRequests(props.trip.id),
    ])
    participants.value = people
    requests.value = tickets
  } catch {
    error.value = 'Не удалось загрузить состав'
  } finally {
    isLoading.value = false
  }

  // Список людей без аккаунта — только организатору и отдельным запросом:
  // без него вкладка работает как раньше, а его отсутствие не повод
  // не показывать состав.
  await loadVirtuals()
}

/**
 * Мои люди без аккаунта — для быстрого добавления в этот поход.
 *
 * Ошибку здесь не показываем: это необязательная часть вкладки, и
 * «не удалось загрузить список» на весь экран из-за неё было бы громче,
 * чем нужно. Сказать словами важнее там, где действие не получилось.
 */
async function loadVirtuals() {
  if (!canBringPeople.value) {
    myVirtuals.value = []

    return
  }

  try {
    myVirtuals.value = await listMyVirtual()
  } catch {
    myVirtuals.value = []
  }
}

/**
 * Живые тикеты и состав (28.11.2026).
 *
 * Заказчик: «Анна попросилась в чат, а у админа запрос появляется только
 * при обновлении страницы». Экран не держал поток вовсе: `listRequests`
 * читался один раз на монтировании. Теперь вкладка слушает общий канал
 * похода и перечитывает оба списка по `scope = trip`; событие шлют
 * создание заявки, принятие, отказ и правки состава.
 *
 * `load()` здесь не годится: он поднимает «Загружаем…» и сбрасывает
 * прокрутку. Для события — тихое перечитывание, ошибку которого не
 * показываем: живые данные — удобство, а не загрузка экрана.
 */
let stopLive: (() => void) | null = null

async function refreshLive(): Promise<void> {
  if (isLoading.value) return

  try {
    const [people, tickets] = await Promise.all([
      listParticipants(props.trip.id),
      listRequests(props.trip.id),
    ])
    participants.value = people
    requests.value = tickets
  } catch {
    // Следующее событие, фокус окна или F5 догонят.
  }
}

watch(
  () => props.trip.id,
  (tripId) => {
    void load()
    stopLive?.()
    stopLive = subscribeTripEvents(
      tripId,
      (event) => {
        if (event.scope !== 'trip') return
        void refreshLive()
      },
      'trip',
    )
  },
  { immediate: true },
)

onUnmounted(() => {
  stopLive?.()
  stopLive = null
})

/**
 * «Чат» с заявителем — обычный личный диалог (заказчик, 28.11.2026;
 * включено 02.12.2026).
 *
 * `POST /conversations/direct` с 01.12.2026 открывает личный диалог любому
 * человеку, поэтому заявитель, ещё не вошедший в состав, ничем не мешает:
 * диалог заводится и открывается на `/messages/:id`, где действуют общие
 * правила личных чатов. Состав и тикеты после этого не перезагружаем —
 * переход уводит со вкладки.
 */
async function openRequestChat(request: TripRequest): Promise<void> {
  if (pendingUserId.value !== null) return

  pendingUserId.value = request.userId
  actionError.value = null

  try {
    const conversation = await openDirectConversation(request.userId)

    await router.push({ name: 'messages', params: { id: conversation.id } })
  } catch (problem) {
    actionError.value =
      problem instanceof ApiError ? problem.message : 'Не удалось открыть переписку'
  } finally {
    pendingUserId.value = null
  }
}

/** Общая обёртка: один запрос, одна ошибка, одна перезагрузка после. */
async function act(userId: string | null, action: () => Promise<unknown>) {
  pendingUserId.value = userId
  actionError.value = null

  try {
    await action()
    await load()
    emit('changed')
  } catch (problem) {
    actionError.value =
      problem instanceof ApiError ? problem.message : 'Не получилось — попробуй ещё раз'
  } finally {
    pendingUserId.value = null
  }
}

const changeMyStatus = (status: ParticipantStatus) =>
  status === 'declined' && me.value?.status !== 'declined'
    ? openLeaveDialog()
    : act(auth.user?.id ?? null, () => setMyStatus(props.trip.id, status))

// ─────────────────── уведомление при выходе (20.11.2026) ───────────────────

/**
 * «Не иду» не срабатывает молча: сначала человек видит, что за ним
 * закреплено, и что будет с его деньгами.
 *
 * Заказчик решил два шага: снаряжение, затем деньги. Второй шаг — только
 * если человек что-то вложил (`coveredRub > 0`): при нуле он просто
 * подтверждает выход, и про залог ему не говорят.
 */
const leaveOpen = ref(false)
const leaveStep = ref<'gear' | 'money'>('gear')
const leaveInfo = ref<TripDeparture | null>(null)
const leaveError = ref<string | null>(null)
const leaveLoading = ref(false)

const leaveGearTypes = computed(() => leaveInfo.value?.gearTypes ?? [])

const leaveNeedsMoney = computed(
  () => (leaveInfo.value?.coveredRub ?? 0) > 0,
)

/**
 * Первый шаг. Перечень — **типы** его снаряги в походе, а не названия
 * вещей: «палатка, топор» понятнее списка из пяти позиций.
 */
const leaveGearText = computed(() =>
  leaveGearTypes.value.length === 0
    ? 'Ты уверен?'
    : `Ты уверен? Твоё снаряжение (${leaveGearTypes.value.join(', ')}) будет исключено из снаряжения похода. Если ты что-то даёшь группе в поход, то останься в качестве наблюдателя.`,
)

/**
 * Второй шаг — деньги. Текст зависит от залога и покрытия:
 * `0 < covered <= D` — организатор решает, удержать ли покрытое;
 * `covered > D` — плюс предупреждение, что остальное переведут.
 * Без залога — только «расходы компенсируют участники».
 */
const leaveMoneyText = computed(() => {
  const deposit = leaveInfo.value?.deposit ?? null
  if (deposit === null) {
    return 'Твои расходы будут компенсированы участниками похода, следи за сообщениями.'
  }

  const hold = `В походе установлен залог, удержать ли твою сумму ${deposit.holdRub} ₽, определяет организатор`
  if (deposit.refundRub <= 0) return `${hold}.`

  return `${hold}. Остальное, ${deposit.refundRub} ₽, будет переведено тебе от участников похода, следи за сообщениями.`
})

function openLeaveDialog(): void {
  leaveOpen.value = true
  leaveStep.value = 'gear'
  leaveInfo.value = null
  leaveError.value = null
  void loadLeaveInfo()
}

/**
 * Проверка идёт до вопроса о деньгах: без неё второй шаг не собрать.
 * Ошибку показываем в самом диалоге — «не удалось проверить» не повод
 * выходить молча, человек повторит нажатие.
 */
async function loadLeaveInfo(): Promise<void> {
  leaveLoading.value = true
  leaveError.value = null

  try {
    leaveInfo.value = await getTripDeparture(props.trip.id)
  } catch (problem) {
    leaveError.value =
      problem instanceof ApiError
        ? problem.message
        : 'Не удалось проверить снаряжение и деньги — попробуй ещё раз'
  } finally {
    leaveLoading.value = false
  }
}

/** «Да» на первом шаге: к деньгам, если они есть, иначе — выходим. */
async function leaveNext(): Promise<void> {
  if (leaveNeedsMoney.value) {
    leaveStep.value = 'money'

    return
  }

  await leaveConfirm()
}

async function leaveConfirm(): Promise<void> {
  leaveOpen.value = false
  await act(auth.user?.id ?? null, () =>
    setMyStatus(props.trip.id, 'declined'),
  )
}

function closeLeaveDialog(): void {
  leaveOpen.value = false
}

const accept = (userId: string, status: 'going' | 'maybe') =>
  act(userId, () => acceptRequest(props.trip.id, userId, status))

const closeTicket = (userId: string) => act(userId, () => deleteRequest(props.trip.id, userId))

/**
 * «Взять в поход» после старта (20.11.2026).
 *
 * Человек сам в «иду» уже не перейдёт, а догнать группу может: организатор
 * или соорганизатор переводят его в `going`, и сервер сразу ставит
 * «на маршруте» — отдельного вопроса про выход на маршрут нет.
 */
const takeAlong = (userId: string) =>
  act(userId, () => setParticipantStatus(props.trip.id, userId, 'going'))

const apply = () => act(auth.user?.id ?? null, () => createRequest(props.trip.id, { direction: 'apply' }))

const remove = (userId: string) => act(userId, () => removeParticipant(props.trip.id, userId))

/**
 * «Убрать» стала «Исключить» и спрашивает подтверждение (28.11.2026).
 *
 * Заказчик: кнопка выглядела как уборка строки из списка, а на деле
 * выкидывала человека из похода. Подтверждение — на месте, а не
 * `window.confirm`: нативный диалог блокирует вкладку и живую проверку.
 */
const removeConfirmId = ref<string | null>(null)

const removeConfirmPerson = computed(
  () => participants.value.find((person) => person.userId === removeConfirmId.value) ?? null,
)

function askRemove(userId: string): void {
  if (pendingUserId.value !== null) return

  removeConfirmId.value = userId
  actionError.value = null
}

async function confirmRemove(): Promise<void> {
  const userId = removeConfirmId.value
  if (!userId) return

  await remove(userId)
  removeConfirmId.value = null
}

// ─── Люди без аккаунта (31.10.2026) ───

/**
 * Список заведённых организатором людей — для быстрого добавления в поход.
 * Строка одна на человека: переименование видно во всех походах.
 */
const myVirtuals = ref<VirtualUser[]>([])

const virtualName = ref('')
const virtualGender = ref<Gender>('m')
const virtualError = ref<string | null>(null)
const isCreatingVirtual = ref(false)

/** Пол словами: «m» в интерфейсе читалось бы как системный код. */
const GENDER_OPTIONS: { value: Gender; label: string }[] = [
  { value: 'm', label: 'мужской' },
  { value: 'f', label: 'женский' },
]

function isInTrip(userId: string): boolean {
  return participants.value.some((person) => person.userId === userId)
}

/**
 * Завести человека без аккаунта и сразу добавить в этот поход.
 *
 * Имя проверяем до запроса только на длину: остальные правила (буквы, цифры,
 * дефис) всё равно решает сервер, и повторять регулярку здесь значило бы
 * держать её в двух местах.
 */
async function createVirtual(): Promise<void> {
  const name = virtualName.value.trim()

  if (name.length < 2 || isCreatingVirtual.value) return

  isCreatingVirtual.value = true
  virtualError.value = null

  try {
    await createVirtualParticipant(props.trip.id, {
      displayName: name,
      gender: virtualGender.value,
    })
    virtualName.value = ''
    await load()
    emit('changed')
  } catch (problem) {
    virtualError.value =
      problem instanceof ApiError ? problem.message : 'Не удалось добавить человека'
  } finally {
    isCreatingVirtual.value = false
  }
}

/** Добавить своего человека в этот поход: он уже заведён в прошлом. */
const addVirtual = (person: VirtualUser) =>
  act(person.id, () => addVirtualParticipant(props.trip.id, person.id))

/**
 * Исключение человека без аккаунта из похода (27.11.2026).
 *
 * Заказчик: модалка правки в «Участниках» не нужна, нужна текстовая кнопка
 * для удаления виртуального друга **из похода**, а не из «Контактов»; вечером
 * того же дня он назвал её «Исключить» и не нашёл в списке «Мои люди».
 * Поэтому кнопка есть в двух местах — у строки состава и прямо в списке, —
 * и называется одинаково: «Исключить». Запись `users` остаётся: человек
 * возвращается в состав одним нажатием («В поход»), поэтому подтверждения
 * не спрашиваем. Слово «Удалить» живёт в «Контактах»: там оно и значит
 * «удалить запись» (`/people`).
 */
const removeVirtualFromTrip = (userId: string) => remove(userId)

/**
 * Можно ли исключить своего виртуального прямо из списка «Мои люди»
 * (27.11.2026, вечер).
 *
 * Заказчик: «кнопку „Исключить“ в „Люди без аккаунта“ не вижу, только
 * „Виктор уже в походе“» — действие нужно рядом со списком, а не только
 * в строке состава. Право то же, что у «Исключить» в составе
 * (`canRemovePerson`): организатор и соорганизатор. Любой участник может
 * завести своего человека при открытом участии, но исключать участников —
 * не его право, поэтому у обычного участника кнопки нет.
 */
function canRemoveVirtual(person: VirtualUser): boolean {
  const participant = participants.value.find((row) => row.userId === person.id)

  return participant !== undefined && canRemovePerson(participant)
}

// ─── Приглашение: поиск человека по имени ───

const SEARCH_DELAY_MS = 300

const query = ref('')
const found = ref<UserSearchResult[]>([])
const isSearching = ref(false)

let searchTimer: ReturnType<typeof setTimeout> | undefined

/**
 * Уже приглашённых в подсказках не показываем: пригласить дважды нельзя
 * (бэкенд ответит 409), и предлагать заведомо неудачное действие незачем.
 */
const candidates = computed(() =>
  found.value.filter(
    (person) =>
      !participants.value.some((participant) => participant.userId === person.id) &&
      !requests.value.some((request) => request.userId === person.id),
  ),
)

async function search() {
  const text = query.value.trim()

  if (text.length < 2) {
    found.value = []
    return
  }

  isSearching.value = true
  try {
    found.value = await searchUsers(text)
  } catch {
    found.value = []
  } finally {
    isSearching.value = false
  }
}

watch(query, () => {
  if (searchTimer) clearTimeout(searchTimer)
  searchTimer = setTimeout(search, SEARCH_DELAY_MS)
})

onUnmounted(() => {
  if (searchTimer) clearTimeout(searchTimer)
})

function invite(person: UserSearchResult) {
  void act(person.id, async () => {
    await createRequest(props.trip.id, { direction: 'invite', userId: person.id })
    query.value = ''
    found.value = []
  })
}

// ─── Приглашение группы из «Контактов» (05.12.2026) ───

/**
 * Заказчик: «В походе есть поле „Пригласить пользователя“, нужно добавить
 * отправление в группу из Контактов». Точка входа — эта панель, а не экран
 * «Контактов»: приглашение живёт там же, где одиночное, и подчиняется тем же
 * правам (`canBringPeople`; окончательно решает сервер в `assertCanInvite`).
 *
 * **Новой ручки нет.** Каждый участник идёт тем же
 * `POST /trips/:id/requests` с `direction: 'invite'`, что и одиночное
 * приглашение: только этот путь пишет системное сообщение, уведомление
 * и SSE. Второй серверный путь неизбежно разошёлся бы с первым, а состав
 * и тикеты фронт уже знает — ему остаётся решить, кого пропустить.
 *
 * **Пропуск одного не отменяет пачку.** Ошибку человека (409 «уже в походе»,
 * 400 «без аккаунта», 403) ловим и записываем в итог, остальные идут.
 */
const contactGroups = ref<ContactGroup[]>([])
const groupsLoaded = ref(false)
const groupsLoading = ref(false)
const groupsError = ref<string | null>(null)
const selectedGroupId = ref('')
const inviteGroupBusy = ref(false)
const groupSummary = ref<string | null>(null)

/**
 * Блок группы открыт. Состояние держим в ref, а не в самом `<details>`:
 * после пачки `load()` на миг убирает вкладку («Загружаем состав…»),
 * `<details>` пересоздаётся закрытым — и итог, ради которого человек
 * нажимал кнопку, оказывается спрятан. С привязкой `:open` блок остаётся
 * раскрытым.
 */
const groupBlockOpen = ref(false)

/**
 * Группа, по которой пачка уже уходила. Нужна для повторной отправки:
 * после неё все участники уже приглашены, и без этой отметки кнопка
 * погасла бы навсегда. Повтор — нормальный итог «все пропущены»,
 * а не ошибка (решение заказчика).
 */
const attemptedGroupId = ref<string | null>(null)

const selectedGroup = computed(
  () => contactGroups.value.find((group) => group.id === selectedGroupId.value) ?? null,
)

/**
 * Почему человека не приглашаем. `null` — приглашаем.
 *
 * Себя и уже приглашённых сервер отклонил бы (400/409), но пачка не должна
 * на этом спотыкаться: пропуск — часть нормального итога. Тикет важнее
 * состава: приглашение создаёт и строку состава, и тикет, а статус
 * `invited` — признак того же приглашения.
 */
function groupSkipReason(userId: string): string | null {
  if (userId === auth.user?.id) return 'это ты'

  const request = requests.value.find((item) => item.userId === userId)
  if (request) {
    if (request.direction === 'invite') return 'уже приглашён'

    return 'уже подал заявку'
  }

  const participant = participants.value.find((person) => person.userId === userId)
  if (participant) {
    return participant.status === 'invited' ? 'уже приглашён' : 'уже в походе'
  }

  return null
}

const groupPlan = computed(() =>
  (selectedGroup.value?.members ?? []).map((member) => ({
    ...member,
    skip: groupSkipReason(member.userId),
  })),
)

const groupInvitable = computed(() => groupPlan.value.filter((member) => member.skip === null))

const groupSkipped = computed(() =>
  groupPlan.value.filter((member) => member.skip !== null),
)

/** «1 человек», «2 человека», «5 человек» — иначе «5 человек» читалось бы кодом. */
function peopleLabel(count: number): string {
  const tail = count % 100
  if (tail >= 11 && tail <= 14) return 'человек'

  const last = count % 10
  if (last === 1) return 'человек'
  if (last >= 2 && last <= 4) return 'человека'

  return 'человек'
}

/**
 * Превью до отправки: «В группе „Семья“ 5 человек: пригласим 4,
 * пропустим 1 — уже в походе». Причины пропуска перечисляем, а не считаем
 * вслепую: человек должен понимать, почему кого-то не позовут.
 */
const groupPreview = computed(() => {
  const group = selectedGroup.value
  if (group === null) return ''

  const total = group.members.length
  if (total === 0) return `В группе «${group.name}» пока нет участников.`

  const invite = groupInvitable.value.length
  const skipped = groupSkipped.value
  const reasons = [...new Set(skipped.map((member) => member.skip as string))]

  if (invite === 0) {
    return `В группе «${group.name}» ${total} ${peopleLabel(total)}: приглашать некого — ${reasons.join(', ')}.`
  }

  const head = `В группе «${group.name}» ${total} ${peopleLabel(total)}: пригласим ${invite}`
  if (skipped.length === 0) return `${head}.`

  return `${head}, пропустим ${skipped.length} — ${reasons.join(', ')}.`
})

/**
 * Кнопка доступна, если в группе есть кого пригласить. Исключение —
 * повторная отправка той же группы после пачки: тогда все уже приглашены,
 * но нажатие показывает честный итог «все пропущены».
 */
const canSendGroup = computed(
  () =>
    selectedGroup.value !== null &&
    selectedGroup.value.members.length > 0 &&
    (groupInvitable.value.length > 0 || attemptedGroupId.value === selectedGroup.value.id),
)

/**
 * Группы читаем при раскрытии блока, как историю сообщества и «Следы»:
 * большинству панель приглашения нужна ради поиска по имени, а лишний
 * запрос на каждое открытие вкладки — лишний запрос.
 */
async function loadContactGroups(): Promise<void> {
  if (groupsLoaded.value || groupsLoading.value) return

  groupsLoading.value = true
  groupsError.value = null

  try {
    contactGroups.value = await listContactGroups()
    groupsLoaded.value = true
  } catch {
    groupsError.value = 'Не удалось загрузить группы из «Контактов»'
  } finally {
    groupsLoading.value = false
  }
}

function onGroupsToggle(event: Event): void {
  const target = event.target as HTMLDetailsElement
  groupBlockOpen.value = target.open
  if (target.open) void loadContactGroups()
}

watch(selectedGroupId, () => {
  groupSummary.value = null
  attemptedGroupId.value = null
})

/**
 * Разослать приглашения группе.
 *
 * После пачки перечитываем состав и тикеты — как после одиночного
 * приглашения: приглашение сразу добавляет человека в состав, и собирать
 * новое состояние из ответов руками значило бы показать неправду.
 *
 * Итог:
 * - кто-то приглашён — «Приглашено N. Пропущены: …»;
 * - все пропущены — тот же итог без «Приглашено», это норма, не ошибка;
 * - упали все — сообщение об ошибке, пустого итога не показываем.
 */
async function inviteGroup(): Promise<void> {
  const group = selectedGroup.value
  if (group === null || inviteGroupBusy.value || !canSendGroup.value) return

  const skipped = groupSkipped.value.map((member) => ({
    name: member.displayName,
    reason: member.skip as string,
  }))
  const failed: { name: string; reason: string }[] = []
  let invited = 0

  inviteGroupBusy.value = true
  groupSummary.value = null
  actionError.value = null

  for (const member of groupInvitable.value) {
    try {
      await createRequest(props.trip.id, {
        direction: 'invite',
        userId: member.userId,
      })
      invited += 1
    } catch (problem) {
      failed.push({
        name: member.displayName,
        reason:
          problem instanceof ApiError ? problem.message : 'не удалось пригласить',
      })
    }
  }

  await load()
  attemptedGroupId.value = group.id

  // Родителя здесь не дёргаем (`emit('changed')`): его `load()` поднимает
  // «Загружаем поход…» и монтирует вкладку заново — вместе с итогом пачки,
  // который человек только что ждёт. Состав и тикеты уже перечитаны
  // выше; права и шапка похода от приглашения чужих людей не меняются.

  const failedText = failed.map((item) => `${item.name} — ${item.reason}`).join('; ')

  if (invited === 0 && failed.length > 0) {
    actionError.value = `Не удалось пригласить никого: ${failedText}`
  } else {
    const parts: string[] = []
    if (invited > 0) parts.push(`Приглашено ${invited}.`)
    if (skipped.length > 0) {
      parts.push(
        `Пропущены: ${skipped.map((item) => `${item.name} — ${item.reason}`).join('; ')}.`,
      )
    }
    if (failed.length > 0) parts.push(`Не удалось: ${failedText}.`)
    groupSummary.value = parts.length > 0 ? parts.join(' ') : null
  }

  inviteGroupBusy.value = false
}
</script>

<template>
  <section class="flex flex-col gap-4">
    <p v-if="isLoading" class="text-muted" data-test="participants-loading">Загружаем состав…</p>

    <p v-else-if="error" class="text-muted" data-test="participants-error">{{ error }}</p>

    <template v-else>
      <p v-if="actionError" class="text-sm text-red-600" data-test="participants-action-error">
        {{ actionError }}
      </p>

      <p v-if="presenceQueued" class="text-xs text-muted" data-test="presence-queued">
        Нет связи: отметка уйдёт, когда появится сеть.
      </p>

      <!--
        Завершённый поход: состав заморожен (20.11.2026). Кнопки статуса
        не рисуем — сервер ответит 409, а поход это уже история. Отменённый
        заморожен так же (26.11.2026, §4.6), только подпись другая: похода
        не будет, и «состав больше не меняется» звучит странно.
      -->
      <p
        v-if="isFrozen"
        class="text-sm text-muted"
        :data-test="isCancelled ? 'participants-cancelled' : 'participants-completed'"
      >
        <template v-if="isCancelled">
          Поход отменён — состав больше не меняется. Открыты «Бухгалтерия»,
          «Дневник» и альманах.
        </template>
        <template v-else>
          Поход завершён — состав больше не меняется. Отметки присутствия
          по-прежнему доступны.
        </template>
      </p>

      <!-- Мой статус. Приглашённому сначала нужно ответить на приглашение -->
      <div
        v-else-if="me && me.status !== 'invited'"
        class="flex flex-col gap-2"
        :class="
          readinessUndecided
            ? 'rounded-2xl border-2 border-primary bg-primary/5 p-4 shadow-sm'
            : ''
        "
        data-test="my-status"
      >
        <span
          class="text-sm"
          :class="readinessUndecided ? 'font-semibold text-primary' : 'text-muted'"
        >
          Иду ли я
        </span>
        <div class="flex flex-wrap gap-2">
          <button
            v-for="value in myStatuses"
            :key="value"
            type="button"
            class="cursor-pointer rounded-xl border px-3 py-2 text-sm transition-colors disabled:opacity-60"
            :class="
              readinessUndecided
                ? me.status === value
                  ? 'border-primary bg-primary font-semibold text-white'
                  : 'border-primary bg-field font-semibold text-primary hover:bg-primary hover:text-white'
                : me.status === value
                  ? 'border-primary font-medium text-primary'
                  : 'border-border bg-field text-text hover:border-primary'
            "
            :disabled="pendingUserId !== null || (value === 'going' && !canSetGoing)"
            :data-test="`my-status-${value}`"
            @click="changeMyStatus(value)"
          >
            {{ value === 'declined' ? 'Не иду' : value === 'going' ? 'Иду' : PARTICIPANT_STATUS_LABELS[value] }}
          </button>
        </div>
        <p
          v-if="hasStarted && !canManagePeople && me.status !== 'going'"
          class="text-xs text-muted"
          data-test="my-status-after-start"
        >
          Поход уже начался: в «иду» переводит организатор или соорганизатор.
        </p>
      </div>

      <!-- Заявка постороннего -->
      <div v-else-if="canApply" class="flex flex-col gap-2">
        <button
          v-if="!trip.isRecruitmentClosed && !hasStarted"
          type="button"
          class="cursor-pointer self-start rounded-xl border border-primary bg-primary px-4 py-2 text-sm text-white transition-opacity hover:opacity-90 disabled:opacity-60"
          :disabled="pendingUserId !== null"
          data-test="apply"
          @click="apply"
        >
          Хочу с вами
        </button>
        <p v-else class="text-sm text-muted" data-test="recruitment-closed">
          {{
            hasStarted
              ? 'Набор закрыт: поход уже начался.'
              : 'Набор закрыт — заявки не принимаются.'
          }}
        </p>
      </div>

      <!-- Моя заявка ждёт решения -->
      <div
        v-else-if="myRequest"
        class="flex flex-wrap items-center gap-3 text-sm text-muted"
        data-test="my-request"
      >
        <span>Заявка отправлена, ждём ответа организатора.</span>
        <button
          type="button"
          class="cursor-pointer border-0 bg-transparent p-0 text-sm text-muted underline transition-colors hover:text-text disabled:opacity-60"
          :disabled="pendingUserId !== null"
          data-test="withdraw-apply"
          @click="closeTicket(myRequest.userId)"
        >
          Отозвать
        </button>
      </div>

      <!-- Заявки: решают организатор и соорганизатор. После окончания похода
           заявка остаётся, но подтвердить её нельзя (20.11.2026) -->
      <div v-if="canManagePeople && applications.length > 0" class="flex flex-col gap-2">
        <h3 class="text-sm text-muted">Заявки</h3>

        <ul class="flex flex-col gap-2" data-test="applications">
          <li
            v-for="request in applications"
            :key="request.userId"
            class="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-surface p-3"
          >
            <span class="flex items-center gap-2 text-sm text-text">
              <UserAvatar :src="request.avatarUrl" :alt="request.displayName" :size="32" />
              {{ request.displayName }}
            </span>

            <span class="flex flex-wrap items-center gap-2">
              <span
                v-if="hasEnded"
                class="text-xs text-muted"
                data-test="application-after-end"
              >
                Поход закончился — подтвердить нельзя
              </span>
              <button
                v-else
                type="button"
                class="cursor-pointer rounded-xl border border-primary bg-primary px-3 py-1.5 text-sm text-white transition-opacity hover:opacity-90 disabled:opacity-60"
                :disabled="pendingUserId !== null"
                :data-test="`accept-${request.userId}`"
                @click="accept(request.userId, 'going')"
              >
                Принять
              </button>
              <!--
                «Чат» с кандидатом — обычный личный диалог (заказчик,
                28.11.2026; включено 02.12.2026): заявитель ещё не в
                составе, но сервер открывает диалог любому человеку.
              -->
              <button
                v-if="!hasEnded"
                type="button"
                class="cursor-pointer rounded-xl border border-border bg-field px-3 py-1.5 text-sm text-text transition-colors hover:border-primary disabled:opacity-60"
                :disabled="pendingUserId !== null"
                title="Открыть личный чат с кандидатом"
                :data-test="`chat-${request.userId}`"
                @click="openRequestChat(request)"
              >
                Чат
              </button>
              <button
                type="button"
                class="cursor-pointer rounded-xl border border-border bg-field px-3 py-1.5 text-sm text-text transition-colors hover:border-primary disabled:opacity-60"
                :disabled="pendingUserId !== null"
                :data-test="`reject-${request.userId}`"
                @click="closeTicket(request.userId)"
              >
                Отклонить
              </button>
            </span>
          </li>
        </ul>
      </div>

      <!-- Приглашения, которые ещё висят: организатору — все, участнику — свои -->
      <div v-if="canBringPeople && invitations.length > 0" class="flex flex-col gap-2">
        <h3 class="text-sm text-muted">Ждём ответа на приглашения</h3>

        <ul class="flex flex-col gap-2" data-test="invitations">
          <li
            v-for="request in invitations"
            :key="request.userId"
            class="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-surface p-3"
          >
            <span class="flex items-center gap-2 text-sm text-muted">
              <UserAvatar :src="request.avatarUrl" :alt="request.displayName" :size="32" />
              {{ request.displayName }}
            </span>

            <button
              type="button"
              class="cursor-pointer rounded-xl border border-border bg-field px-3 py-1.5 text-sm text-text transition-colors hover:border-primary disabled:opacity-60"
              :disabled="pendingUserId !== null"
              :data-test="`revoke-${request.userId}`"
              @click="closeTicket(request.userId)"
            >
              Отозвать приглашение
            </button>
          </li>
        </ul>
      </div>

      <!-- Приглашение: поиск человека -->
      <div
        v-if="canBringPeople"
        class="flex flex-col gap-2 rounded-xl border border-border bg-surface p-4"
        data-test="invite-panel"
      >
        <h3 class="text-sm text-muted">Пригласить</h3>

        <input
          v-model="query"
          type="search"
          placeholder="Начни вводить имя — от двух букв"
          class="w-full rounded-xl border border-border bg-field px-3 py-2 text-base text-text transition-colors focus:border-primary focus:outline-none"
          data-test="invite-search"
        />

        <p v-if="isSearching" class="text-sm text-muted">Ищем…</p>

        <ul v-else-if="candidates.length > 0" class="flex flex-col" data-test="invite-candidates">
          <li v-for="person in candidates" :key="person.id">
            <!--
              Аватарка в строке кандидата (08.12.2026). Заказчик по «Идолу»:
              в «Пригласить» люди рисовались одной строкой имени, и «лица»
              не было — хотя `avatarUrl` в ответе поиска есть и в соседних
              списках он выводится. Размер тот же, что у заявок: 32.
            -->
            <button
              type="button"
              class="flex w-full cursor-pointer items-center gap-2 rounded-xl px-3 py-2 text-left text-sm text-text transition-colors hover:bg-bg disabled:opacity-60"
              :disabled="pendingUserId !== null"
              data-test="invite-candidate"
              @click="invite(person)"
            >
              <UserAvatar :src="person.avatarUrl" :alt="person.displayName" :size="32" />
              {{ person.displayName }}
            </button>
          </li>
        </ul>

        <p
          v-else-if="query.trim().length >= 2 && !isSearching"
          class="text-sm text-muted"
          data-test="invite-nothing"
        >
          Никого не нашлось.
        </p>

        <!--
          Приглашение группы из «Контактов» (05.12.2026). Свёрнуто, чтобы
          не спорить с поиском по имени; группы читаются при первом
          раскрытии. Выбранная группа рассылает приглашения всем, кого
          можно позвать, — пропуски попадают в итог, а не отменяют пачку.
        -->
        <details
          class="rounded-xl border border-border bg-field/40 px-3 py-2"
          :open="groupBlockOpen"
          data-test="invite-group"
          @toggle="onGroupsToggle"
        >
          <summary
            class="cursor-pointer select-none text-sm font-medium text-text"
            data-test="invite-group-summary-title"
          >
            Пригласить группу из «Контактов»
          </summary>

          <div class="flex flex-col gap-2 pt-2">
            <p v-if="groupsLoading" class="text-sm text-muted" data-test="invite-group-loading">
              Загружаем группы…
            </p>

            <p v-else-if="groupsError" class="text-sm text-red-600" data-test="invite-group-error">
              {{ groupsError }}
            </p>

            <p
              v-else-if="groupsLoaded && contactGroups.length === 0"
              class="text-sm text-muted"
              data-test="invite-group-empty"
            >
              В «Контактах» пока нет групп. Создать их можно в разделе «Контакты».
            </p>

            <template v-else-if="contactGroups.length > 0">
              <label class="flex flex-col gap-1 text-xs text-muted">
                Группа
                <select
                  v-model="selectedGroupId"
                  class="w-full cursor-pointer rounded-xl border border-border bg-field px-3 py-2 text-base text-text transition-colors focus:border-primary focus:outline-none"
                  data-test="invite-group-select"
                >
                  <option value="">Выбери группу</option>
                  <option v-for="group in contactGroups" :key="group.id" :value="group.id">
                    {{ group.name }} ({{ group.members.length }})
                  </option>
                </select>
              </label>

              <p
                v-if="groupPreview"
                class="text-sm text-muted"
                data-test="invite-group-preview"
              >
                {{ groupPreview }}
              </p>

              <button
                type="button"
                class="cursor-pointer self-start rounded-xl border border-primary bg-primary px-4 py-2 text-sm text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60"
                :disabled="!canSendGroup || inviteGroupBusy"
                data-test="invite-group-submit"
                @click="inviteGroup"
              >
                {{ inviteGroupBusy ? 'Приглашаем…' : 'Пригласить группу' }}
              </button>
            </template>

            <p
              v-if="groupSummary"
              class="text-sm text-text"
              role="status"
              data-test="invite-group-summary"
            >
              {{ groupSummary }}
            </p>
          </div>
        </details>
      </div>

      <!--
        Люди без аккаунта (31.10.2026): организатор заводит человека, которого
        нет на сайте, и тот идёт в походе как обычный участник. Здесь же его
        личный список — «в поход одним нажатием». Правка и удаление самой
        записи — в «Контактах» (27.11.2026): модалки правки в этой вкладке
        больше нет, а «Удалить» у строки состава убирает человека из похода.
      -->
      <div
        v-if="canBringPeople"
        class="flex flex-col gap-3 rounded-xl border border-border bg-surface p-4"
        data-test="virtual-panel"
      >
        <div class="flex flex-col gap-1">
          <h3 class="text-sm text-muted">Люди без аккаунта</h3>
          <p class="text-xs text-muted" data-test="virtual-panel-hint">
            Управление участниками, не пользующимися ph. Они участвуют
            в раскладке, расчёте расходов, снаряжения, палаточных мест,
            трансфере, но это за них делаешь ты.
          </p>
        </div>

        <form
          class="flex flex-col gap-2 md:flex-row md:items-end"
          data-test="virtual-form"
          @submit.prevent="createVirtual"
        >
          <label class="flex flex-1 flex-col gap-1 text-xs text-muted">
            Имя
            <input
              v-model="virtualName"
              type="text"
              maxlength="50"
              placeholder="Дядя Витя"
              class="w-full rounded-xl border border-border bg-field px-3 py-2 text-base text-text transition-colors focus:border-primary focus:outline-none"
              data-test="virtual-name"
            />
          </label>

          <label class="flex flex-col gap-1 text-xs text-muted md:w-40">
            Пол
            <select
              v-model="virtualGender"
              class="w-full cursor-pointer rounded-xl border border-border bg-field px-3 py-2 text-base text-text transition-colors focus:border-primary focus:outline-none"
              data-test="virtual-gender"
            >
              <option v-for="option in GENDER_OPTIONS" :key="option.value" :value="option.value">
                {{ option.label }}
              </option>
            </select>
          </label>

          <button
            type="submit"
            class="cursor-pointer rounded-xl border border-primary bg-primary px-4 py-2 text-sm text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60"
            :disabled="isCreatingVirtual || virtualName.trim().length < 2"
            data-test="virtual-create"
          >
            {{ isCreatingVirtual ? 'Добавляем…' : 'Добавить в поход' }}
          </button>
        </form>

        <p v-if="virtualError" class="text-sm text-red-600" data-test="virtual-error">
          {{ virtualError }}
        </p>

        <div v-if="myVirtuals.length > 0" class="flex flex-col gap-2" data-test="virtual-list">
          <span class="text-xs text-muted" data-test="virtual-list-hint">
            Твои виртуальные друзья, управлять ими можно в разделе
            <RouterLink
              :to="{ name: 'people' }"
              class="text-primary underline-offset-2 transition-colors hover:underline"
              data-test="virtual-contacts"
            >Контакты</RouterLink>, а можно создать прямо здесь.
          </span>

          <ul class="flex flex-col gap-1">
            <li
              v-for="person in myVirtuals"
              :key="person.id"
              class="flex flex-wrap items-center gap-2 text-sm"
              data-test="virtual-person"
            >
              <span class="text-text">{{ person.displayName }}</span>

              <button
                v-if="!isInTrip(person.id)"
                type="button"
                class="cursor-pointer rounded-xl border border-border bg-field px-2 py-1 text-xs text-text transition-colors hover:border-primary disabled:opacity-60"
                :disabled="pendingUserId !== null"
                data-test="virtual-add"
                @click="addVirtual(person)"
              >
                В поход
              </button>
              <template v-else>
                <span class="text-xs text-muted" data-test="virtual-in-trip">
                  уже в походе
                </span>

                <!--
                  Исключить можно и отсюда, не листая до строки состава
                  (27.11.2026, вечер). Подпись та же, что у участника:
                  действие то же самое — человек уходит из похода, запись
                  в «Контактах» остаётся.
                -->
                <button
                  v-if="canRemoveVirtual(person)"
                  type="button"
                  class="cursor-pointer border-0 bg-transparent p-0 text-xs text-muted underline underline-offset-2 transition-colors hover:text-red-600 disabled:opacity-60"
                  :disabled="pendingUserId !== null"
                  :data-test="`virtual-remove-${person.id}`"
                  @click="removeVirtualFromTrip(person.id)"
                >
                  Исключить
                </button>
              </template>
            </li>
          </ul>
        </div>
      </div>

      <!--
        Отправленное приглашение себе: приглашённый видит свои кнопки.
        Пока он не ответил, это самое важное на экране (09.12.2026):
        заметный контейнер и крупные кнопки. После ответа блок исчезает —
        человек уже сказал, и подсвечивать нечего.
      -->
      <div
        v-if="me && me.status === 'invited'"
        class="flex flex-col gap-3 rounded-2xl border-2 border-primary bg-primary/5 p-4 shadow-sm"
        data-test="my-invitation"
      >
        <span class="text-base font-semibold text-text">Тебя пригласили в поход.</span>
        <div class="flex flex-wrap items-center gap-2">
          <button
            type="button"
            class="cursor-pointer rounded-xl border-2 border-primary bg-primary px-5 py-3 text-base font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-60"
            :disabled="pendingUserId !== null"
            data-test="accept-invite"
            @click="accept(auth.user?.id ?? '', 'going')"
          >
            Иду
          </button>
          <button
            type="button"
            class="cursor-pointer rounded-xl border-2 border-primary bg-surface px-5 py-3 text-base font-semibold text-primary transition-colors hover:bg-primary hover:text-white disabled:opacity-60"
            :disabled="pendingUserId !== null"
            data-test="decline-invite"
            @click="closeTicket(auth.user?.id ?? '')"
          >
            Не получается
          </button>
        </div>
      </div>

      <!-- Состав -->
      <div class="flex flex-col gap-2">
        <h3 class="text-sm text-muted">Состав: {{ participants.length }}</h3>

        <ul class="flex flex-col gap-2" data-test="participants-list">
          <li
            v-for="person in participants"
            :key="person.userId"
            class="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-surface p-3"
            data-test="participant"
          >
            <span class="flex min-w-0 items-center gap-2">
              <UserAvatar :src="person.avatarUrl" :alt="person.displayName" :size="32" />

              <span class="flex min-w-0 flex-col">
                <span class="flex flex-wrap items-center gap-1 text-sm text-text">
                  <span data-test="participant-name">{{ person.displayName }}</span>

                  <!--
                    Бейдж соорганизатора (20.11.2026). Отдельный, а не ролью:
                    «Соорганизатор» в общем списке ролей терялся среди
                    «Завхоз» и «Медик», а это второй организатор похода —
                    он правит всё, что и автор, кроме пяти отличий
                    ([lifecycle.md](../../../docs/ph/lifecycle.md) §4.5).
                  -->
                  <span
                    v-if="isCoOrganizerOf(person)"
                    class="rounded-full border border-primary px-2 py-0.5 text-xs text-primary"
                    data-test="participant-coorganizer"
                  >
                    соорганизатор
                  </span>

                  <!-- Роли — рядом с именем: «кто здесь завхоз» ищут по списку,
                       а не в подписи мелким шрифтом -->
                  <span
                    v-for="role in extraRoles(person)"
                    :key="role.code"
                    class="rounded-full border border-border px-2 py-0.5 text-xs text-muted"
                    data-test="participant-role"
                  >
                    {{ role.name }}
                  </span>

                  <!-- Человек без аккаунта: войти не может, каталога нет -->
                  <span
                    v-if="person.isVirtual"
                    class="rounded-full border border-dashed border-border px-2 py-0.5 text-xs text-muted"
                    data-test="participant-virtual"
                  >
                    без аккаунта
                  </span>
                </span>

                <span class="text-xs text-muted">
                  {{ PARTICIPANT_STATUS_LABELS[person.status] }}
                  <template v-if="person.isOrganizer"> · организатор похода</template>
                </span>

                <!--
                  Присутствие (17.11.2026): перекличка «на маршруте /
                  вернулся». До старта похода «не отметился» не показываем —
                  это шум; после — это и есть главный вопрос группы.
                -->
                <span
                  v-if="showPresence(person)"
                  class="flex flex-wrap items-center gap-1 text-xs"
                  data-test="participant-presence"
                >
                  <span
                    class="rounded-full border px-2 py-0.5"
                    :class="presenceClass(person)"
                    :data-test="`presence-status-${presenceOf(person)}`"
                  >
                    {{ PRESENCE_STATUS_LABELS[presenceOf(person)] }}
                  </span>
                  <span
                    v-if="presenceUpdaterName(person)"
                    class="text-muted"
                    data-test="presence-updated-by"
                  >
                    отметил {{ presenceUpdaterName(person) }}
                  </span>
                </span>
              </span>
            </span>

            <div class="flex flex-wrap items-center gap-2">
              <!--
                Отметки ставит любой идущий — себе и любому, кроме вышедшего.
                «На маршруте» ставится всем, «Вернулся» — только себе или
                человеку без аккаунта и только со связью. «Сбросить» —
                не «убрать из похода», а исправить ошибочную отметку
                (11.12.2026): владелец просил назвать это честно. До старта
                похода кнопок нет (08.12.2026, заказчик); после завершения —
                тем более: перекличка закрыта вместе с походом.
              -->
              <template
                v-if="
                  canMarkPresence &&
                  hasStarted &&
                  !isCompleted &&
                  person.status !== 'declined'
                "
              >
                <button
                  v-if="nextPresenceAction(person) !== null"
                  type="button"
                  class="cursor-pointer rounded-xl border border-border bg-field px-3 py-1.5 text-sm text-text transition-colors hover:border-primary disabled:opacity-60"
                  :disabled="presenceBusyUserId !== null"
                  :data-test="`presence-mark-${person.userId}`"
                  @click="markPresence(person, nextPresenceAction(person)!)"
                >
                  {{ nextPresenceLabel(person) }}
                </button>

                <button
                  v-if="presenceOf(person) !== 'none'"
                  type="button"
                  class="cursor-pointer rounded-xl border border-border px-2 py-1.5 text-xs text-muted transition-colors hover:border-primary hover:text-text disabled:opacity-60"
                  title="Исправить ошибочную отметку"
                  :disabled="presenceBusyUserId !== null"
                  :data-test="`presence-reset-${person.userId}`"
                  @click="markPresence(person, 'none')"
                >
                  Сбросить
                </button>
              </template>

              <!--
                После старта человек сам в «иду» не перейдёт, а догнать
                группу может: организатор и соорганизатор переводят его
                в состав, и он сразу «на маршруте» (20.11.2026).
              -->
              <button
                v-if="
                  canManagePeople &&
                  hasStarted &&
                  !isFrozen &&
                  !person.isOrganizer &&
                  person.status !== 'going' &&
                  person.status !== 'invited'
                "
                type="button"
                class="cursor-pointer rounded-xl border border-primary bg-primary px-3 py-1.5 text-sm text-white transition-opacity hover:opacity-90 disabled:opacity-60"
                :disabled="pendingUserId !== null"
                :data-test="`take-along-${person.userId}`"
                @click="takeAlong(person.userId)"
              >
                Взять в поход
              </button>

              <button
                v-if="canManageRoles && !person.isVirtual && person.status !== 'invited'"
                type="button"
                class="cursor-pointer rounded-xl border border-border bg-field px-3 py-1.5 text-sm text-text transition-colors hover:border-primary disabled:opacity-60"
                :disabled="pendingUserId !== null"
                :data-test="`roles-${person.userId}`"
                @click="openRoles(person)"
              >
                Роли
              </button>

              <!--
                Человека без аккаунта убираем из похода текстовой кнопкой
                «Исключить» (27.11.2026). Заказчик: в «Участниках» модалка
                правки не нужна, нужна именно такая кнопка; запись остаётся
                в «Контактах» и возвращается в состав кнопкой «В поход».
                Живого участника по-прежнему «Исключить» с подтверждением.
              -->
              <button
                v-if="canRemovePerson(person) && person.isVirtual"
                type="button"
                class="cursor-pointer border-0 bg-transparent p-0 text-sm text-muted underline underline-offset-2 transition-colors hover:text-red-600 disabled:opacity-60"
                :disabled="pendingUserId !== null"
                :data-test="`remove-${person.userId}`"
                @click="removeVirtualFromTrip(person.userId)"
              >
                Исключить
              </button>

              <button
                v-else-if="canRemovePerson(person)"
                type="button"
                class="cursor-pointer rounded-xl border border-border bg-field px-3 py-1.5 text-sm text-text transition-colors hover:border-primary disabled:opacity-60"
                :disabled="pendingUserId !== null"
                :data-test="`remove-${person.userId}`"
                @click="askRemove(person.userId)"
              >
                Исключить
              </button>
            </div>
          </li>
        </ul>
      </div>
    </template>

    <!-- Уведомление при выходе (20.11.2026): сначала снаряжение, потом
         деньги. Второй шаг — только если человек что-то вложил -->
    <div
      v-if="leaveOpen"
      class="fixed inset-0 z-40 flex items-center justify-center bg-black/30 p-4"
      data-test="leave-dialog"
    >
      <div class="flex w-full max-w-sm flex-col gap-3 rounded-xl border border-border bg-surface p-4">
        <h3 class="text-base font-medium text-text">
          {{ leaveStep === 'money' ? 'Что с деньгами' : 'Выйти из похода?' }}
        </h3>

        <p v-if="leaveLoading" class="text-sm text-muted" data-test="leave-loading">
          Проверяем снаряжение и деньги…
        </p>

        <p v-else-if="leaveError" class="text-sm text-red-600" data-test="leave-error">
          {{ leaveError }}
        </p>

        <p v-else class="text-sm text-text" data-test="leave-text">
          {{ leaveStep === 'money' ? leaveMoneyText : leaveGearText }}
        </p>

        <div class="flex justify-end gap-2">
          <button
            type="button"
            class="cursor-pointer rounded-xl border border-border px-3 py-1.5 text-sm text-muted transition-colors hover:text-text"
            data-test="leave-cancel"
            @click="closeLeaveDialog"
          >
            Нет
          </button>
          <button
            v-if="!leaveLoading && !leaveError"
            type="button"
            class="cursor-pointer rounded-xl border border-primary bg-primary px-3 py-1.5 text-sm font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-50"
            :disabled="pendingUserId !== null"
            data-test="leave-confirm"
            @click="leaveStep === 'money' ? leaveConfirm() : leaveNext()"
          >
            {{ leaveStep === 'money' ? 'Да, выхожу' : 'Да' }}
          </button>
        </div>
      </div>
    </div>

    <!-- Роли: диалог поверх вкладки. Роли назначает организатор (или
         соорганизатор — по праву на вкладку), сами участники ими
         не управляют -->
    <div
      v-if="rolesTarget"
      class="fixed inset-0 z-40 flex items-center justify-center bg-black/30 p-4"
      data-test="roles-dialog"
    >
      <div class="w-full max-w-sm rounded-xl border border-border bg-surface p-4">
        <h3 class="mb-1 text-base font-medium text-text">
          Роли: {{ rolesTarget.displayName }}
        </h3>
        <p class="mb-3 text-xs text-muted">
          Роль открывает правку своих вкладок. Видят вкладки все участники.
        </p>

        <ul class="mb-4 flex flex-col gap-1">
          <li v-for="role in roleOptions" :key="role.code">
            <label class="flex cursor-pointer items-center gap-2 text-sm text-text">
              <input
                type="checkbox"
                class="h-4 w-4 cursor-pointer accent-[var(--theme-primary)]"
                :checked="selectedRoleCodes.includes(role.code)"
                :disabled="role.code === 'organizer'"
                :data-test="`role-option-${role.code}`"
                @change="toggleRole(role.code)"
              />
              {{ role.name }}
              <span v-if="role.code === 'organizer'" class="text-xs text-muted">
                — автор похода, не назначается
              </span>
            </label>
          </li>
        </ul>

        <p v-if="actionError" class="mb-2 text-sm text-red-600" data-test="roles-error">
          {{ actionError }}
        </p>

        <div
          v-if="mealCleanupConfirm"
          class="mb-3 rounded-xl border border-red-300 bg-red-50 p-2 text-sm text-red-700"
          data-test="roles-meal-cleanup"
        >
          Это последний завхоз. Общественная раскладка удалится: едоки, блюда
          в приёмах, строки, пакеты, чек-лист и доли. Личная еда и чат
          останутся.
        </div>

        <div class="flex justify-end gap-2">
          <button
            type="button"
            class="cursor-pointer rounded-xl border border-border px-3 py-1.5 text-sm text-muted transition-colors hover:text-text"
            data-test="roles-cancel"
            @click="rolesTarget = null; mealCleanupConfirm = false"
          >
            Отмена
          </button>
          <button
            v-if="mealCleanupConfirm"
            type="button"
            :disabled="isSavingRoles"
            class="cursor-pointer rounded-xl border border-red-600 bg-red-600 px-3 py-1.5 text-sm font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-50"
            data-test="roles-confirm-cleanup"
            @click="saveRoles(true)"
          >
            {{ isSavingRoles ? 'Удаляем…' : 'Снять роль и удалить раскладку' }}
          </button>
          <button
            v-else
            type="button"
            :disabled="isSavingRoles"
            class="cursor-pointer rounded-xl border border-primary bg-primary px-3 py-1.5 text-sm font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-50"
            data-test="roles-save"
            @click="saveRoles(false)"
          >
            {{ isSavingRoles ? 'Сохраняем…' : 'Сохранить' }}
          </button>
        </div>
      </div>
    </div>

    <!--
      Модалки правки человека без аккаунта здесь больше нет (27.11.2026):
      заказчик просил текстовую кнопку «Удалить» у строки состава, а имя,
      пол и удаление самой записи правятся в «Контактах».
    -->

    <!-- Подтверждение исключения (28.11.2026). -->
    <div
      v-if="removeConfirmPerson"
      class="fixed inset-0 z-40 flex items-center justify-center bg-black/30 p-4"
      data-test="remove-dialog"
    >
      <div class="flex w-full max-w-sm flex-col gap-3 rounded-xl border border-border bg-surface p-4">
        <h3 class="text-base font-medium text-text">
          Исключить из состава?
        </h3>
        <p class="text-sm font-medium text-text" data-test="remove-name">
          {{ removeConfirmPerson.displayName }}
        </p>
        <p class="text-sm text-muted">
          Человек больше не будет в походе: его вещи освободятся, а место
          в палатке и трансфере снимется.
        </p>

        <div class="flex flex-wrap justify-end gap-2">
          <button
            type="button"
            class="cursor-pointer rounded-xl border border-border px-3 py-1.5 text-sm text-muted transition-colors hover:text-text"
            data-test="remove-cancel"
            @click="removeConfirmId = null"
          >
            Отмена
          </button>
          <button
            type="button"
            class="cursor-pointer rounded-xl border border-red-600 bg-red-600 px-3 py-1.5 text-sm text-white transition-opacity hover:opacity-90 disabled:opacity-60"
            :disabled="pendingUserId !== null"
            data-test="remove-confirm"
            @click="confirmRemove"
          >
            Исключить
          </button>
        </div>
      </div>
    </div>

    <!-- Чат участников — часть вкладки, а не отдельная «Чаты». -->
    <TripChat :trip-id="trip.id" kind="trip_members" />
  </section>
</template>

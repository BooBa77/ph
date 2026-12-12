<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'

import { subscribeTripEvents } from '@/api/events'
import { listObjectsByIds } from '@/api/objects'
import { createRequest, deleteRequest, fetchGuestTrip, listRequests } from '@/api/trips'
import { ApiError } from '@/api/errors'
import { useAuthStore } from '@/stores/auth'
import {
  extractObjectIds,
  markdownToHtml,
  objectToken,
  type MentionLinks,
  type MentionNames,
} from '@/utils/markdown'
import { tripFrameParts, tripDatesText, tripStateLabel } from '@/utils/tripDisplay'
import {
  PARTICIPANT_STATUS_LABELS,
  PRESENCE_STATUS_LABELS,
  type GuestTrip,
  type PresenceStatus,
  type TripParticipant,
  type TripRequest,
  type TripRole,
} from '@/types/trips'
import TripAlmanac from '@/views/trips/TripAlmanac.vue'
import TripChat from '@/views/trips/TripChat.vue'
import TripImpressions from '@/views/trips/TripImpressions.vue'
import TripTracks from '@/views/trips/TripTracks.vue'

/**
 * «Гостевая» вкладка — обзор похода, один для всех.
 *
 * С 21.10.2026 отдельной вкладки «Инфо» нет: и участники, и гости видят
 * здесь одно и то же — цель, анонс, даты (решение и факт), статус, состав
 * с ролями, маршрут и требования. Правка — кнопкой «Редактировать»
 * в шапке. **Места сбора здесь нет**: «где встречаемся» уехало в «Трансфер».
 *
 * **Стоимость скрыта 09.11.2026** («возникли юридические вопросы»):
 * ни «что входит в стоимость», ни цена в строке «Рамка» не показываются.
 * Поля в модели остались — их спрашивает форма правки; вопрос отображения
 * решается здесь и в `utils/tripDisplay.ts`, а не удалением из базы.
 */
const props = defineProps<{ tripId: string }>()

/**
 * Свёрнутые секции «Гостевой»: чат и альманах (22.11.2026).
 *
 * Заказчик: «Чтобы было читабельно, обе секции „гостевой чат“ и „Альманах“
 * сделать сворачиваемыми, как Снаряжение и Питание. Гостевая должна помнить
 * состояние при переходах между закладками». Тот же приём, что в
 * «Снаряжении»: состояние — в `localStorage` на поход.
 *
 * Ключ у чата и альманаха общий (`ph.tripGuestView.open`), значения —
 * разные (`chat`, `almanac`): секции пишут только свой ключ, объединяя
 * с прочитанным, иначе вторая секция затирала бы состояние первой.
 *
 * **Чат у похода без записи открыт** (27.11.2026). Раньше значение по
 * умолчанию было «свёрнут», и в новом походе человек видел закрытую секцию
 * и думал, что чужая свёрнутость переехала из другого похода. Свёрнутость
 * по-прежнему своя у каждого похода; «свернул» — единственное, что
 * запоминается, а отсутствие записи значит «открыт».
 */
const OPEN_STATE_PREFIX = 'ph.tripGuestView.open'

const chatOpen = ref(true)

function openStateKey(tripId: string): string {
  return `${OPEN_STATE_PREFIX}.${tripId}`
}

function readOpenState(tripId: string): Record<string, boolean> {
  try {
    const raw = window.localStorage.getItem(openStateKey(tripId))
    if (raw === null) return {}

    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {}

    const result: Record<string, boolean> = {}
    for (const [key, value] of Object.entries(parsed)) {
      if (typeof value === 'boolean') result[key] = value
    }

    return result
  } catch {
    // Мусор в localStorage — свёрнутые секции, а не пустая «Гостевая».
    return {}
  }
}

function writeOpenState(tripId: string, key: string, open: boolean): void {
  try {
    const next = { ...readOpenState(tripId), [key]: open }
    window.localStorage.setItem(openStateKey(tripId), JSON.stringify(next))
  } catch {
    // Хранилище недоступно — память секции до перезагрузки. Вкладка живёт.
  }
}

function onChatToggle(event: Event): void {
  const open = (event.target as HTMLDetailsElement).open
  chatOpen.value = open
  writeOpenState(props.tripId, 'chat', open)
}

watch(
  () => props.tripId,
  (tripId) => {
    // Нет записи — открыт: поход ещё не сворачивали. Записано `false` —
    // человек свернул сам, и это решение сильнее умолчания.
    chatOpen.value = readOpenState(tripId).chat !== false
  },
  { immediate: true },
)

const trip = ref<GuestTrip | null>(null)
const isLoading = ref(true)
const error = ref<string | null>(null)

const names = ref<MentionNames>({})
const links = ref<MentionLinks>({})

async function resolveObjects(text: string) {
  const ids = extractObjectIds(text ?? '')
  if (ids.length === 0) return

  const objects = await listObjectsByIds(ids)

  names.value = {
    ...names.value,
    ...Object.fromEntries(objects.map((object) => [objectToken(object.id), object.name])),
  }
  links.value = {
    ...links.value,
    ...Object.fromEntries(
      objects
        .filter((object) => object.url)
        .map((object) => [objectToken(object.id), object.url as string]),
    ),
  }
}

async function load() {
  isLoading.value = true
  error.value = null

  try {
    trip.value = await fetchGuestTrip(props.tripId)
    await resolveObjects(`${trip.value.routeText}\n${trip.value.requirementsText ?? ''}`)
    await loadMyRequest()
  } catch (problem) {
    error.value =
      problem instanceof ApiError && problem.status === 404
        ? 'Поход не найден или закрыт'
        : 'Не удалось загрузить гостевой обзор'
    trip.value = null
  } finally {
    isLoading.value = false
  }
}

/**
 * Даты похода. 09.11.2026 заказчик попросил подпись «Когда» заменить
 * на «Даты» и вынести готовность в отдельную строку «Статус»: раньше
 * в одной строке стояло «5 мая 2027 г. · Решено», и «Решено» читалось
 * как дата, а не как состояние похода.
 *
 * Если дат нет (мечта, план), честнее написать «не заданы», чем показать
 * статус под подписью «Даты».
 */
const datesText = computed(() => {
  if (!trip.value) return ''
  return tripDatesText(trip.value) || 'не заданы'
})

const statusText = computed(() => (trip.value ? tripStateLabel(trip.value) : ''))
const frame = computed(() => (trip.value ? tripFrameParts(trip.value).join(' · ') : ''))

const routeHtml = computed(() => markdownToHtml(trip.value?.routeText ?? '', names.value, links.value))
const requirementsHtml = computed(() =>
  markdownToHtml(trip.value?.requirementsText ?? '', names.value, links.value),
)

/**
 * Роли без «Организатора»: его уже показывает подпись «организатор».
 * Иначе выходило «организатор · Организатор» — одна и та же роль дважды.
 */
function extraRoles(person: TripParticipant): TripRole[] {
  return person.roles.filter((role) => role.code !== 'organizer')
}

/**
 * Присутствие видят и гости (решение 16.11.2026): «на маршруте» — публичная
 * информация, группа вышла и кто-то вернулся. До старта похода статуса нет:
 * «не отметился» за месяц до выхода — не факт, а шум.
 */
function presenceOf(person: TripParticipant): PresenceStatus {
  return person.presenceStatus ?? 'none'
}

const hasStarted = computed(
  () => trip.value?.startsAt != null && new Date(trip.value.startsAt).getTime() <= Date.now(),
)

/**
 * Заявка на участие с «Гостевой» (28.11.2026).
 *
 * Заказчик: «не вижу у Анны кнопки запроса на участие». Кнопка «Хочу
 * с вами» жила только на вкладке «Участники», а гостю бэкенд отдаёт
 * один раздел — «Гостевую». Для человека вне состава это единственный
 * экран, где он видит поход, поэтому заявка подаётся отсюда. Ручка та же,
 * что у вкладки состава: `POST /trips/:id/requests` с `direction: apply`.
 *
 * Кто я — по составу из того же ответа: отдельный запрос «участвую ли я»
 * здесь не нужен, а список заявок приходит только своим (организатору —
 * все, остальным — свои), и по нему видно «заявка отправлена».
 */
/**
 * Я уже в походе в любом статусе: приглашён, иду, помогаю или отказался.
 *
 * Строка состава есть у всех четверых, а заявку подаёт только тот, кого
 * в походе нет вовсе: `createRequest` отвечает `409` и «уже в составе»,
 * и «приглашён», и «отказался». Поэтому кнопки заявки им не показываем —
 * это была бы кнопка, которая заведомо не сработает.
 */
const auth = useAuthStore()

const isInTrip = computed(
  () =>
    trip.value?.participants.some((person) => person.userId === auth.user?.id) ?? false,
)

const myRequest = ref<TripRequest | null>(null)
const isApplying = ref(false)
const applyError = ref<string | null>(null)

const canApply = computed(
  () =>
    trip.value !== null &&
    auth.user !== null &&
    !isInTrip.value &&
    myRequest.value === null &&
    !trip.value.isRecruitmentClosed &&
    !hasStarted.value,
)

async function loadMyRequest(): Promise<void> {
  if (!auth.user || isInTrip.value) {
    myRequest.value = null

    return
  }

  try {
    const tickets = await listRequests(props.tripId)
    myRequest.value =
      tickets.find(
        (ticket) => ticket.direction === 'apply' && ticket.userId === auth.user?.id,
      ) ?? null
  } catch {
    // Список не пришёл — не показываем ни «ждём ответа», ни ошибку:
    // кнопка «Хочу с вами» остаётся, повторная заявка отобьётся сервером.
    myRequest.value = null
  }
}

async function apply(): Promise<void> {
  if (!canApply.value || isApplying.value) return

  isApplying.value = true
  applyError.value = null

  try {
    myRequest.value = await createRequest(props.tripId, { direction: 'apply' })
  } catch (problem) {
    applyError.value =
      problem instanceof ApiError ? problem.message : 'Не удалось отправить заявку'
  } finally {
    isApplying.value = false
  }
}

async function withdrawApply(): Promise<void> {
  if (!myRequest.value || isApplying.value) return

  isApplying.value = true
  applyError.value = null

  try {
    await deleteRequest(props.tripId, myRequest.value.userId)
    myRequest.value = null
  } catch (problem) {
    applyError.value =
      problem instanceof ApiError ? problem.message : 'Не удалось отозвать заявку'
  } finally {
    isApplying.value = false
  }
}

function showPresence(person: TripParticipant): boolean {
  if (person.status === 'declined') return false

  return presenceOf(person) !== 'none' || hasStarted.value
}

onMounted(load)

/**
 * «Гостевая» живёт по SSE (28.11.2026).
 *
 * Заказчик: админ меняет свойства похода и состав, а гостевые других
 * пользователей не реагируют. Шапку обновляет `TripView`, но содержимое
 * «Гостевой» — свой запрос (`GET /trips/:id/guest`), и его надо перечитать.
 * Канал общий с шапкой (`trip`), проверка на сервере — видимость похода,
 * поэтому работает и у гостя.
 *
 * Без `isLoading`: перезагрузка по сигналу не должна на миг подменять
 * экран «Загружаем…» и размонтировать открытый чат.
 */
let stopLive: (() => void) | null = null

/**
 * Счётчик правок альманаха (11.12.2026).
 *
 * «Гостевая» — оболочка секции: сама она альманах не читает, но получает
 * кадры `scope = 'almanac'` и передаёт счётчик в `TripAlmanac`, чтобы
 * секция перечитала `GET /almanac`. Шапку похода не трогаем: у неё своё
 * событие `trip`.
 */
const almanacVersion = ref(0)

/**
 * Счётчик живых обновлений секции «Фото похода» (12.12.2026).
 *
 * Предложения обложки приходят кадром `scope = 'photos'`: чужое фото
 * должно появиться без перезагрузки, а выбор автора — сразу новой
 * обложкой у всех. Своё действие не перечитываем: ответ ручки уже принёс
 * свежую секцию.
 */
const photosVersion = ref(0)

/**
 * Счётчик живых обновлений секции «Треки» (12.12.2026).
 *
 * Кадр `scope = 'tracks'`: участник добавил трек, либо автор похода его
 * оставил, поправил описание или удалил. Своё действие не перечитываем —
 * ответ ручки уже вернул свежую секцию.
 */
const tracksVersion = ref(0)

async function refreshGuest(): Promise<void> {
  if (isLoading.value) return

  try {
    const fresh = await fetchGuestTrip(props.tripId)
    trip.value = fresh
    await resolveObjects(`${fresh.routeText}\n${fresh.requirementsText ?? ''}`)
    await loadMyRequest()
  } catch {
    // Следующий кадр, фокус окна или F5 догонят: данные уже на сервере.
  }
}

watch(
  () => props.tripId,
  (tripId) => {
    stopLive?.()
    stopLive = subscribeTripEvents(
      tripId,
      (event) => {
        if (event.scope === 'almanac') {
          // Своё же действие секция уже получила ответом на запрос, но
          // лишний `GET /almanac` дешевле, чем пропущенная чужая правка.
          almanacVersion.value += 1
          return
        }

        if (event.scope === 'photos') {
          // Предложения обложки: чужое действие — повод перечитать секцию,
          // своё уже применено ответом ручки (12.12.2026).
          if (event.actorId !== auth.user?.id) photosVersion.value += 1
          return
        }

        if (event.scope === 'tracks') {
          // Треки: участник добавил или автор похода оставил/поправил.
          // Своё действие секция уже применила ответом ручки (12.12.2026).
          if (event.actorId !== auth.user?.id) tracksVersion.value += 1
          return
        }

        if (event.scope !== 'trip') return
        void refreshGuest()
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
</script>

<template>
  <section class="flex flex-col gap-4" data-test="guest-trip">
    <p v-if="isLoading" class="text-sm text-muted" data-test="guest-loading">Загружаем…</p>

    <p v-else-if="error" class="text-sm text-muted" data-test="guest-error">{{ error }}</p>

    <template v-else-if="trip">
      <!--
        Строки обзора. Значения — крупнее и полужирным (замечание заказчика
        09.11.2026: «оформи жирным шрифтом покрупнее значения — „Витязь“,
        даты, „Решено“, „Анна“, „Пётр“»): подпись мелкая и серая, а то,
        что человек ищет, должно читаться сразу.
      -->
      <dl class="grid gap-3 md:grid-cols-2">
        <div>
          <dt class="text-xs text-muted">Цель</dt>
          <dd class="text-base font-semibold text-text" data-test="guest-goal">
            {{ trip.goalObject?.name ?? '—' }}
            <span v-if="trip.goalObject" class="text-sm font-normal text-muted">
              · {{ trip.goalObject.type }}
            </span>
          </dd>
        </div>

        <div>
          <dt class="text-xs text-muted">Даты</dt>
          <dd class="text-base font-semibold text-text" data-test="guest-dates">
            {{ datesText }}
          </dd>
        </div>

        <div>
          <dt class="text-xs text-muted">Статус</dt>
          <dd class="text-base font-semibold text-text" data-test="guest-status">
            {{ statusText }}
          </dd>
        </div>

        <div>
          <dt class="text-xs text-muted">Рамка</dt>
          <dd class="text-base font-semibold text-text" data-test="guest-frame">{{ frame }}</dd>
        </div>

        <div v-if="trip.isRecruitmentClosed">
          <dt class="text-xs text-muted">Набор</dt>
          <dd class="text-base font-semibold text-text">закрыт</dd>
        </div>
      </dl>

      <!--
        Заявка на участие (28.11.2026). Для гостя «Гостевая» — единственная
        вкладка: кнопка «Хочу с вами» с вкладки «Участники» ему недоступна,
        и заявку он подать не мог.
      -->
      <div
        v-if="canApply"
        class="flex flex-col gap-2 rounded-2xl border border-primary bg-surface p-4"
        data-test="guest-apply-panel"
      >
        <p class="text-sm font-medium text-text">Хочешь в этот поход?</p>
        <p class="text-xs text-muted">
          Заявка уйдёт организатору — он решит, брать ли тебя в состав.
        </p>
        <button
          type="button"
          class="cursor-pointer self-start rounded-xl border border-primary bg-primary px-4 py-2 text-sm text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60"
          :disabled="isApplying"
          data-test="guest-apply"
          @click="apply"
        >
          Хочу с вами
        </button>
        <p v-if="applyError" class="text-xs text-red-600" data-test="guest-apply-error">
          {{ applyError }}
        </p>
      </div>

      <div
        v-else-if="myRequest"
        class="flex flex-wrap items-center gap-3 rounded-2xl border border-border bg-surface p-4 text-sm text-muted"
        data-test="guest-my-request"
      >
        <span>Заявка отправлена, ждём ответа организатора.</span>
        <button
          type="button"
          class="cursor-pointer rounded-xl border border-border bg-field px-3 py-1.5 text-sm text-text transition-colors hover:border-primary disabled:cursor-not-allowed disabled:opacity-60"
          :disabled="isApplying"
          data-test="guest-withdraw-apply"
          @click="withdrawApply"
        >
          Отозвать
        </button>
        <p v-if="applyError" class="text-xs text-red-600">{{ applyError }}</p>
      </div>

      <p
        v-else-if="auth.user && !isInTrip && (trip.isRecruitmentClosed || hasStarted)"
        class="text-sm text-muted"
        data-test="guest-recruitment-closed"
      >
        {{
          hasStarted
            ? 'Поход уже начался — заявки не принимаются.'
            : 'Набор закрыт — заявки не принимаются.'
        }}
      </p>

      <div v-if="trip.announcement" class="text-sm text-text" data-test="guest-announcement">
        {{ trip.announcement }}
      </div>

      <!--
        Состав — часть анонса и виден всем: с 21.10.2026 у «Гостевой» нет
        «урезанного» режима для гостей. Роли и статусы показываем как есть,
        имя — крупным полужирным, как остальные значения обзора.
      -->
      <div v-if="trip.participants.length > 0">
        <h2 class="mb-1 text-sm text-muted">Состав</h2>
        <ul class="flex flex-col gap-1 text-sm text-text" data-test="guest-participants">
          <li v-for="person in trip.participants" :key="person.userId">
            <span class="text-base font-semibold">{{ person.displayName }}</span>
            <span v-if="person.isOrganizer" class="text-muted"> · организатор</span>
            <span v-if="extraRoles(person).length" class="text-muted">
              · {{ extraRoles(person).map((role) => role.name).join(', ') }}
            </span>
            <span class="text-muted"> · {{ PARTICIPANT_STATUS_LABELS[person.status] }}</span>
            <span
              v-if="showPresence(person)"
              class="text-muted"
              data-test="guest-presence"
            >
              · {{ PRESENCE_STATUS_LABELS[presenceOf(person)] }}
            </span>
          </li>
        </ul>
      </div>

      <div v-if="trip.routeText.trim()">
        <h2 class="mb-1 text-sm text-muted">Маршрут</h2>
        <div
          class="flex flex-col gap-1 text-sm leading-relaxed text-text"
          data-test="guest-route"
          v-html="routeHtml"
        />
      </div>

      <div v-if="trip.requirementsText?.trim()">
        <h2 class="mb-1 text-sm text-muted">Требования к участникам</h2>
        <div
          class="flex flex-col gap-1 text-sm leading-relaxed text-text"
          data-test="guest-requirements"
          v-html="requirementsHtml"
        />
      </div>

      <!--
        Гостевой чат — часть «Гостевой», отдельной вкладки «Чаты» нет.
        С 22.11.2026 он свёрнут в секцию: страница обзора иначе начинается
        с чужих сообщений, а не с похода.
      -->
      <details
        :open="chatOpen"
        class="rounded-2xl border border-border bg-surface"
        data-test="guest-chat-section"
        @toggle="onChatToggle"
      >
        <summary class="cursor-pointer select-none px-4 py-3 text-sm font-medium text-text">
          Гостевой чат
        </summary>

        <div class="border-t border-border px-4 py-4">
          <TripChat :trip-id="trip.id" kind="trip_guest" :active="chatOpen" />
        </div>
      </details>

      <!--
        Альманах — тоже секция «Гостевой» (решение заказчика 22.11.2026).
        Появляется после завершения похода: до него собирать ещё нечего.
        У отменённого он открыт с 26.11.2026 (§4.6): «альманах подготовки»
        без требования завершения — иначе шаг отмены не дал бы того, что
        заказчик назвал доступным.
      -->
      <TripAlmanac
        v-if="trip.completedAt || trip.cancelledAt"
        :trip="trip"
        :live-version="almanacVersion"
        :photos-version="photosVersion"
      />

      <!--
        Треки похода (12.12.2026) — отдельная секция «Гостевой», рядом
        с альманахом и по тем же правилам видимости: показывается после
        завершения или отмены похода. Гость видит только одобренные
        треки, участник — ещё и свои до решения автора.
      -->
      <TripTracks
        v-if="trip.completedAt || trip.cancelledAt"
        :trip-id="trip.id"
        :goal-object-id="trip.goalObject?.id ?? null"
        :live-version="tracksVersion"
      />

      <!--
        «Впечатления» (12.12.2026, `almanac.md` §7) — под альманахом:
        поле ввода «твои впечатления», форма — чат без картинок, секция
        сворачиваемая. Гостю секции нет: он читает только снимок
        альманаха, куда впечатления попадают после пересборки.
      -->
      <TripImpressions
        v-if="trip.completedAt || trip.cancelledAt"
        :trip-id="trip.id"
        :live-version="almanacVersion"
      />
    </template>
  </section>
</template>

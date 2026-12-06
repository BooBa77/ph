<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'

import { getTripDiary, deleteDiaryPhoto, uploadDiaryPhoto } from '@/api/diary'
import { ApiError, isNetworkProblem } from '@/api/errors'
import { subscribeTripEvents, type TripEvent } from '@/api/events'
import { listParticipants } from '@/api/trips'
import MarkdownEditor from '@/components/ui/MarkdownEditor.vue'
import PhotoLightbox from '@/components/ui/PhotoLightbox.vue'
import SidebarIcon from '@/components/ui/SidebarIcon.vue'
import {
  mergeDiaryEntries,
  newDiaryEntryId,
  pushDiaryOutbox,
  queueDiaryChange,
  readDiaryOutbox,
  type DiaryOutboxEntry,
} from '@/offline/diaryOutbox'
import {
  newDiaryPhotoId,
  pushDiaryPhotoOutbox,
  queueDiaryPhoto,
  queueDiaryPhotoDelete,
  readDiaryPhotoDeletes,
  readDiaryPhotoQueue,
  removeEntryPhotoQueue,
  removeQueuedDiaryPhoto,
  type PendingDiaryPhoto,
  type PendingPhotoDelete,
} from '@/offline/diaryPhotoOutbox'
import { useAuthStore } from '@/stores/auth'
import { useOfflineStore } from '@/stores/offline'
import type { DiaryPhoto, TripDiaryEntry } from '@/types/diary'
import type { Trip, TripParticipant } from '@/types/trips'
import { markdownToHtml, userToken } from '@/utils/markdown'
import { toSquarePhoto } from '@/utils/photo'
import { tripDayNumber, tripDayText } from '@/utils/tripDay'

/**
 * Вкладка «Дневник» (16.11.2026).
 *
 * Заказчик: «это личная закладка, выглядит как большой чат, есть кнопки
 * вставки текущего времени, даты, порядкового номера дня похода, указания
 * участника. Дневник ведётся онлайн и оффлайн (синхронизация при
 * возвращении связи)».
 *
 * Отсюда устройство экрана:
 *
 * - **чат, а не список карточек.** Записи идут снизу вверх временем,
 *   между днями — разделитель с датой и номером дня похода; композер
 *   внизу, как в мессенджере. Дневник пишут в поле, а не заполняют форму.
 * - **записи только свои.** Сервер отдаёт пару «поход + человек», поэтому
 *   на экране нет имён авторов и выбора «чей дневник»: это твой журнал.
 *   Упоминание участника (`[[user:ID]]`) — просто ссылка в тексте, доступа
 *   к его дневнику не даёт.
 * - **кнопки вставок ставят текст в курсор.** Время, дата и «День N» —
 *   обычный текст в момент нажатия; участника вставляет сам редактор
 *   (`MarkdownEditor` умеет чипсы упоминаний). Так запись остаётся
 *   markdown-текстом, а не набором нередактируемых вставок.
 * - **офлайн — полноценная работа, а не просмотр.** Запись ложится
 *   в очередь (`offline/diaryOutbox.ts`) и уходит, когда появляется связь;
 *   в шапке видно «Не отправлено: N». Это единственная вкладка, где
 *   офлайн разрешает правку: дневник в поле и нужен.
 * - **день похода считается по плану.** Начало — `starts_at` (фактических
 *   дат в походе нет, миграция 96); до старта номер дня не подставляется,
 *   а кнопка отсчитывает оставшееся: «До старта 3 дня» (`utils/tripDay.ts`).
 */
const props = defineProps<{ trip: Trip }>()

const router = useRouter()
const auth = useAuthStore()
const offline = useOfflineStore()

const entries = ref<TripDiaryEntry[]>([])
const pending = ref<DiaryOutboxEntry[]>([])
const participants = ref<TripParticipant[]>([])

/**
 * Фото, которых ещё нет на сервере (06.12.2026).
 *
 * `pendingPhotos` — blob'ы в IndexedDB, `localPhotoUrls` — ObjectURL для
 * превью. ObjectURL создаём и отзываем здесь, в компоненте: модуль очереди
 * не должен знать про DOM. `pendingPhotoDeletes` — фото, которые убрали
 * без связи: серверные строки прячем до отправки, иначе после перезагрузки
 * они «воскресли» бы.
 */
const pendingPhotos = ref<PendingDiaryPhoto[]>([])
const pendingPhotoDeletes = ref<PendingPhotoDelete[]>([])
const localPhotoUrls = ref<Map<string, string>>(new Map())
const photoError = ref<string | null>(null)
const isPhotoBusy = ref(false)

/**
 * Фото новой записи до её создания (06.12.2026).
 *
 * Заказчик: «кнопка-иконка „Изображение“ в панели редактора; при новой
 * записи фото ждут создания записи (id известен заранее) и уходят после
 * sync». Поэтому выбранные до отправки фото держим здесь, в памяти:
 * blob и ObjectURL для превью. `draftEntryId` рождается при первом фото
 * (uuid записи выдаётся устройством и известен заранее) и становится id
 * записи при отправке. В `diaryPhotoOutbox` фото попадают в момент
 * отправки — вместе с записью, поэтому одиноких blob'ов, привязанных
 * к несуществующей записи, в очереди не бывает.
 */
interface DraftPhoto {
  photoId: string
  blob: Blob
  url: string
}

const draftPhotos = ref<DraftPhoto[]>([])
const composePhotoInput = ref<HTMLInputElement | null>(null)
let draftEntryId: string | null = null

/** Открытое в полный размер фото записи (06.12.2026). */
const lightboxSrc = ref<string | null>(null)

/** Прицел для скрытого input «Изображение» в правке существующей записи. */
const editPhotoInput = ref<HTMLInputElement | null>(null)
let editPhotoEntry: TripDiaryEntry | null = null

const isLoading = ref(true)
const isSending = ref(false)
const error = ref<string | null>(null)
const syncError = ref<string | null>(null)

const draft = ref('')
const editingId = ref<string | null>(null)
const editDraft = ref('')
const confirmDeleteId = ref<string | null>(null)

const listEl = ref<HTMLElement | null>(null)
const editor = ref<InstanceType<typeof MarkdownEditor> | null>(null)

/**
 * Подпись кнопки дня на сейчас: «День 3» в походе, «До старта 3 дня» до него.
 *
 * `nowAt` тикает раз в минуту, иначе страница, открытая в подготовке,
 * показывала бы вчерашний отсчёт до перезагрузки, а в момент старта кнопка
 * не переключилась бы на номер дня.
 */
const nowAt = ref(new Date())
const dayText = computed(() => tripDayText(props.trip, nowAt.value))
const dayTitle = computed(() => {
  if (dayText.value !== null) return `Вставить «${dayText.value}»`

  return props.trip.cancelledAt
    ? 'Поход отменён — дня похода нет'
    : 'У похода нет даты начала'
})

/** Подписи и адреса упоминаний: без них `[[user:ID]]` показался бы uuid. */
const mentionNames = computed<Record<string, string>>(() =>
  Object.fromEntries(
    participants.value.map((person) => [
      userToken(person.userId),
      person.displayName,
    ]),
  ),
)

const mentionLinks = computed<Record<string, string>>(() =>
  Object.fromEntries(
    participants.value.map((person) => [
      userToken(person.userId),
      `/people/${person.userId}`,
    ]),
  ),
)

const mentionOptions = computed(() =>
  participants.value.map((person) => ({
    id: person.userId,
    name: person.displayName,
  })),
)

const pendingCount = computed(() => pending.value.length)

/** Фото, ждущие отправки: и загрузки, и отложенные удаления. */
const pendingPhotoCount = computed(
  () => pendingPhotos.value.length + pendingPhotoDeletes.value.length,
)

/** Что ещё не на сервере — записи и фото вместе. */
const pendingTotal = computed(() => pendingCount.value + pendingPhotoCount.value)

/**
 * Фото записи для сетки: серверные плюс ожидающие отправки.
 *
 * Отложенно удалённые серверные фото скрываем сразу, даже если запрос
 * удаления ещё не ушёл: человек уже нажал «убрать».
 */
interface DisplayPhoto {
  id: string
  url: string
  pending: boolean
}

function displayPhotos(entry: TripDiaryEntry): DisplayPhoto[] {
  const hidden = new Set(pendingPhotoDeletes.value.map((item) => item.photoId))

  const server = (entry.photos ?? [])
    .filter((photo) => !hidden.has(photo.id))
    .map((photo: DiaryPhoto) => ({
      id: photo.id,
      url: photo.url,
      pending: false,
    }))

  const local = pendingPhotos.value
    .filter((photo) => photo.entryId === entry.id)
    .map((photo) => ({
      id: photo.photoId,
      url: localPhotoUrls.value.get(photo.photoId) ?? '',
      pending: true,
    }))
    .filter((photo) => photo.url !== '')

  return [...server, ...local].slice(0, 10)
}

/** Есть ли ещё слот под фото: сервер принимает максимум десять. */
function canAddPhotos(entry: TripDiaryEntry): boolean {
  return displayPhotos(entry).length < 10
}

/** Поход завершён: новые записи — это уже воспоминания для альманаха. */
const isCompleted = computed(() => props.trip.completedAt != null)

/**
 * Сколько моих записей войдёт в альманах (22.11.2026).
 *
 * Заказчик: «автор видит, сколько его записей войдёт; чужих записей
 * не видит никто». Считаем по уже склеенному списку (сервер + очередь),
 * поэтому счётчик честен и без связи. Записи без поля (копия, сохранённая
 * до обновления) считаются включёнными — это и есть умолчание заказчика.
 */
const sharedCount = computed(
  () => entries.value.filter((entry) => entry.sharedWithTrip !== false).length,
)

/** «1 запись / 2 записи / 5 записей» — для счётчика в шапке. */
function entriesWord(count: number): string {
  const tail = count % 100
  if (tail >= 11 && tail <= 14) return 'записей'
  const last = count % 10
  if (last === 1) return 'запись'
  if (last >= 2 && last <= 4) return 'записи'
  return 'записей'
}

const syncStatus = computed(() => {
  if (isSending.value || isPhotoBusy.value) return 'Отправляем…'
  if (pendingTotal.value > 0) {
    return offline.isOnline
      ? `Не отправлено: ${pendingTotal.value}.`
      : `Не отправлено: ${pendingTotal.value}. Отправим, когда появится связь.`
  }

  return entries.value.length > 0 ? 'Все записи сохранены.' : ''
})

/** Записи, сгруппированные по дням: разделитель — календарный день. */
const groups = computed(() => {
  const result: Array<{
    key: string
    dateText: string
    day: number | null
    entries: TripDiaryEntry[]
  }> = []

  for (const entry of entries.value) {
    const date = new Date(entry.createdAt)
    const key = localDayKey(date)
    const last = result[result.length - 1]

    if (!last || last.key !== key) {
      result.push({
        key,
        dateText: date.toLocaleDateString('ru-RU', {
          day: 'numeric',
          month: 'long',
          year: 'numeric',
          weekday: 'long',
        }),
        day: tripDayNumber(props.trip, date),
        entries: [entry],
      })
    } else {
      last.entries.push(entry)
    }
  }

  return result
})

// ───────────────────────────── загрузка ─────────────────────────────

/**
 * Загрузить дневник и наложить на него очередь.
 *
 * Без сети `getTripDiary` отдаёт сохранённую копию. Если копии нет,
 * но в очереди что-то есть (человек писал ещё до прогрева), показываем
 * хотя бы её: терять написанное из-за отсутствия кеша нельзя.
 */
async function load(): Promise<void> {
  isLoading.value = true
  error.value = null

  const [outbox, photos, deletes] = await Promise.all([
    readDiaryOutbox(props.trip.id),
    readDiaryPhotoQueue(props.trip.id),
    readDiaryPhotoDeletes(props.trip.id),
  ])
  pending.value = outbox
  pendingPhotos.value = photos
  pendingPhotoDeletes.value = deletes
  syncLocalPhotoUrls()

  try {
    const remote = await getTripDiary(props.trip.id)
    entries.value = mergeDiaryEntries(remote.entries, outbox)
  } catch (problem) {
    if (outbox.length > 0) {
      entries.value = mergeDiaryEntries([], outbox)
    } else {
      entries.value = []
      error.value =
        problem instanceof ApiError
          ? problem.message
          : 'Не удалось загрузить дневник'
    }
  } finally {
    isLoading.value = false
  }

  await scrollToBottom()
}

/** Тихо перечитать с сервера: событие SSE или возврат на вкладку. */
async function reload(): Promise<void> {
  try {
    const [remote, outbox, photos, deletes] = await Promise.all([
      getTripDiary(props.trip.id),
      readDiaryOutbox(props.trip.id),
      readDiaryPhotoQueue(props.trip.id),
      readDiaryPhotoDeletes(props.trip.id),
    ])

    pending.value = outbox
    pendingPhotos.value = photos
    pendingPhotoDeletes.value = deletes
    syncLocalPhotoUrls()
    entries.value = mergeDiaryEntries(remote.entries, outbox)
  } catch {
    // Тихо: перечитать не вышло — на экране остаётся то, что уже есть.
  }
}

/**
 * Создать ObjectURL для новых blob'ов и отозвать для исчезнувших.
 *
 * ObjectURL живёт до отзыва; если не чистить, каждое добавленное фото
 * оставляло бы в памяти копию картинки до перезагрузки вкладки.
 */
function syncLocalPhotoUrls(): void {
  const next = new Map(localPhotoUrls.value)
  const alive = new Set(pendingPhotos.value.map((photo) => photo.photoId))

  for (const [photoId, url] of next) {
    if (alive.has(photoId)) continue
    URL.revokeObjectURL(url)
    next.delete(photoId)
  }

  for (const photo of pendingPhotos.value) {
    if (next.has(photo.photoId)) continue
    next.set(photo.photoId, URL.createObjectURL(photo.blob))
  }

  localPhotoUrls.value = next
}

/** Отозвать все превью: при уходе с вкладки и смене похода. */
function revokeLocalPhotoUrls(): void {
  for (const url of localPhotoUrls.value.values()) URL.revokeObjectURL(url)
  localPhotoUrls.value = new Map()
}

async function loadParticipants(): Promise<void> {
  try {
    participants.value = await listParticipants(props.trip.id)
  } catch {
    // Без состава упоминания покажутся «участник <id>», но дневник живёт.
  }
}

// ─────────────────────────── очередь и отправка ───────────────────────────

/**
 * Отправить накопленное.
 *
 * Очередь может пополниться, пока запрос в пути (человек пишет без остановки):
 * `pushDiaryOutbox` отправляет снимок и убирает только отправленные версии,
 * поэтому новые записи остаются и уйдут следующим заходом.
 */
async function flush(): Promise<void> {
  const hasEntries = pending.value.length > 0
  const hasPhotos = pendingPhotoCount.value > 0

  if (!offline.isOnline || (!hasEntries && !hasPhotos) || isSending.value) return

  isSending.value = true
  syncError.value = null
  let sent = false

  try {
    if (hasEntries) {
      const result = await pushDiaryOutbox(props.trip.id)
      if (result) {
        pending.value = result.pending
        entries.value = mergeDiaryEntries(result.entries, result.pending)
      }
      sent = true
    }

    /**
     * Фото — после записей (06.12.2026): новая запись должна сначала
     * появиться на сервере, иначе фото некуда прикрепить. Внутри очереди
     * фото сначала уходят загрузки, потом отложенные удаления.
     */
    if (hasPhotos) {
      isPhotoBusy.value = true
      try {
        const photoResult = await pushDiaryPhotoOutbox(props.trip.id)
        if (photoResult) {
          sent = true
          await reload()
        }
      } finally {
        isPhotoBusy.value = false
      }
    }
  } catch (problem) {
    syncError.value =
      problem instanceof ApiError
        ? problem.message
        : 'Не удалось отправить записи. Попробуем позже.'
  } finally {
    isSending.value = false
  }

  await scrollToBottom()

  // Пока запрос был в пути, человек мог дописать ещё: `pushDiaryOutbox`
  // отправляет снимок, поэтому новые правки ждут своей очереди. Догоняем
  // сразу, но только если предыдущая отправка была успешной — иначе
  // на отказе сервера вышло бы бесконечное «пробуем ещё раз».
  if (sent && (pending.value.length > 0 || pendingPhotoCount.value > 0)) {
    void flush()
  }
}

/** Поставить изменение в очередь и сразу показать его на экране. */
async function remember(change: DiaryOutboxEntry): Promise<void> {
  // Ошибка загрузки больше не актуальна: запись уже на экране и в очереди.
  error.value = null
  entries.value = mergeDiaryEntries(entries.value, [change])
  pending.value = await queueDiaryChange(props.trip.id, change)
}

// ───────────────────────────── действия ─────────────────────────────

async function addEntry(): Promise<void> {
  const body = draft.value.trim()
  if (body.length === 0) return

  /**
   * Фото новой записи (06.12.2026). Id записи известен заранее: если фото
   * уже выбирали, `draftEntryId` выдан при первом из них. В очередь фото
   * кладём здесь же — перед записью, — а `flush` отправит сначала записи:
   * к моменту загрузки фото запись уже существует на сервере.
   */
  const entryId = draftEntryId ?? newDiaryEntryId()
  const staged = draftPhotos.value
  draftPhotos.value = []
  draftEntryId = null
  // Предупреждение «лишние фото не добавлены» относилось к выбору —
  // после отправки оно уже не актуально и не должно висеть над лентой.
  photoError.value = null

  const queuedPhotos: PendingDiaryPhoto[] = []
  for (const photo of staged) {
    URL.revokeObjectURL(photo.url)
    try {
      queuedPhotos.push(
        await queueDiaryPhoto(props.trip.id, entryId, photo.blob, photo.photoId),
      )
    } catch {
      photoError.value =
        'Не удалось сохранить фото на устройстве — запись уйдёт без него.'
    }
  }

  if (queuedPhotos.length > 0) {
    pendingPhotos.value = [...pendingPhotos.value, ...queuedPhotos]
    syncLocalPhotoUrls()
  }

  const now = new Date().toISOString()
  await remember({
    id: entryId,
    body,
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
    // Новая запись помечена «можно в альманах» — умолчание заказчика
    // 22.11.2026. Снять пометку автор может сразу после записи.
    sharedWithTrip: true,
  })

  draft.value = ''
  await scrollToBottom()
  void flush()
}

function startEdit(entry: TripDiaryEntry): void {
  editingId.value = entry.id
  editDraft.value = entry.body
  confirmDeleteId.value = null
}

function cancelEdit(): void {
  editingId.value = null
  editDraft.value = ''
}

async function saveEdit(entry: TripDiaryEntry): Promise<void> {
  const body = editDraft.value.trim()
  if (body.length === 0) return

  await remember({
    id: entry.id,
    body,
    createdAt: entry.createdAt,
    updatedAt: new Date().toISOString(),
    deletedAt: null,
    // Правка текста не трогает согласие: это разные решения, и снимать
    // пометку молча нельзя.
    sharedWithTrip: entry.sharedWithTrip !== false,
  })

  cancelEdit()
  void flush()
}

/**
 * Переключить «можно в альманах» (22.11.2026).
 *
 * Заказчик: «по умолчанию пометка включена»; «автор видит, сколько его
 * записей войдёт». Переключение — такая же правка записи, как текст:
 * оно идёт через ту же очередь, работает без связи и уважает правило
 * «побеждает более поздняя правка».
 */
async function toggleShared(entry: TripDiaryEntry): Promise<void> {
  await remember({
    id: entry.id,
    body: entry.body,
    createdAt: entry.createdAt,
    updatedAt: new Date().toISOString(),
    deletedAt: null,
    sharedWithTrip: entry.sharedWithTrip === false,
  })

  void flush()
}

// ───────────────────────────── фото записи ─────────────────────────────

/**
 * Человек выбрал фото (06.12.2026).
 *
 * Онлайн — сразу `PUT` и фото появляется в сетке. Без связи (или если
 * сеть пропала во время запроса) — blob в IndexedDB и подпись «ждёт
 * отправки». Исходник режется до квадрата 400×400 здесь же, поэтому
 * по сети полноразмер не уезжает.
 */
async function onPhotosPicked(
  entry: TripDiaryEntry,
  event: Event,
): Promise<void> {
  const input = event.target as HTMLInputElement
  const files = Array.from(input.files ?? [])

  // input чистим сразу: иначе повторный выбор того же файла не вызовет
  // change и кнопка «Добавить фото» перестанет работать.
  input.value = ''
  if (files.length === 0) return

  photoError.value = null
  const room = 10 - displayPhotos(entry).length
  if (room <= 0) {
    photoError.value = 'К записи уже 10 фото — больше добавить нельзя.'
    return
  }
  if (files.length > room) {
    photoError.value = `К записи влезает ещё ${room} — лишние фото не добавлены.`
  }

  isPhotoBusy.value = true
  try {
    for (const file of files.slice(0, room)) {
      let blob: Blob
      try {
        blob = await toSquarePhoto(file)
      } catch (problem) {
        photoError.value =
          problem instanceof Error
            ? problem.message
            : 'Не удалось подготовить фото. Попробуй другое.'
        continue
      }

      const photoId = newDiaryPhotoId()

      if (offline.isOnline) {
        try {
          const photo = await uploadDiaryPhoto(
            props.trip.id,
            entry.id,
            photoId,
            blob,
          )
          addServerPhoto(entry, photo)
          continue
        } catch (problem) {
          // Ответ сервера (400/403/404) — не очередь: фото действительно
          // не подошло, показываем причину. Обрыв — кладём в очередь.
          if (!isNetworkProblem(problem)) {
            photoError.value =
              problem instanceof ApiError
                ? problem.message
                : 'Не удалось загрузить фото. Попробуй ещё раз.'
            continue
          }
        }
      }

      const queued = await queueDiaryPhoto(
        props.trip.id,
        entry.id,
        blob,
        photoId,
      )
      pendingPhotos.value = [...pendingPhotos.value, queued]
      syncLocalPhotoUrls()
    }
  } finally {
    isPhotoBusy.value = false
  }

  if (pendingPhotoCount.value > 0) void flush()
}

/** Добавить ответ сервера в сетку, не дожидаясь перечитывания дневника. */
function addServerPhoto(entry: TripDiaryEntry, photo: DiaryPhoto): void {
  const current = entry.photos ?? []
  if (current.some((item) => item.id === photo.id)) return

  entry.photos = [...current, photo].sort(
    (a, b) => a.position - b.position,
  )
}

/**
 * Убрать фото. Ожидающее отправки снимается с очереди; серверное без
 * связи скрывается и ставится в очередь удалений; онлайн — `DELETE` сразу.
 */
async function removePhoto(
  entry: TripDiaryEntry,
  photo: DisplayPhoto,
): Promise<void> {
  photoError.value = null

  if (photo.pending) {
    await removeQueuedDiaryPhoto(photo.id)
    pendingPhotos.value = pendingPhotos.value.filter(
      (item) => item.photoId !== photo.id,
    )
    syncLocalPhotoUrls()
    return
  }

  if (!offline.isOnline) {
    await rememberPhotoDelete(entry.id, photo.id)
    return
  }

  try {
    await deleteDiaryPhoto(props.trip.id, entry.id, photo.id)
    entry.photos = (entry.photos ?? []).filter((item) => item.id !== photo.id)
  } catch (problem) {
    if (isNetworkProblem(problem)) {
      await rememberPhotoDelete(entry.id, photo.id)
      return
    }

    photoError.value =
      problem instanceof ApiError
        ? problem.message
        : 'Не удалось убрать фото. Попробуй ещё раз.'
  }
}

/** Поставить удаление фото в очередь и спрятать его из сетки. */
async function rememberPhotoDelete(
  entryId: string,
  photoId: string,
): Promise<void> {
  pendingPhotoDeletes.value = await queueDiaryPhotoDelete(
    props.trip.id,
    entryId,
    photoId,
  )
}

/**
 * Удаление в два нажатия: первое спрашивает, второе удаляет.
 *
 * Дневник — единственная запись события, и отменить удаление негде;
 * поэтому здесь не «корзина», а простой вопрос перед исчезновением.
 */
async function removeEntry(entry: TripDiaryEntry): Promise<void> {
  if (confirmDeleteId.value !== entry.id) {
    confirmDeleteId.value = entry.id
    editingId.value = null
    return
  }

  confirmDeleteId.value = null
  const now = new Date().toISOString()

  await remember({
    id: entry.id,
    body: entry.body,
    createdAt: entry.createdAt,
    updatedAt: now,
    deletedAt: now,
    sharedWithTrip: entry.sharedWithTrip !== false,
  })

  // Фото удалённой записи больше не нужны: blob'ы на устройстве только
  // занимают место, а сервер снимет строки вместе с записью.
  await removeEntryPhotoQueue(props.trip.id, entry.id)
  pendingPhotos.value = pendingPhotos.value.filter(
    (item) => item.entryId !== entry.id,
  )
  pendingPhotoDeletes.value = pendingPhotoDeletes.value.filter(
    (item) => item.entryId !== entry.id,
  )
  syncLocalPhotoUrls()

  if (editingId.value === entry.id) cancelEdit()
  void flush()
}

// ───────────────────── фото новой записи и полный размер ─────────────────────

/**
 * Кнопка-иконка «Изображение» в панели редактора (06.12.2026).
 *
 * Пока запись не создана, фото копятся в памяти (`draftPhotos`), а не в
 * `diaryPhotoOutbox`: очередь отправила бы их раньше записи и получила 404.
 * Id записи выдаётся устройством заранее — `draftEntryId` рождается при
 * первом фото, — поэтому при отправке фото встают в очередь уже с готовым
 * `entryId` и уходят после sync записи.
 */
function pickComposePhotos(): void {
  photoError.value = null
  composePhotoInput.value?.click()
}

async function onComposePhotosPicked(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement
  const files = Array.from(input.files ?? [])
  input.value = ''
  if (files.length === 0) return

  photoError.value = null
  const room = 10 - draftPhotos.value.length
  if (room <= 0) {
    photoError.value = 'К записи уже 10 фото — больше добавить нельзя.'
    return
  }
  if (files.length > room) {
    photoError.value = `К записи влезает ещё ${room} — лишние фото не добавлены.`
  }

  for (const file of files.slice(0, room)) {
    let blob: Blob
    try {
      blob = await toSquarePhoto(file)
    } catch (problem) {
      photoError.value =
        problem instanceof Error
          ? problem.message
          : 'Не удалось подготовить фото. Попробуй другое.'
      continue
    }

    if (draftEntryId === null) draftEntryId = newDiaryEntryId()

    draftPhotos.value = [
      ...draftPhotos.value,
      {
        photoId: newDiaryPhotoId(),
        blob,
        url: URL.createObjectURL(blob),
      },
    ]
  }
}

/** Убрать фото из ещё не отправленной записи. */
function removeDraftPhoto(photo: DraftPhoto): void {
  URL.revokeObjectURL(photo.url)
  draftPhotos.value = draftPhotos.value.filter(
    (item) => item.photoId !== photo.photoId,
  )
}

/** Почистить фото неотправленной записи: уход со вкладки или смена похода. */
function clearDraftPhotos(): void {
  for (const photo of draftPhotos.value) URL.revokeObjectURL(photo.url)
  draftPhotos.value = []
  draftEntryId = null
}

/**
 * Фото при правке существующей записи уходят сразу к ней.
 *
 * Один скрытый input на компонент: правка открыта ровно для одной записи,
 * поэтому запоминаем, к какой именно, и после выбора отдаём её обычному
 * `onPhotosPicked` — онлайн это сразу `PUT`, офлайн та же очередь.
 */
function pickEditPhotos(entry: TripDiaryEntry): void {
  photoError.value = null
  editPhotoEntry = entry
  editPhotoInput.value?.click()
}

async function onEditPhotosPicked(event: Event): Promise<void> {
  const entry = editPhotoEntry
  editPhotoEntry = null
  if (entry) await onPhotosPicked(entry, event)
}

/** Открыть фото записи в полный размер. */
function openPhoto(url: string): void {
  lightboxSrc.value = url
}

// ───────────────────────────── вставки ─────────────────────────────

/** Время в том виде, как его пишут в дневнике: «14:35». */
function insertTime(): void {
  editor.value?.insertText(
    new Date().toLocaleTimeString('ru-RU', {
      hour: '2-digit',
      minute: '2-digit',
    }),
  )
}

/** Дата числами: «16.11.2026» — так её и пишут в бумажном дневнике. */
function insertDate(): void {
  editor.value?.insertText(
    new Date().toLocaleDateString('ru-RU', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    }),
  )
}

function insertDay(): void {
  // Считаем заново на момент нажатия: тик раз в минуту мог не успеть
  // переключить подпись ровно в полночь или в момент старта похода.
  const text = tripDayText(props.trip, new Date())
  if (text === null) return
  editor.value?.insertText(text)
}

// ─────────────────────────── разное ───────────────────────────

function bodyHtml(entry: TripDiaryEntry): string {
  return markdownToHtml(entry.body, mentionNames.value, mentionLinks.value)
}

function entryTime(iso: string): string {
  return new Date(iso).toLocaleTimeString('ru-RU', {
    hour: '2-digit',
    minute: '2-digit',
  })
}

function localDayKey(date: Date): string {
  return `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`
}

/** Ссылка на человека внутри записи — переход без перезагрузки приложения. */
function onEntryClick(event: MouseEvent): void {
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

/** Событие дневника: своё (другое устройство или вкладка) — перечитать. */
function onTripEvent(event: TripEvent): void {
  if (event.scope !== 'diary') return
  if (event.actorId !== auth.user?.id) return
  void reload()
}

/** Вернулись на вкладку — связь могла появиться, пока экран спал. */
function onVisibility(): void {
  if (document.visibilityState !== 'visible') return
  if (!offline.isOnline) return

  if (pendingTotal.value > 0) void flush()
  else void reload()
}

let unsubscribe: () => void = () => {}

/**
 * Часы кнопки дня: полночь меняет номер, старт похода — подпись.
 * Минуты хватает: и то и другое человек замечает на следующей записи,
 * а лишние перерисовки в ленте дневника не нужны.
 */
let dayClock: ReturnType<typeof setInterval> | undefined

onMounted(() => {
  void load().then(() => {
    if (offline.isOnline) void flush()
  })
  void loadParticipants()

  unsubscribe = subscribeTripEvents(props.trip.id, onTripEvent, 'diary')
  document.addEventListener('visibilitychange', onVisibility)

  dayClock = setInterval(() => {
    nowAt.value = new Date()
  }, 60_000)
})

onUnmounted(() => {
  unsubscribe()
  document.removeEventListener('visibilitychange', onVisibility)
  if (dayClock) clearInterval(dayClock)
  revokeLocalPhotoUrls()
  clearDraftPhotos()
  lightboxSrc.value = null
})

watch(
  () => props.trip.id,
  () => {
    cancelEdit()
    confirmDeleteId.value = null
    draft.value = ''
    pendingPhotos.value = []
    pendingPhotoDeletes.value = []
    revokeLocalPhotoUrls()
    clearDraftPhotos()
    lightboxSrc.value = null
    void load()
    void loadParticipants()
  },
)

watch(
  () => offline.isOnline,
  (online) => {
    if (online) void flush()
  },
)
</script>

<template>
  <section
    class="flex flex-col overflow-hidden rounded-2xl border border-border bg-surface"
    data-test="trip-diary"
  >
    <header class="flex flex-wrap items-start justify-between gap-2 border-b border-border px-4 py-3">
      <div class="flex flex-col gap-0.5">
        <h2 class="text-sm font-medium text-text">Дневник похода</h2>
        <p class="text-xs text-muted" data-test="diary-private-note">
          Личные записи: их видишь только ты. У каждого участника свой дневник.
        </p>
        <!--
          Счётчик альманаха (22.11.2026). Заказчик: «автор видит, сколько
          его записей войдёт». Чужих записей здесь нет и быть не может —
          дневник личный, — поэтому счётчик считается по своим же записям.
        -->
        <p class="text-xs text-muted" data-test="diary-almanac-count">
          В альманах войдёт {{ sharedCount }} {{ entriesWord(sharedCount) }}.
        </p>
      </div>

      <p v-if="syncStatus" class="text-xs text-muted" data-test="diary-sync-status">
        {{ syncStatus }}
      </p>
    </header>

    <p v-if="error" class="px-4 py-3 text-sm text-muted" data-test="diary-error">
      {{ error }}
    </p>

    <p v-if="isLoading" class="px-4 py-3 text-sm text-muted" data-test="diary-loading">
      Загружаем дневник…
    </p>

    <p
      v-else-if="entries.length === 0"
      class="px-4 py-10 text-center text-sm text-muted"
      data-test="diary-empty"
    >
      Пока пусто. Первая запись — как первая страница дневника: что видел,
      с кем шёл, о чём думал.
    </p>

    <div
      v-else
      ref="listEl"
      class="flex max-h-[60vh] min-h-[16rem] flex-col gap-3 overflow-y-auto px-4 py-4"
      data-test="diary-entries"
      @click="onEntryClick"
    >
      <template v-for="group in groups" :key="group.key">
        <!-- Разделитель дня: дата и, если поход уже идёт, номер дня похода -->
        <div class="flex items-center gap-2 text-xs text-muted" data-test="diary-day">
          <span class="h-px flex-1 bg-border" />
          <span>
            {{ group.dateText }}
            <template v-if="group.day !== null"> · День {{ group.day }}</template>
          </span>
          <span class="h-px flex-1 bg-border" />
        </div>

        <article
          v-for="entry in group.entries"
          :key="entry.id"
          class="ml-auto flex w-full max-w-[85%] flex-col items-end gap-1"
          data-test="diary-entry"
        >
          <div class="w-full rounded-2xl rounded-br-md border border-border bg-field px-3 py-2">
            <div v-if="editingId === entry.id" class="flex flex-col gap-2" data-test="diary-editor">
              <MarkdownEditor
                v-model="editDraft"
                :objects="false"
                :emoji="true"
                :participants="mentionOptions"
                :mentions="mentionNames"
                min-height="5rem"
                placeholder="Текст записи"
              />

              <!--
                «Изображение» при правке (06.12.2026): фото уходят сразу
                к этой записи — она уже есть на сервере.
              -->
              <div class="flex items-center gap-2">
                <button
                  type="button"
                  title="Изображение"
                  aria-label="Изображение"
                  class="cursor-pointer rounded-lg border border-border bg-field p-1.5 text-text transition-colors hover:border-primary hover:text-primary"
                  data-test="diary-edit-photo"
                  @click="pickEditPhotos(entry)"
                >
                  <span class="block h-4 w-4">
                    <SidebarIcon name="image" />
                  </span>
                </button>
                <span class="text-[11px] text-muted">
                  Фото добавятся сразу к записи.
                </span>
              </div>

              <div class="flex flex-wrap justify-end gap-2">
                <button
                  type="button"
                  class="cursor-pointer rounded-xl border border-border bg-surface px-3 py-1.5 text-xs text-text transition-colors hover:border-primary"
                  data-test="diary-edit-cancel"
                  @click="cancelEdit"
                >
                  Отмена
                </button>
                <button
                  type="button"
                  class="cursor-pointer rounded-xl bg-primary px-3 py-1.5 text-xs font-medium text-white transition-opacity disabled:cursor-not-allowed disabled:opacity-50"
                  :disabled="editDraft.trim().length === 0"
                  data-test="diary-edit-save"
                  @click="saveEdit(entry)"
                >
                  Сохранить
                </button>
              </div>
            </div>

            <div
              v-else
              class="diary-entry text-sm leading-relaxed text-text"
              data-test="diary-entry-body"
              v-html="bodyHtml(entry)"
            />

            <!--
              Сетка фото записи (06.12.2026): до 10, квадраты 400×400.
              Ожидающее отправки фото показывается сразу — по ObjectURL
              из IndexedDB, с подписью «ждёт отправки».
            -->
            <div
              v-if="displayPhotos(entry).length > 0"
              class="mt-2 grid grid-cols-3 gap-1"
              data-test="diary-photo-grid"
            >
              <div
                v-for="photo in displayPhotos(entry)"
                :key="photo.id"
                class="relative aspect-square overflow-hidden rounded-lg border border-border bg-field"
              >
                <!-- Клик по фото — модалка в полный размер (06.12.2026). -->
                <button
                  type="button"
                  class="block h-full w-full cursor-zoom-in"
                  aria-label="Открыть фото в полный размер"
                  title="Открыть в полный размер"
                  data-test="diary-photo-open"
                  @click="openPhoto(photo.url)"
                >
                  <img
                    :src="photo.url"
                    alt="Фото записи"
                    class="h-full w-full object-cover"
                    data-test="diary-photo"
                  />
                </button>

                <span
                  v-if="photo.pending"
                  class="absolute inset-x-0 bottom-0 bg-black/55 px-1 py-0.5 text-center text-[10px] text-white"
                  data-test="diary-photo-pending"
                >
                  ждёт отправки
                </span>

                <button
                  type="button"
                  class="absolute right-1 top-1 flex h-5 w-5 cursor-pointer items-center justify-center rounded-full bg-black/55 text-xs leading-none text-white transition-colors hover:bg-black/75"
                  aria-label="Убрать фото"
                  data-test="diary-photo-remove"
                  @click="removePhoto(entry, photo)"
                >
                  ×
                </button>
              </div>
            </div>

            <!--
              «Добавить фото»: input multiple, accept="image/*". На телефоне
              браузер сам предложит камеру или галерею — отдельной кнопки
              камеры не заводим.
            -->
            <label
              v-if="canAddPhotos(entry)"
              class="mt-2 inline-flex cursor-pointer items-center gap-1 text-[11px] text-muted underline transition-colors hover:text-primary"
              :class="{ 'pointer-events-none opacity-50': isPhotoBusy }"
            >
              <input
                type="file"
                multiple
                accept="image/*"
                class="hidden"
                data-test="diary-photo-input"
                @change="onPhotosPicked(entry, $event)"
              />
              {{ displayPhotos(entry).length === 0 ? 'Добавить фото' : 'Ещё фото' }}
            </label>
          </div>

          <div class="flex flex-wrap items-center gap-2 text-[11px] text-muted">
            <!--
              Пометка «можно в альманах» (22.11.2026). Живёт у записи,
              а не у дневника: человек решает отдельно по каждой строке.
              По умолчанию включена — это умолчание заказчика.
            -->
            <label class="flex cursor-pointer items-center gap-1">
              <input
                type="checkbox"
                class="h-3.5 w-3.5 cursor-pointer accent-[var(--theme-primary)]"
                :checked="entry.sharedWithTrip !== false"
                data-test="diary-shared"
                @change="toggleShared(entry)"
              />
              <span>в альманах</span>
            </label>

            <button
              v-if="editingId !== entry.id"
              type="button"
              class="cursor-pointer underline transition-colors hover:text-primary"
              data-test="diary-edit"
              @click="startEdit(entry)"
            >
              Править
            </button>

            <button
              type="button"
              class="cursor-pointer underline transition-colors hover:text-primary"
              data-test="diary-delete"
              @click="removeEntry(entry)"
            >
              {{ confirmDeleteId === entry.id ? 'Удалить?' : 'Удалить' }}
            </button>

            <span data-test="diary-entry-time">{{ entryTime(entry.createdAt) }}</span>
          </div>
        </article>
      </template>
    </div>

    <p v-if="photoError" class="px-4 pb-2 text-xs text-red-600" data-test="diary-photo-error">
      {{ photoError }}
    </p>

    <p v-if="syncError" class="px-4 pb-2 text-xs text-red-600" data-test="diary-sync-error">
      {{ syncError }}
    </p>

    <!--
      После возвращения дневник не пополняется (22.11.2026). Заказчик:
      «Дневник вообще для хранения полевых записей и доступ ему оставляем
      для редактирования созданных в походе записей. Записи после
      возвращения — это уже воспоминания и их будем создавать
      в Гостевая/Альманах». Сервер держит то же правило, а подсказка
      объясняет, куда идти, вместо кнопки, которая вернёт ошибку.
    -->
    <p
      v-if="isCompleted"
      class="border-t border-border px-4 py-3 text-xs text-muted"
      data-test="diary-completed-hint"
    >
      Поход завершён: дневник хранит полевые записи, их можно править.
      Новые воспоминания пишутся в «Гостевой» → «Альманах».
    </p>

    <form v-else class="flex flex-col gap-2 border-t border-border px-4 py-3" @submit.prevent="addEntry">
      <!--
        Кнопки вставок: текст ставится в курсор, а не в конец записи.
        До старта «День N» не выключен, а отсчитывает: «До старта 3 дня».
      -->
      <div class="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          class="cursor-pointer rounded-lg border border-border bg-field px-2 py-1 text-xs text-text transition-colors hover:border-primary hover:text-primary"
          data-test="diary-insert-time"
          @click="insertTime"
        >
          Время
        </button>

        <button
          type="button"
          class="cursor-pointer rounded-lg border border-border bg-field px-2 py-1 text-xs text-text transition-colors hover:border-primary hover:text-primary"
          data-test="diary-insert-date"
          @click="insertDate"
        >
          Дата
        </button>

        <button
          type="button"
          class="cursor-pointer rounded-lg border border-border bg-field px-2 py-1 text-xs text-text transition-colors hover:border-primary hover:text-primary disabled:cursor-not-allowed disabled:opacity-50"
          :disabled="dayText === null"
          :title="dayTitle"
          data-test="diary-insert-day"
          @click="insertDay"
        >
          {{ dayText ?? 'День похода' }}
        </button>

        <!--
          «Изображение» (06.12.2026): иконка, а не текст — рядом с «Время»,
          «Дата», «День». До 10 фото, multiple: на телефоне браузер сам
          предложит камеру или галерею.
        -->
        <button
          type="button"
          title="Изображение"
          aria-label="Изображение"
          class="cursor-pointer rounded-lg border border-border bg-field p-1 text-text transition-colors hover:border-primary hover:text-primary"
          data-test="diary-insert-image"
          @click="pickComposePhotos"
        >
          <span class="block h-4 w-4">
            <SidebarIcon name="image" />
          </span>
        </button>

        <input
          ref="composePhotoInput"
          type="file"
          multiple
          accept="image/*"
          class="hidden"
          data-test="diary-compose-photo-input"
          @change="onComposePhotosPicked"
        />
      </div>

      <!--
        Выбранные, но ещё не отправленные фото новой записи. Уйдут вместе
        с ней после sync; отправить их раньше нельзя — записи на сервере
        ещё нет.
      -->
      <div
        v-if="draftPhotos.length > 0"
        class="flex flex-wrap items-center gap-2"
        data-test="diary-draft-photos"
      >
        <div
          v-for="photo in draftPhotos"
          :key="photo.photoId"
          class="relative h-14 w-14 overflow-hidden rounded-lg border border-border bg-field"
        >
          <img
            :src="photo.url"
            alt="Фото к записи"
            class="h-full w-full object-cover"
            data-test="diary-draft-photo"
          />

          <button
            type="button"
            class="absolute right-0.5 top-0.5 flex h-5 w-5 cursor-pointer items-center justify-center rounded-full bg-black/55 text-xs leading-none text-white transition-colors hover:bg-black/75"
            aria-label="Убрать фото"
            data-test="diary-draft-photo-remove"
            @click="removeDraftPhoto(photo)"
          >
            ×
          </button>
        </div>

        <span class="text-[11px] text-muted">
          {{ draftPhotos.length }} из 10 — уйдут с записью.
        </span>
      </div>

      <MarkdownEditor
        ref="editor"
        v-model="draft"
        :objects="false"
        :emoji="true"
        :participants="mentionOptions"
        :mentions="mentionNames"
        min-height="6rem"
        placeholder="Что запомнилось? Время, дата, день похода и участник вставляются кнопками."
      />

      <button
        type="submit"
        class="self-end cursor-pointer rounded-xl bg-primary px-4 py-2 text-sm font-medium text-white transition-opacity disabled:cursor-not-allowed disabled:opacity-50"
        :disabled="draft.trim().length === 0"
        data-test="diary-send"
      >
        Записать
      </button>
    </form>

    <!-- Скрытый input для «Изображения» при правке: одна запись за раз. -->
    <input
      ref="editPhotoInput"
      type="file"
      multiple
      accept="image/*"
      class="hidden"
      data-test="diary-edit-photo-input"
      @change="onEditPhotosPicked"
    />

    <PhotoLightbox
      v-if="lightboxSrc"
      :src="lightboxSrc"
      alt="Фото записи"
      @close="lightboxSrc = null"
    />
  </section>
</template>

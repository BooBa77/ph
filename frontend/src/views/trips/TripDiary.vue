<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'

import { getTripDiary, uploadDiaryPhoto } from '@/api/diary'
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
  readDiaryPhotoQueue,
  removeEntryPhotoQueue,
  removeQueuedDiaryPhoto,
  type PendingDiaryPhoto,
} from '@/offline/diaryPhotoOutbox'
import { useAuthStore } from '@/stores/auth'
import { useOfflineStore } from '@/stores/offline'
import type { TripDiaryEntry } from '@/types/diary'
import type { Trip, TripParticipant } from '@/types/trips'
import {
  diaryPhotoUrl,
  markdownToHtml,
  parseDiaryPhotoUrl,
  userToken,
  type PhotoPreviews,
} from '@/utils/markdown'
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
 * не должен знать про DOM.
 *
 * С 07.12.2026 фото — часть текста записи: в тексте стоит итоговый адрес
 * файла, а пока файла нет, на его месте рисуется превью из этой карты
 * (`photoPreviews` ниже) и подпись «ждёт отправки».
 */
const pendingPhotos = ref<PendingDiaryPhoto[]>([])
const localPhotoUrls = ref<Map<string, string>>(new Map())
const photoError = ref<string | null>(null)
const isPhotoBusy = ref(false)

/**
 * Превью фото, вставленных в ещё не сохранённый текст (07.12.2026).
 *
 * Фото встаёт в редактор сразу, до публикации: в тексте при этом уже
 * лежит итоговый URL файла, а видно пока локальный blob. Карта живёт до
 * сохранения записи — после него блок рисуется по серверному адресу.
 */
const draftPreviews = ref<PhotoPreviews>({})

/**
 * Фото, вставленные в текущий черновик: по ним понимаем, какие так и
 * не попали в текст и должны быть убраны с сервера при сохранении.
 */
const composePhotoIds = ref<string[]>([])

const composePhotoInput = ref<HTMLInputElement | null>(null)

/** Запись, к которой добавляется фото при правке. */
let editPhotoEntryId: string | null = null

/** Id записи для фото новой записи: устройство выдаёт его заранее. */
let draftEntryId: string | null = null

/** Открытое в полный размер фото записи (06.12.2026). */
const lightboxSrc = ref<string | null>(null)

/** Скрытый input «Изображение» при правке существующей записи. */
const editPhotoInput = ref<HTMLInputElement | null>(null)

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
const editEditor = ref<InstanceType<typeof MarkdownEditor> | null>(null)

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

/** Фото, ждущие отправки: их blob'ы лежат в IndexedDB. */
const pendingPhotoCount = computed(() => pendingPhotos.value.length)

/** Что ещё не на сервере — записи и фото вместе. */
const pendingTotal = computed(() => pendingCount.value + pendingPhotoCount.value)

/**
 * Превью фото для текста: id → локальный blob и «ждёт отправки».
 *
 * Черновик главнее очереди: только что вставленное фото уже нарисовано
 * в редакторе, и перерисовка не должна отобрать у него превью.
 */
const photoPreviews = computed<PhotoPreviews>(() => {
  const previews: PhotoPreviews = {}

  for (const photo of pendingPhotos.value) {
    const src = localPhotoUrls.value.get(photo.photoId)
    if (src) previews[photo.photoId] = { src, pending: true }
  }

  return { ...previews, ...draftPreviews.value }
})

/** Id фото в тексте: только свои файлы. */
function photoIdsIn(text: string): string[] {
  const ids: string[] = []

  for (const match of text.matchAll(/!\[[^\]]*\]\(([^)\s]+)\)/g)) {
    const parsed = parseDiaryPhotoUrl(match[1] as string)
    if (parsed) ids.push(parsed.photoId)
  }

  return ids
}

/**
 * Сколько фото у меня в этом походе по всем записям.
 *
 * Лимит заказчика — **10 на участника похода**, а не на запись. Считаем
 * уже сохранённые записи, правку, текущий черновик и очередь: иначе
 * одиннадцатое фото ушло бы на сервер и вернулось отказом.
 */
const usedPhotoCount = computed(() => {
  const ids = new Set<string>()

  for (const entry of entries.value) {
    for (const id of photoIdsIn(entry.body)) ids.add(id)
  }
  for (const id of photoIdsIn(draft.value)) ids.add(id)
  for (const id of photoIdsIn(editDraft.value)) ids.add(id)
  for (const photo of pendingPhotos.value) ids.add(photo.photoId)

  return ids.size
})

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

  const [outbox, photos] = await Promise.all([
    readDiaryOutbox(props.trip.id),
    readDiaryPhotoQueue(props.trip.id),
  ])
  pending.value = outbox
  pendingPhotos.value = photos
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
    const [remote, outbox, photos] = await Promise.all([
      getTripDiary(props.trip.id),
      readDiaryOutbox(props.trip.id),
      readDiaryPhotoQueue(props.trip.id),
    ])

    pending.value = outbox
    pendingPhotos.value = photos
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
 *
 * **Сначала фото, потом записи** (07.12.2026). Фото больше не требует
 * существующей записи: оно загружается на уровне похода и привязывается
 * при сохранении текста. Поэтому запись можно отправлять уже с адресами
 * файлов, которые точно есть на сервере, — иначе в дневнике и Альманахе
 * на секунду, а при обрыве навсегда осталась бы битая картинка.
 */
async function flush(): Promise<void> {
  const hasEntries = pending.value.length > 0
  const hasPhotos = pendingPhotoCount.value > 0

  if (!offline.isOnline || (!hasEntries && !hasPhotos) || isSending.value) return

  isSending.value = true
  syncError.value = null
  let sent = false

  try {
    if (hasPhotos) {
      isPhotoBusy.value = true
      const queuedIds = pendingPhotos.value.map((photo) => photo.photoId)
      try {
        const photoResult = await pushDiaryPhotoOutbox(props.trip.id)
        if (photoResult) {
          sent = true
          // Фото уехало: в черновике и правке снимаем подпись «ждёт
          // отправки» — сам текст не меняется, адрес в нём уже итоговый.
          for (const photoId of queuedIds) {
            editor.value?.markPhotoUploaded(photoId)
            editEditor.value?.markPhotoUploaded(photoId)
          }
          await reload()
        }
      } finally {
        isPhotoBusy.value = false
      }
    }

    if (hasEntries) {
      const result = await pushDiaryOutbox(props.trip.id)
      if (result) {
        pending.value = result.pending
        entries.value = mergeDiaryEntries(result.entries, result.pending)
      }
      sent = true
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
   * Фото новой записи (07.12.2026). Вставляя фото, мы уже загрузили его
   * на уровне похода (или положили blob в очередь), а id записи выдали
   * заранее — поэтому в тексте лежат итоговые адреса, и запись уходит
   * как обычный текст. Здесь остаётся только убрать фото, которые
   * человек вставил и стёр: в тексте их нет, значит и на сервере не надо.
   */
  const entryId = draftEntryId ?? newDiaryEntryId()
  const kept = new Set(photoIdsIn(body))

  for (const photoId of composePhotoIds.value) {
    if (kept.has(photoId)) continue
    await queueDiaryPhotoDelete(props.trip.id, photoId)
    await removeQueuedDiaryPhoto(photoId)
  }

  composePhotoIds.value = []
  draftEntryId = null
  // Предупреждение «лишние фото не добавлены» относилось к выбору —
  // после отправки оно уже не актуально и не должно висеть над лентой.
  photoError.value = null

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

  clearDraftPreviews()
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

  /**
   * Фото, убранные из текста при правке (07.12.2026).
   *
   * Сервер тоже сверяет текст и удаляет выпавшие фото при сохранении,
   * но делаем это и здесь: удаление идёт сразу, не дожидаясь sync, и
   * офлайн-очередь не тащит за собой брошенный файл.
   */
  const kept = new Set(photoIdsIn(body))
  for (const photoId of photoIdsIn(entry.body)) {
    if (kept.has(photoId)) continue
    await queueDiaryPhotoDelete(props.trip.id, photoId)
  }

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

// ───────────────────────────── фото в тексте ─────────────────────────────

/**
 * Загрузить выбранные фото и вставить их в текст (07.12.2026).
 *
 * Заказчик: фото — **часть текста записи**, кнопка «Изображение» вставляет
 * его в место курсора, «как дата», отдельным блоком на всю ширину, и видно
 * это **сразу, до публикации**. Поэтому порядок такой:
 *
 * 1. файл режется до квадрата 400×400 здесь же, чтобы по сети не ехал
 *    полноразмер (`utils/photo.ts`);
 * 2. фото уходит на сервер **без требования существующей записи** —
 *    запись может быть ещё черновиком, id её известен заранее;
 * 3. в текст вставляется блок с итоговым адресом файла и локальным
 *    превью: вид блока тот же, что при чтении, а адрес не придётся
 *    переписывать после загрузки.
 *
 * Без связи blob ложится в IndexedDB и в блоке появляется «ждёт отправки»;
 * после связи фото уедет, а подпись снимет `flush`. Повторная отправка
 * безопасна: сервер знает клиентский `photoId`.
 */
async function addPhotosToText(
  entryId: string,
  editorRef: typeof editor,
  files: File[],
  isCompose = false,
): Promise<void> {
  photoError.value = null

  const room = 10 - usedPhotoCount.value
  if (room <= 0) {
    photoError.value = 'У вас уже 10 фото в этом походе — больше добавить нельзя.'
    return
  }
  if (files.length > room) {
    photoError.value = `Влезает ещё ${room} — лишние фото не добавлены.`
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
      let url = diaryPhotoUrl(props.trip.id, entryId, photoId)
      let pending = true

      if (offline.isOnline) {
        try {
          const photo = await uploadDiaryPhoto(props.trip.id, entryId, photoId, blob)
          url = photo.url
          pending = false
        } catch (problem) {
          // Ответ сервера (400/403) — не очередь: фото действительно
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

      try {
        if (pending) {
          const queued = await queueDiaryPhoto(props.trip.id, entryId, blob, photoId)
          pendingPhotos.value = [...pendingPhotos.value, queued]
          syncLocalPhotoUrls()
        }
      } catch {
        photoError.value =
          'Не удалось сохранить фото на устройстве — в текст оно не попало.'
        continue
      }

      const previewSrc = URL.createObjectURL(blob)
      draftPreviews.value = {
        ...draftPreviews.value,
        [photoId]: { src: previewSrc, pending },
      }

      if (isCompose) composePhotoIds.value.push(photoId)

      editorRef.value?.insertImage(url, previewSrc, pending)
    }
  } finally {
    isPhotoBusy.value = false
  }

  if (pendingPhotoCount.value > 0) void flush()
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
  // занимают место, а сервер снимет строки фото вместе с записью.
  await removeEntryPhotoQueue(props.trip.id, entry.id)
  pendingPhotos.value = pendingPhotos.value.filter(
    (item) => item.entryId !== entry.id,
  )
  syncLocalPhotoUrls()

  if (editingId.value === entry.id) cancelEdit()
  void flush()
}

// ───────────────────── выбор фото и полный размер ─────────────────────

/** Кнопка-иконка «Изображение» у новой записи (07.12.2026). */
function pickComposePhotos(): void {
  photoError.value = null
  composePhotoInput.value?.click()
}

async function onComposePhotosPicked(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement
  const files = Array.from(input.files ?? [])

  // input чистим сразу: иначе повторный выбор того же файла не вызовет
  // change и кнопка «Изображение» перестанет работать.
  input.value = ''
  if (files.length === 0) return

  // Id записи известен заранее: устройство выдаёт его до публикации,
  // поэтому адрес файла и привязка при сохранении сойдутся.
  if (draftEntryId === null) draftEntryId = newDiaryEntryId()

  await addPhotosToText(draftEntryId, editor, files, true)
}

/** Почистить превью неотправленной записи: уход со вкладки или смена похода. */
function clearDraftPreviews(): void {
  for (const preview of Object.values(draftPreviews.value)) {
    URL.revokeObjectURL(preview.src)
  }
  draftPreviews.value = {}
}

/**
 * Фото при правке существующей записи (07.12.2026).
 *
 * Один скрытый input на компонент: правка открыта ровно для одной записи,
 * поэтому запоминаем её id, а после выбора вставляем блок в редактор
 * правки — тем же путём, что и в новой записи.
 */
function pickEditPhotos(entry: TripDiaryEntry): void {
  photoError.value = null
  editPhotoEntryId = entry.id
  editPhotoInput.value?.click()
}

async function onEditPhotosPicked(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement
  const files = Array.from(input.files ?? [])
  input.value = ''

  const entryId = editPhotoEntryId
  editPhotoEntryId = null
  if (files.length === 0 || entryId === null) return

  await addPhotosToText(entryId, editEditor, files)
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
  return markdownToHtml(entry.body, mentionNames.value, mentionLinks.value, {
    // Фото, которое ещё ждёт отправки, показываем превью из IndexedDB:
    // серверного файла в этот момент нет.
    previews: photoPreviews.value,
  })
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

  // Фото в тексте записи (07.12.2026): клик открывает его в полный размер,
  // как раньше сетку. Ссылка на человека остаётся ссылкой.
  const photo = target.closest('img[data-photo-img]')
  if (photo) {
    const src = photo.getAttribute('src')
    if (src) openPhoto(src)
    return
  }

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
  clearDraftPreviews()
  lightboxSrc.value = null
})

watch(
  () => props.trip.id,
  () => {
    cancelEdit()
    confirmDeleteId.value = null
    draft.value = ''
    pendingPhotos.value = []
    revokeLocalPhotoUrls()
    clearDraftPreviews()
    composePhotoIds.value = []
    draftEntryId = null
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
                ref="editEditor"
                v-model="editDraft"
                :objects="false"
                :emoji="true"
                :participants="mentionOptions"
                :mentions="mentionNames"
                :photo-previews="photoPreviews"
                min-height="5rem"
                placeholder="Текст записи"
              />

              <!--
                «Изображение» при правке (07.12.2026): фото встаёт в текст
                на место курсора, а к записи привяжется при сохранении.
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
                  Фото встанет в текст на место курсора.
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
          «Изображение» (07.12.2026): иконка, а не текст — рядом с «Время»,
          «Дата», «День». Фото встаёт в текст на место курсора блоком
          на всю ширину, как иллюстрация в книге. До 10 фото на участника
          похода; multiple: на телефоне браузер сам предложит камеру
          или галерею.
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

      <MarkdownEditor
        ref="editor"
        v-model="draft"
        :objects="false"
        :emoji="true"
        :participants="mentionOptions"
        :mentions="mentionNames"
        :photo-previews="photoPreviews"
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

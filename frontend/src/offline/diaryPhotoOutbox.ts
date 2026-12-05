import { deleteDiaryPhoto, uploadDiaryPhoto } from '@/api/diary'
import {
  deleteOfflineState,
  readOfflineState,
  writeOfflineState,
} from '@/offline/cache'
import { getAllRecords, STATE_STORE } from '@/offline/indexedDb'

/**
 * Офлайн-очередь фото дневника (06.12.2026).
 *
 * Заказчик: «Дневник работает офлайн: фото, добавленное без сети, лежит
 * в IndexedDB и уходит при появлении связи; в ленте видно превью
 * и „ждёт отправки“. Онлайн — сразу PUT».
 *
 * Устройство повторяет очередь записей (`diaryOutbox.ts`), но у фото
 * другая единица: не «состояние записи», а **blob + пара id**. Поэтому:
 *
 * - **одна запись в `state` на фото**, ключ `diaryPhoto:<photoId>`;
 *   blob лежит прямо в IndexedDB, без base64 и localStorage;
 * - **очередь удалений отдельным ключом** `diaryPhotoDeletes:<tripId>` —
 *   фото могло уже уехать на сервер, и удалять его нужно там, а не только
 *   на устройстве;
 * - **повторная отправка идемпотентна**: сервер знает клиентский `photoId`
 *   и на повтор отвечает той же строкой; удаление на повтор — 204.
 *
 * Версия базы не меняется: используется уже существующее хранилище `state`.
 */

export const PHOTO_QUEUE_PREFIX = 'diaryPhoto:'
export const PHOTO_DELETES_PREFIX = 'diaryPhotoDeletes:'

/** Фото, ждущее отправки: blob уже обрезан до квадрата 400×400 JPEG. */
export interface PendingDiaryPhoto {
  photoId: string
  tripId: string
  entryId: string
  blob: Blob
  createdAt: string
}

/** Удаление фото, которое нужно повторить на сервере. */
export interface PendingPhotoDelete {
  photoId: string
  entryId: string
}

/** Ключ очереди фото. */
export function diaryPhotoKey(photoId: string): string {
  return `${PHOTO_QUEUE_PREFIX}${photoId}`
}

/** Ключ очереди удалений похода. */
export function diaryPhotoDeletesKey(tripId: string): string {
  return `${PHOTO_DELETES_PREFIX}${tripId}`
}

/** UUID для нового фото — как у записи дневника. */
export function newDiaryPhotoId(): string {
  const cryptoApi = globalThis.crypto
  if (cryptoApi && typeof cryptoApi.randomUUID === 'function') {
    return cryptoApi.randomUUID()
  }

  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (letter) => {
    const random = Math.floor(Math.random() * 16)
    const value = letter === 'x' ? random : (random & 0x3) | 0x8
    return value.toString(16)
  })
}

/**
 * Положить фото в очередь и вернуть его запись.
 *
 * `createdAt` нужен для порядка отправки: сервер выдаёт слот по мере
 * прихода, и фото должны вставать в том порядке, в каком их выбрали.
 */
export async function queueDiaryPhoto(
  tripId: string,
  entryId: string,
  blob: Blob,
  photoId: string = newDiaryPhotoId(),
): Promise<PendingDiaryPhoto> {
  const record: PendingDiaryPhoto = {
    photoId,
    tripId,
    entryId,
    blob,
    createdAt: new Date().toISOString(),
  }

  await writeOfflineState(diaryPhotoKey(photoId), record)
  return record
}

/** Прочитать все ждущие фото похода, в порядке добавления. */
export async function readDiaryPhotoQueue(
  tripId: string,
): Promise<PendingDiaryPhoto[]> {
  const records = await getAllRecords<{ key?: unknown; value?: unknown }>(
    STATE_STORE,
  )

  const result: PendingDiaryPhoto[] = []
  for (const record of records) {
    if (typeof record.key !== 'string') continue
    if (!record.key.startsWith(PHOTO_QUEUE_PREFIX)) continue

    const value = record.value
    if (!isPendingPhoto(value)) continue
    if (value.tripId !== tripId) continue

    result.push(value)
  }

  return result.sort((a, b) => a.createdAt.localeCompare(b.createdAt))
}

/** Убрать одну запись очереди (после успешной отправки или удаления). */
export async function removeQueuedDiaryPhoto(photoId: string): Promise<void> {
  await deleteOfflineState(diaryPhotoKey(photoId))
}

/** Прочитать очередь удалений похода. */
export async function readDiaryPhotoDeletes(
  tripId: string,
): Promise<PendingPhotoDelete[]> {
  const raw = await readOfflineState<unknown>(diaryPhotoDeletesKey(tripId))
  if (!Array.isArray(raw)) return []

  return raw.filter(isPendingDelete)
}

/** Поставить удаление в очередь; уже стоящее заменить нельзя — оно одно. */
export async function queueDiaryPhotoDelete(
  tripId: string,
  entryId: string,
  photoId: string,
): Promise<PendingPhotoDelete[]> {
  // Если фото ещё не уехало, достаточно снять его с отправки. Удаление
  // всё равно ставим: сервер на повтор отвечает 204, а фото могло успеть
  // уйти, пока очередь читалась. Вреда нет, страховка бесплатная.
  await removeQueuedDiaryPhoto(photoId)

  const current = await readDiaryPhotoDeletes(tripId)
  const next = current.filter((item) => item.photoId !== photoId)
  next.push({ entryId, photoId })
  await writeOfflineState(diaryPhotoDeletesKey(tripId), next)

  return next
}

/** Убрать одно удаление из очереди (сервер принял). */
export async function removeQueuedDiaryPhotoDelete(
  tripId: string,
  photoId: string,
): Promise<void> {
  const current = await readDiaryPhotoDeletes(tripId)
  const next = current.filter((item) => item.photoId !== photoId)

  if (next.length === 0) {
    await deleteOfflineState(diaryPhotoDeletesKey(tripId))
    return
  }

  await writeOfflineState(diaryPhotoDeletesKey(tripId), next)
}

/**
 * Убрать всё, что относится к удалённой записи.
 *
 * Человек удалил запись — её фото и отложенные удаления больше не нужны:
 * сервер снимет строки вместе с записью, а blob на устройстве только
 * занимает место.
 */
export async function removeEntryPhotoQueue(
  tripId: string,
  entryId: string,
): Promise<void> {
  const records = await getAllRecords<{ key?: unknown; value?: unknown }>(
    STATE_STORE,
  )

  for (const record of records) {
    if (typeof record.key !== 'string') continue
    if (!record.key.startsWith(PHOTO_QUEUE_PREFIX)) continue

    const value = record.value
    if (!isPendingPhoto(value)) continue
    if (value.tripId !== tripId || value.entryId !== entryId) continue

    await deleteOfflineState(record.key)
  }

  const deletes = await readDiaryPhotoDeletes(tripId)
  const next = deletes.filter((item) => item.entryId !== entryId)

  if (next.length === 0) {
    await deleteOfflineState(diaryPhotoDeletesKey(tripId))
    return
  }

  await writeOfflineState(diaryPhotoDeletesKey(tripId), next)
}

/**
 * Отправить очередь похода: сначала фото, потом отложенные удаления.
 *
 * Именно в таком порядке: если человек добавил фото и сразу убрал его
 * без связи, в очереди останется только удаление (фото снимается при
 * постановке), но если оно уже уехало — удаление придёт после загрузки.
 *
 * `null` — отправлять нечего.
 */
export async function pushDiaryPhotoOutbox(tripId: string): Promise<{
  uploaded: number
  deleted: number
  pending: number
} | null> {
  const queue = await readDiaryPhotoQueue(tripId)
  const deletes = await readDiaryPhotoDeletes(tripId)

  if (queue.length === 0 && deletes.length === 0) return null

  let uploaded = 0
  for (const photo of queue) {
    await uploadDiaryPhoto(tripId, photo.entryId, photo.photoId, photo.blob)
    await removeQueuedDiaryPhoto(photo.photoId)
    uploaded += 1
  }

  let deleted = 0
  for (const item of deletes) {
    await deleteDiaryPhoto(tripId, item.entryId, item.photoId)
    await removeQueuedDiaryPhotoDelete(tripId, item.photoId)
    deleted += 1
  }

  const pending =
    (await readDiaryPhotoQueue(tripId)).length +
    (await readDiaryPhotoDeletes(tripId)).length

  return { uploaded, deleted, pending }
}

/**
 * Отправить все очереди фото на устройстве.
 *
 * Ошибка одного похода не мешает остальным; вызывается по `online`
 * в `App.vue`, при открытии дневника и после синхронизации записей.
 */
export async function flushDiaryPhotoOutboxes(): Promise<number> {
  const records = await getAllRecords<{ key?: unknown }>(STATE_STORE)
  const tripIds = new Set<string>()

  for (const record of records) {
    if (typeof record.key !== 'string') continue

    if (record.key.startsWith(PHOTO_DELETES_PREFIX)) {
      tripIds.add(record.key.slice(PHOTO_DELETES_PREFIX.length))
      continue
    }

    if (!record.key.startsWith(PHOTO_QUEUE_PREFIX)) continue
    const value = (record as { value?: unknown }).value
    if (isPendingPhoto(value)) tripIds.add(value.tripId)
  }

  let sentTrips = 0
  for (const tripId of tripIds) {
    try {
      if ((await pushDiaryPhotoOutbox(tripId)) !== null) sentTrips += 1
    } catch {
      // Связи нет или сервер отказал: фото осталось в очереди.
    }
  }

  return sentTrips
}

function isPendingPhoto(value: unknown): value is PendingDiaryPhoto {
  if (typeof value !== 'object' || value === null) return false

  const photo = value as Partial<PendingDiaryPhoto>
  return (
    typeof photo.photoId === 'string' &&
    typeof photo.tripId === 'string' &&
    typeof photo.entryId === 'string' &&
    typeof photo.createdAt === 'string' &&
    photo.blob instanceof Blob
  )
}

function isPendingDelete(value: unknown): value is PendingPhotoDelete {
  if (typeof value !== 'object' || value === null) return false

  const item = value as Partial<PendingPhotoDelete>
  return typeof item.photoId === 'string' && typeof item.entryId === 'string'
}

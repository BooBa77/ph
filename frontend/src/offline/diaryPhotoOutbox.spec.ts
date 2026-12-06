import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  diaryPhotoDeletesKey,
  diaryPhotoKey,
  flushDiaryPhotoOutboxes,
  newDiaryPhotoId,
  pushDiaryPhotoOutbox,
  queueDiaryPhoto,
  queueDiaryPhotoDelete,
  readDiaryPhotoDeletes,
  readDiaryPhotoQueue,
  removeEntryPhotoQueue,
} from '@/offline/diaryPhotoOutbox'

/**
 * Очередь фото дневника (06.12.2026).
 *
 * Проверяем то, ради чего она заведена: фото, добавленное без связи,
 * остаётся на устройстве, уходит при появлении связи, и удаление не
 * теряется, даже если фото уже успело уехать. IndexedDB подменяется
 * картой — как в `diaryOutbox.spec.ts`: в jsdom настоящей базы нет.
 */
const mocks = vi.hoisted(() => ({
  uploadDiaryPhoto: vi.fn(),
  deleteDiaryPhoto: vi.fn(),
  state: new Map<string, unknown>(),
}))

vi.mock('@/api/diary', () => ({
  uploadDiaryPhoto: mocks.uploadDiaryPhoto,
  deleteDiaryPhoto: mocks.deleteDiaryPhoto,
}))

vi.mock('@/offline/indexedDb', () => ({
  RESPONSES_STORE: 'responses',
  STATE_STORE: 'state',
  getRecord: async (store: string, key: string) => {
    if (store !== 'state') return null
    return mocks.state.get(key) ?? null
  },
  putRecord: async (store: string, value: Record<string, unknown>) => {
    if (store !== 'state') return false
    mocks.state.set(String(value.key), value)
    return true
  },
  deleteRecord: async (store: string, key: string) => {
    if (store !== 'state') return
    mocks.state.delete(key)
  },
  getAllRecords: async (store: string) =>
    store === 'state' ? [...mocks.state.values()] : [],
  deleteByIndex: async () => undefined,
  clearStore: async () => undefined,
}))

const TRIP = '1674'
const ENTRY = '4c1f3a84-1111-4111-8111-111111111111'

function blob(text = 'photo'): Blob {
  return new Blob([text], { type: 'image/jpeg' })
}

beforeEach(() => {
  mocks.state.clear()
  mocks.uploadDiaryPhoto.mockReset()
  mocks.deleteDiaryPhoto.mockReset()
  mocks.uploadDiaryPhoto.mockResolvedValue({
    id: 'photo-1',
    url: '/photo.webp',
    position: 0,
  })
  mocks.deleteDiaryPhoto.mockResolvedValue(undefined)
})

describe('очередь фото дневника', () => {
  it('кладёт blob в IndexedDB и читает только свой поход', async () => {
    const first = await queueDiaryPhoto(TRIP, ENTRY, blob('one'), 'photo-1')
    await queueDiaryPhoto('999', ENTRY, blob('two'), 'photo-2')

    const queue = await readDiaryPhotoQueue(TRIP)

    expect(queue).toHaveLength(1)
    expect(queue[0]).toMatchObject({
      photoId: 'photo-1',
      tripId: TRIP,
      entryId: ENTRY,
    })
    expect(queue[0]?.blob).toBe(first.blob)
  })

  it('удаление снимает ещё не отправленное фото с очереди', async () => {
    await queueDiaryPhoto(TRIP, ENTRY, blob(), 'photo-1')
    await queueDiaryPhotoDelete(TRIP, 'photo-1')

    expect(await readDiaryPhotoQueue(TRIP)).toEqual([])
    expect(await readDiaryPhotoDeletes(TRIP)).toEqual([{ photoId: 'photo-1' }])
    // Ключ отправки и ключ удалений ведут себя по-разному.
    expect(mocks.state.has(diaryPhotoKey('photo-1'))).toBe(false)
    expect(mocks.state.has(diaryPhotoDeletesKey(TRIP))).toBe(true)
  })

  it('отправляет сначала фото, потом удаления, и чистит очередь', async () => {
    await queueDiaryPhoto(TRIP, ENTRY, blob(), 'photo-1')
    await queueDiaryPhoto(TRIP, ENTRY, blob(), 'photo-2')
    await queueDiaryPhotoDelete(TRIP, 'photo-3')

    const result = await pushDiaryPhotoOutbox(TRIP)

    expect(result).toEqual({ uploaded: 2, deleted: 1, pending: 0 })
    expect(mocks.uploadDiaryPhoto).toHaveBeenCalledTimes(2)
    expect(mocks.deleteDiaryPhoto).toHaveBeenCalledWith(TRIP, 'photo-3')
    expect(await readDiaryPhotoQueue(TRIP)).toEqual([])
    expect(await readDiaryPhotoDeletes(TRIP)).toEqual([])
  })

  it('пустая очередь не ходит на сервер', async () => {
    await expect(pushDiaryPhotoOutbox(TRIP)).resolves.toBeNull()
    expect(mocks.uploadDiaryPhoto).not.toHaveBeenCalled()
  })

  it('после отказа сервера фото остаётся в очереди', async () => {
    await queueDiaryPhoto(TRIP, ENTRY, blob(), 'photo-1')
    mocks.uploadDiaryPhoto.mockRejectedValueOnce(new Error('offline'))

    await expect(pushDiaryPhotoOutbox(TRIP)).rejects.toThrow('offline')
    expect(await readDiaryPhotoQueue(TRIP)).toHaveLength(1)
  })

  it('удаление записи убирает её фото', async () => {
    await queueDiaryPhoto(TRIP, ENTRY, blob(), 'photo-1')
    await queueDiaryPhoto(TRIP, 'other-entry', blob(), 'photo-2')
    await queueDiaryPhotoDelete(TRIP, 'photo-3')

    await removeEntryPhotoQueue(TRIP, ENTRY)

    expect((await readDiaryPhotoQueue(TRIP)).map((item) => item.photoId)).toEqual([
      'photo-2',
    ])
    // Отложенные удаления не трогаем: они адресуются фото, а не записи,
    // и повтор безопасен.
    expect(await readDiaryPhotoDeletes(TRIP)).toEqual([{ photoId: 'photo-3' }])
  })

  it('отправляет очереди всех походов', async () => {
    await queueDiaryPhoto(TRIP, ENTRY, blob(), 'photo-1')
    await queueDiaryPhoto('999', ENTRY, blob(), 'photo-2')

    await expect(flushDiaryPhotoOutboxes()).resolves.toBe(2)
    expect(mocks.uploadDiaryPhoto).toHaveBeenCalledTimes(2)
  })

  it('новый id — UUID', () => {
    expect(newDiaryPhotoId()).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    )
  })
})

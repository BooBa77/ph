import { apiFetch } from '@/api/client'
import type {
  AlmanacEntryPlace,
  AlmanacPhoto,
  DiaryPhoto,
  DiarySyncEntry,
  TripAlmanac,
  TripDiary,
  TripImpressions,
} from '@/types/diary'

/**
 * Дневник похода: личные записи (16.11.2026) и альманах (22.11.2026).
 *
 * Три ручки, как и на сервере:
 *
 * - `getTripDiary` — мои записи; в офлайне `apiFetch` отдаст сохранённую
 *   копию, если поход прогревали;
 * - `syncTripDiary` — пачка изменений с устройства. Ответ — дневник
 *   целиком, чтобы после отправки не собирать правду из двух источников;
 * - `getTripAlmanac` — общий текст из помеченных записей. Только после
 *   завершения похода: до него сервер отвечает `409`, и иконке альманаха
 *   на вкладке нечего показывать.
 *
 * Офлайн-запись через `syncTripDiary` не уходит: `apiFetch` бросает
 * `OfflineError` на любую мутацию без связи. Именно это и ловит очередь
 * (`offline/diaryOutbox.ts`) — запись остаётся на устройстве до появления
 * сети.
 */
export function getTripDiary(tripId: string): Promise<TripDiary> {
  return apiFetch<TripDiary>(`/trips/${tripId}/diary`)
}

export function syncTripDiary(
  tripId: string,
  entries: DiarySyncEntry[],
): Promise<TripDiary> {
  return apiFetch<TripDiary>(`/trips/${tripId}/diary/sync`, {
    method: 'POST',
    body: JSON.stringify({ entries }),
  })
}

/**
 * Альманах похода: записи дневников с пометкой и воспоминания участников.
 *
 * В кеш не кладётся: это общий текст, который меняется, когда кто-то
 * снимает пометку, и показывать вчерашнюю сборку значило бы врать.
 * Офлайн — ошибка связи, а не молчаливая пустота.
 */
export function getTripAlmanac(tripId: string): Promise<TripAlmanac> {
  return apiFetch<TripAlmanac>(`/trips/${tripId}/almanac`)
}

/**
 * Создать воспоминание: место вставки выбрал человек, текст — в теле.
 *
 * Ответ — альманах целиком: после вставки экран не должен собирать правду
 * из двух источников, а у нового воспоминания id выдаёт сервер.
 */
export function createAlmanacEntry(
  tripId: string,
  place: AlmanacEntryPlace,
  body: string,
): Promise<TripAlmanac> {
  return apiFetch<TripAlmanac>(`/trips/${tripId}/almanac/entries`, {
    method: 'POST',
    body: JSON.stringify({ ...place, body }),
  })
}

/** Дописать своё воспоминание: место вставки не передаётся и не меняется. */
export function updateAlmanacEntry(
  tripId: string,
  entryId: string,
  body: string,
): Promise<TripAlmanac> {
  return apiFetch<TripAlmanac>(`/trips/${tripId}/almanac/entries/${entryId}`, {
    method: 'PUT',
    body: JSON.stringify({ body }),
  })
}

/**
 * Убрать строку альманаха — право организатора.
 *
 * Запись дневника при этом остаётся в личном дневнике: снимается только
 * пометка «в альманах». Воспоминание удаляется совсем, и слот освобождается.
 */
export function deleteAlmanacEntry(
  tripId: string,
  entryId: string,
): Promise<TripAlmanac> {
  return apiFetch<TripAlmanac>(`/trips/${tripId}/almanac/entries/${entryId}`, {
    method: 'DELETE',
  })
}

/**
 * Собрать или пересобрать снимок альманаха (12.12.2026).
 *
 * Только автор похода: он решает, что увидят гости. Ответ — альманах
 * целиком, с новым снимком; отдельного `GET` не нужно.
 */
export function buildTripAlmanac(tripId: string): Promise<TripAlmanac> {
  return apiFetch<TripAlmanac>(`/trips/${tripId}/almanac/build`, {
    method: 'POST',
  })
}

/** «Впечатления»: моё сообщение и права. Ответ — секция целиком. */
export function getTripImpressions(tripId: string): Promise<TripImpressions> {
  return apiFetch<TripImpressions>(`/trips/${tripId}/impressions`)
}

/**
 * Сохранить своё впечатление: одно на человека, повтор дописывает то же.
 *
 * `PUT`, а не `POST`: ленты здесь нет, есть одна итоговая реплика.
 */
export function saveTripImpression(
  tripId: string,
  body: string,
): Promise<TripImpressions> {
  return apiFetch<TripImpressions>(`/trips/${tripId}/impressions/mine`, {
    method: 'PUT',
    body: JSON.stringify({ body }),
  })
}

/**
 * Загрузить фото дневника (06.12.2026, уточнено 07.12.2026).
 *
 * Фото — часть текста записи, поэтому загрузка **не требует существующей
 * записи**: `entryId` нужен только для адреса файла, а устройство выдаёт
 * его заранее. К записи фото привяжется при сохранении текста.
 *
 * `photoId` — клиентский UUID: без связи фото рождается на устройстве,
 * и повторная отправка с тем же id идемпотентна. Content-Type не ставим
 * руками — FormData сам выставит boundary.
 *
 * Файл уже квадрат 400×400 JPEG (`utils/photo.ts`): сервер повторит кроп
 * и перекодирует в WebP q85.
 */
export function uploadDiaryPhoto(
  tripId: string,
  entryId: string,
  photoId: string,
  file: Blob,
): Promise<DiaryPhoto> {
  const form = new FormData()
  form.append('file', file, 'photo.jpg')

  return apiFetch<DiaryPhoto>(
    `/trips/${tripId}/diary/${entryId}/photos/${photoId}`,
    { method: 'PUT', body: form },
  )
}

/**
 * Убрать своё фото дневника. Сервер отвечает 204 и на повтор — очередь
 * удалений может прислать уже удалённое с другого устройства.
 *
 * Записи в адресе нет: фото принадлежит походу и автору, а привязка
 * к записи и так снимается при сохранении текста.
 */
export function deleteDiaryPhoto(
  tripId: string,
  photoId: string,
): Promise<void> {
  return apiFetch<void>(`/trips/${tripId}/diary/photos/${photoId}`, {
    method: 'DELETE',
  })
}

/**
 * Загрузить фото воспоминания Альманаха (12.12.2026).
 *
 * `entryId` — id воспоминания (`trip_almanac_entries`), а `photoId` —
 * UUID с устройства: повтор идемпотентен, файл ляжет по адресу
 * `/api/uploads/photos/almanac/<tripId>/<entryId>/<photoId>.webp`.
 * Очереди нет: Альманах пишется только онлайн, фото уходит сразу.
 */
export function uploadAlmanacPhoto(
  tripId: string,
  entryId: string,
  photoId: string,
  file: Blob,
): Promise<AlmanacPhoto> {
  const form = new FormData()
  form.append('file', file, 'photo.jpg')

  return apiFetch<AlmanacPhoto>(
    `/trips/${tripId}/almanac/entries/${entryId}/photos/${photoId}`,
    { method: 'PUT', body: form },
  )
}

/** Убрать своё фото воспоминания: сервер отвечает 204 и на повтор. */
export function deleteAlmanacPhoto(
  tripId: string,
  photoId: string,
): Promise<void> {
  return apiFetch<void>(`/trips/${tripId}/almanac/photos/${photoId}`, {
    method: 'DELETE',
  })
}

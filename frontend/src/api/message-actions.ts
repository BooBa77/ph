import { apiFetch } from '@/api/client'
import type { MessageAction } from '@/types/trips'

/**
 * Действия в сообщениях — ручки `/api/message-actions`.
 *
 * Создания здесь нет намеренно: действие вешает сервер, тот код, который
 * знает контекст (у денег это Бухгалтерия). Клиент только отвечает.
 */

/** Ответ адресата: подтвердил или отказался. */
export type ActionAnswer = 'confirmed' | 'disputed'

/**
 * POST /api/message-actions/:id/respond — ответ на действие.
 *
 * До 30.11.2026 ответ был один — «Подтверждаю получение» (24.11.2026):
 * заказчик несколько раз просил убрать «Не подтверждаю получение», потому
 * что кнопка не отменяла перевод, а подвешивала его. С запросом «Завёл
 * аккаунт» второй ответ понадобился снова, но уже как **решение**: «Не знаю
 * такого» закрывает запрос и ничего не переносит. Поэтому вид ответа —
 * параметр, а не константа.
 *
 * `body` — необязательное сообщение отправителю вместе с ответом.
 * Пустой текст не отправляется вовсе (то же правило, что у `POST /messages`).
 */
export function respondAction(
  actionId: string,
  result: ActionAnswer,
  body?: string,
): Promise<MessageAction> {
  const payload: { result: ActionAnswer; body?: string } = { result }

  if (body !== undefined && body.trim().length > 0) payload.body = body.trim()

  return apiFetch<MessageAction>(`/message-actions/${actionId}/respond`, {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

/**
 * Денежный ответ: подтверждение получения.
 *
 * Обёртка над `respondAction` с прежней подписью `(id, body?)` — у перевода
 * ответ по-прежнему один, и вызывающему коду не нужно знать про `result`.
 */
export function respondToAction(
  actionId: string,
  body?: string,
): Promise<MessageAction> {
  return respondAction(actionId, 'confirmed', body)
}

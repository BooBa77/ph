/**
 * Вопрос о присутствии: когда его показывать и когда он закрыт (11.12.2026).
 *
 * Владелец после живой проверки: вопрос «ты на маршруте?» жил inline-блоком
 * в разделе и напоминал только при следующем входе. Нужна неблокирующая
 * модалка, которая появляется в момент старта и окончания похода, и:
 *
 * - **закрыл / скипнул** (Escape, крестик, клик мимо) — повторить через
 *   30 минут, пока не ответил;
 * - **ответил** — вопрос закрыт навсегда **до смены дат**: новые даты
 *   похода — новая перекличка;
 * - пауза переживает перезагрузку: «отложено до времени» лежит
 *   в `localStorage` на поход и вид вопроса.
 *
 * Почему не на сервере: это состояние экрана, а не данные похода. Сервер
 * и так знает ответ, когда человек нажал «Я на маршруте»/«Я вернулся»
 * (`started_at`/`returned_at`); «ещё не вышел» и «нажал крестик» — это
 * «не сейчас», и второй колонки в базе они не стоят. Смена дат
 * отслеживается ключом: ответ, данный при прежних датах, к новым
 * не относится — даты и есть граница переклички.
 */
export type PresenceQuestionKind = 'start' | 'return'

/** Через сколько повторить вопрос, если человек его закрыл. */
export const PRESENCE_SNOOZE_MS = 30 * 60 * 1000

const KEY_PREFIX = 'ph.trip.presence.'

/** Что запомнено про один вопрос одного похода. */
interface StoredPrompt {
  /** Момент, раньше которого вопрос не показывать (после закрытия). */
  snoozedUntil: number | null
  /** Даты похода, при которых человек ответил: совпали — вопрос закрыт. */
  answeredFor: string | null
}

function storageKey(tripId: string, kind: PresenceQuestionKind): string {
  return `${KEY_PREFIX}${kind}.${tripId}`
}

/**
 * Ключ «тех самых» дат: ответ закрывает вопрос, пока даты те же.
 *
 * Достаточно `starts_at` и `ends_at` строкой — их же сравнивает экран
 * похода, и перенос похода на другой день должен вернуть перекличку.
 */
export function presenceDatesKey(trip: {
  startsAt: string | null
  endsAt: string | null
}): string {
  return `${trip.startsAt ?? ''}|${trip.endsAt ?? ''}`
}

function readPrompt(tripId: string, kind: PresenceQuestionKind): StoredPrompt {
  try {
    const raw = localStorage.getItem(storageKey(tripId, kind))
    if (raw === null) return { snoozedUntil: null, answeredFor: null }

    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return { snoozedUntil: null, answeredFor: null }
    }

    const value = parsed as Partial<StoredPrompt>

    return {
      snoozedUntil:
        typeof value.snoozedUntil === 'number' ? value.snoozedUntil : null,
      answeredFor:
        typeof value.answeredFor === 'string' ? value.answeredFor : null,
    }
  } catch {
    // Хранилище недоступно или в нём мусор — вопрос поведёт себя как новый.
    return { snoozedUntil: null, answeredFor: null }
  }
}

function writePrompt(
  tripId: string,
  kind: PresenceQuestionKind,
  value: StoredPrompt,
): void {
  try {
    localStorage.setItem(storageKey(tripId, kind), JSON.stringify(value))
  } catch {
    // Приватный режим: пауза живёт до перезагрузки. Вопрос не важнее данных.
  }
}

/**
 * Пора ли спрашивать.
 *
 * `false` — уже ответил при этих же датах или пауза ещё не вышла.
 * Чистая функция от времени: экран передаёт «сейчас» из тикающего ref,
 * а тесты — конкретный момент.
 */
export function isPresencePromptDue(
  tripId: string,
  kind: PresenceQuestionKind,
  datesKey: string,
  now: number = Date.now(),
): boolean {
  const stored = readPrompt(tripId, kind)

  if (stored.answeredFor !== null && stored.answeredFor === datesKey) return false

  return stored.snoozedUntil === null || stored.snoozedUntil <= now
}

/** Закрыл, но не ответил: вернуться к вопросу через полчаса. */
export function snoozePresencePrompt(
  tripId: string,
  kind: PresenceQuestionKind,
  now: number = Date.now(),
): void {
  writePrompt(tripId, kind, {
    snoozedUntil: now + PRESENCE_SNOOZE_MS,
    answeredFor: readPrompt(tripId, kind).answeredFor,
  })
}

/**
 * Ответил: вопрос закрыт до смены дат.
 *
 * Для «старта» ответ — и «Я на маршруте» (сервер поставит отметку),
 * и «Ещё не вышел»: человек сказал, что с ним происходит, и переспрашивать
 * каждый вход — то, на что владелец и жаловался.
 */
export function answerPresencePrompt(
  tripId: string,
  kind: PresenceQuestionKind,
  datesKey: string,
): void {
  writePrompt(tripId, kind, { snoozedUntil: null, answeredFor: datesKey })
}

/** Забыть всё про поход — для тестов и при явном сбросе состояния. */
export function resetPresencePrompt(
  tripId: string,
  kind: PresenceQuestionKind,
): void {
  try {
    localStorage.removeItem(storageKey(tripId, kind))
  } catch {
    // см. `writePrompt`.
  }
}

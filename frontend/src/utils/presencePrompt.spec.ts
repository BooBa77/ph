import { beforeEach, describe, expect, it } from 'vitest'

import {
  answerPresencePrompt,
  isPresencePromptDue,
  PRESENCE_SNOOZE_MS,
  presenceDatesKey,
  resetPresencePrompt,
  snoozePresencePrompt,
} from '@/utils/presencePrompt'

/**
 * Вопрос о присутствии (11.12.2026).
 *
 * Владелец: закрыл/скипнул — повторить через 30 минут, пока не ответил;
 * ответ закрывает вопрос навсегда до смены дат. Пауза живёт в localStorage,
 * поэтому переживает перезагрузку. Здесь проверяется именно время и память
 * устройства — без экрана и без сети.
 */
const TRIP = '5298'
const DATES = '2026-12-10T04:00:00.000Z|2026-12-12T10:00:00.000Z'
const NOW = Date.UTC(2026, 11, 11, 9, 0, 0)

describe('presencePrompt: пауза и ответ', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  it('пока ничего не было — спрашивать пора', () => {
    expect(isPresencePromptDue(TRIP, 'start', DATES, NOW)).toBe(true)
  })

  it('закрыл вопрос — ровно 30 минут тишины, потом снова', () => {
    snoozePresencePrompt(TRIP, 'start', NOW)

    expect(PRESENCE_SNOOZE_MS).toBe(30 * 60 * 1000)
    expect(isPresencePromptDue(TRIP, 'start', DATES, NOW)).toBe(false)
    expect(isPresencePromptDue(TRIP, 'start', DATES, NOW + PRESENCE_SNOOZE_MS - 1)).toBe(false)
    expect(isPresencePromptDue(TRIP, 'start', DATES, NOW + PRESENCE_SNOOZE_MS)).toBe(true)
  })

  it('пауза переживает перезагрузку: читается из localStorage', () => {
    snoozePresencePrompt(TRIP, 'return', NOW)

    // «Перезагрузка» — новый вызов без общего состояния в памяти.
    expect(localStorage.getItem(`ph.trip.presence.return.${TRIP}`)).not.toBeNull()
    expect(isPresencePromptDue(TRIP, 'return', DATES, NOW + 1000)).toBe(false)
  })

  it('ответ закрывает вопрос навсегда, пока даты те же', () => {
    answerPresencePrompt(TRIP, 'start', DATES)

    expect(isPresencePromptDue(TRIP, 'start', DATES, NOW)).toBe(false)
    expect(isPresencePromptDue(TRIP, 'start', DATES, NOW + 365 * 86_400_000)).toBe(false)
  })

  it('даты сдвинули — вопрос возвращается', () => {
    answerPresencePrompt(TRIP, 'return', DATES)

    const shifted = presenceDatesKey({
      startsAt: '2027-01-10T04:00:00.000Z',
      endsAt: '2027-01-12T10:00:00.000Z',
    })
    expect(shifted).not.toBe(DATES)
    expect(isPresencePromptDue(TRIP, 'return', shifted, NOW)).toBe(true)
  })

  it('пауза не отменяет ответ, а ответ не снимает паузу другого вида', () => {
    snoozePresencePrompt(TRIP, 'start', NOW)
    answerPresencePrompt(TRIP, 'return', DATES)

    expect(isPresencePromptDue(TRIP, 'start', DATES, NOW)).toBe(false)
    expect(isPresencePromptDue(TRIP, 'return', DATES, NOW)).toBe(false)
  })

  it('битый localStorage не ломает экран — вопрос как новый', () => {
    localStorage.setItem(`ph.trip.presence.start.${TRIP}`, '{не json')

    expect(isPresencePromptDue(TRIP, 'start', DATES, NOW)).toBe(true)
  })

  it('сброс возвращает вопрос тем же датам', () => {
    answerPresencePrompt(TRIP, 'start', DATES)
    resetPresencePrompt(TRIP, 'start')

    expect(isPresencePromptDue(TRIP, 'start', DATES, NOW)).toBe(true)
  })
})

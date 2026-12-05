import { describe, expect, it } from 'vitest'

import type { PublicTraceObject } from '@/api/users'
import { traceDateText, traceText } from './traces'

/**
 * Формат «Следов» (05.12.2026) — заказчик задал его дословно:
 * «Мунку-Сардык (12.06.2012)», «(июль 2012)», «(12.06.2026 - 15.06.2026)».
 */
function object(overrides: Partial<PublicTraceObject> = {}): PublicTraceObject {
  return {
    id: '1774',
    name: 'Мунку-Сардык',
    type: 'вершина',
    source: 'trip',
    startsAt: null,
    endsAt: null,
    visitYear: null,
    visitMonth: null,
    visitDay: null,
    ...overrides,
  }
}

describe('traceDateText', () => {
  // Даты строим по местному полудню: тест не должен зависеть от часового
  // пояса машины, а сервер отдаёт именно ISO-момент.
  const june12 = new Date(2026, 5, 12, 12).toISOString()
  const june15 = new Date(2026, 5, 15, 12).toISOString()

  it('поход — диапазон дат через « - »', () => {
    expect(
      traceDateText(object({ startsAt: june12, endsAt: june15 })),
    ).toBe('12.06.2026 - 15.06.2026')
  })

  it('поход в один день — одна дата', () => {
    expect(
      traceDateText(object({ startsAt: june12, endsAt: june12 })),
    ).toBe('12.06.2026')
  })

  it('поход без дат — пустая строка', () => {
    expect(traceDateText(object({ source: 'trip' }))).toBe('')
  })

  it('ручная отметка: полная дата', () => {
    expect(
      traceDateText(
        object({
          source: 'manual',
          visitYear: 2012,
          visitMonth: 6,
          visitDay: 12,
        }),
      ),
    ).toBe('12.06.2012')
  })

  it('ручная отметка: только месяц и год', () => {
    expect(
      traceDateText(
        object({ source: 'manual', visitYear: 2012, visitMonth: 7 }),
      ),
    ).toBe('июль 2012')
  })

  it('ручная отметка: только год', () => {
    expect(
      traceDateText(object({ source: 'manual', visitYear: 2012 })),
    ).toBe('2012')
  })

  it('ручная отметка без даты — пустая строка', () => {
    expect(traceDateText(object({ source: 'manual' }))).toBe('')
  })
})

describe('traceText', () => {
  it('имя и дата в скобках', () => {
    expect(
      traceText(
        object({
          source: 'manual',
          visitYear: 2012,
          visitMonth: 6,
          visitDay: 12,
        }),
      ),
    ).toBe('Мунку-Сардык (12.06.2012)')
  })

  it('без даты — только имя', () => {
    expect(traceText(object({ source: 'manual' }))).toBe('Мунку-Сардык')
  })
})

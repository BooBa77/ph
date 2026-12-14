import { describe, expect, it } from 'vitest';

import type { Trip } from './entities/trip.entity';
import { hiddenMealKinds } from './trip-meals-public';

/**
 * Приёмы первого и последнего дня (14.12.2026).
 *
 * Часовых поясов в проекте нет — «местное время похода» это Иркутск
 * (UTC+8). Проверяем именно правило заказчика:
 * - стартовый день: ужин виден всегда, завтрак и обед — если их время
 *   не раньше старта;
 * - выездной день: приём скрыт, если его время позже конца;
 * - средние дни — все три.
 *
 * Даты заданы в UTC, чтобы тест не зависел от часового пояса машины.
 */
function tripWith(
  startsAt: string,
  endsAt: string,
  status: Trip['status'] = 'decided',
): Trip {
  return {
    startsAt: new Date(startsAt),
    endsAt: new Date(endsAt),
    status,
  } as Trip;
}

function keys(rows: Array<{ dayIndex: number; kind: string }>): string[] {
  return rows.map((row) => `${row.dayIndex}:${row.kind}`).sort();
}

describe('hiddenMealKinds', () => {
  it('старт в 14:00 — завтрак и обед скрыты, ужин виден', () => {
    // 14:00 по Иркутску = 06:00 UTC.
    const trip = tripWith('2026-07-10T06:00:00Z', '2026-07-12T11:00:00Z');

    expect(keys(hiddenMealKinds(trip, 3))).toEqual([
      '1:breakfast',
      '1:lunch',
    ]);
  });

  it('старт в 07:00 — на стартовом дне видно всё', () => {
    const trip = tripWith('2026-07-09T23:00:00Z', '2026-07-12T11:00:00Z');

    // Старт в 07:00 местного: 23:00 UTC предыдущего дня.
    expect(keys(hiddenMealKinds(trip, 3))).toEqual([]);
  });

  it('ужин стартового дня виден даже при старте в 20:00', () => {
    const trip = tripWith('2026-07-10T12:00:00Z', '2026-07-12T11:00:00Z');

    // 20:00 местного: завтрак, обед и ужин уже прошли, но ужин не скрываем.
    expect(keys(hiddenMealKinds(trip, 3))).toEqual([
      '1:breakfast',
      '1:lunch',
    ]);
  });

  it(' конец в 18:00 — ужин выездного дня скрыт, обед виден', () => {
    const trip = tripWith('2026-07-10T02:00:00Z', '2026-07-12T10:00:00Z');

    // Старт 10:00 местного (завтрак скрыт), конец 18:00 — ужин скрыт.
    expect(keys(hiddenMealKinds(trip, 3))).toEqual([
      '1:breakfast',
      '3:dinner',
    ]);
  });

  it('однодневный поход скрывает всё, что за краями', () => {
    const trip = tripWith('2026-07-10T06:00:00Z', '2026-07-10T10:00:00Z');

    // 14:00–18:00 местного: завтрак и обед раньше старта, ужин позже конца.
    expect(keys(hiddenMealKinds(trip, 1))).toEqual([
      '1:breakfast',
      '1:dinner',
      '1:lunch',
    ]);
  });

  it('средние дни не скрываются', () => {
    const trip = tripWith('2026-07-10T06:00:00Z', '2026-07-14T11:00:00Z');
    const rows = hiddenMealKinds(trip, 5);

    expect(rows.every((row) => row.dayIndex === 1 || row.dayIndex === 5)).toBe(
      true,
    );
  });

  it('у «Планирую» правила не действуют — вкладки там нет', () => {
    const trip = tripWith(
      '2026-07-10T06:00:00Z',
      '2026-07-12T11:00:00Z',
      'planning',
    );

    expect(hiddenMealKinds(trip, 3)).toEqual([]);
  });
});

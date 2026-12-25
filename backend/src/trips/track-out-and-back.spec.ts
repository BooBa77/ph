import { describe, expect, it } from 'vitest';

import type { NakartePoint } from './nakarte-track';
import { collapseOutAndBack, distanceMeters } from './track-out-and-back';

/**
 * Сворачивание проходов «туда-обратно» (25.12.2026).
 *
 * Проверяем то, ради чего функция и появилась: A→B→A и два сегмента
 * A→B + B→A дают одну линию A→B, маршрут без возврата не меняется,
 * многократный повтор сворачивается до одного прохода, а высоты остаются
 * выровненными по вершинам.
 */
const A: NakartePoint = { lat: 52.1, lng: 104.1 };
const B: NakartePoint = { lat: 52.2, lng: 104.1 };
const C: NakartePoint = { lat: 52.3, lng: 104.1 };

describe('track-out-and-back', () => {
  it('A→B→A: сегмент обрезается до первой половины A→B', () => {
    const result = collapseOutAndBack([[A, B, A]]);
    expect(result.segments).toEqual([[A, B]]);
    expect(result.segmentElevations).toBeUndefined();
  });

  it('два сегмента A→B и B→A: обратный сегмент удаляется', () => {
    const result = collapseOutAndBack([
      [A, B],
      [B, A],
    ]);
    expect(result.segments).toEqual([[A, B]]);
  });

  it('маршрут без возврата не меняется', () => {
    const result = collapseOutAndBack([[A, B, C]]);
    expect(result.segments).toEqual([[A, B, C]]);
  });

  it('A→B→A→B→A сворачивается до A→B', () => {
    const result = collapseOutAndBack([[A, B, A, B, A]]);
    expect(result.segments).toEqual([[A, B]]);
  });

  it('высоты остаются выровненными по вершинам', () => {
    const result = collapseOutAndBack(
      [[A, B, A]],
      [[100, 200, 300]],
    );
    expect(result.segments).toEqual([[A, B]]);
    expect(result.segmentElevations).toEqual([[100, 200]]);
    expect(result.segmentElevations![0]).toHaveLength(
      result.segments[0]!.length,
    );
  });

  it('без высот высоты не возвращаются, а с ними — по массиву на сегмент', () => {
    const result = collapseOutAndBack(
      [
        [A, B],
        [B, A],
      ],
      [
        [10, 20],
        [20, 10],
      ],
    );
    expect(result.segmentElevations).toEqual([[10, 20]]);
  });

  it('подряд идущие одинаковые точки убираются', () => {
    const result = collapseOutAndBack([[A, A, B, C]]);
    expect(result.segments).toEqual([[A, B, C]]);
  });

  it('шум в пределах среднего допуска 5 м не мешает свернуть возврат', () => {
    // Возвращается почти в ту же точку: ~3,3 м в сторону, среднее
    // расстояние между линиями меньше 5 м.
    const noisyStart: NakartePoint = { lat: A.lat + 0.00003, lng: A.lng };
    const result = collapseOutAndBack([[A, B, noisyStart]]);
    expect(result.segments).toHaveLength(1);
    expect(result.segments[0]!.length).toBeLessThan(3);
    // Конец свёрнутой линии остался возле B, а не возле A.
    const end = result.segments[0]![result.segments[0]!.length - 1]!;
    expect(distanceMeters(end, B)).toBeLessThan(20);
    expect(result.segments[0]![0]).toEqual(A);
  });

  it('возврат на средней дистанции больше 5 м — это уже другой путь', () => {
    // Вторая половина сдвинута на ~7,8 м по долготе: среднее больше 5 м.
    const shifted: NakartePoint = { lat: A.lat, lng: A.lng + 0.0001 };
    const result = collapseOutAndBack([[A, B, shifted]]);
    expect(result.segments[0]).toHaveLength(3);
  });

  it('среднее по линии укладывается в 5 м при сдвиге 3,3 м', () => {
    const shifted: NakartePoint = { lat: A.lat + 0.00003, lng: A.lng };
    const result = collapseOutAndBack([[A, B, shifted]]);
    expect(result.segments[0]!.length).toBeLessThan(3);
  });

  it('возврат в другое место — это не повтор, линия остаётся', () => {
    // A→B, но «возврат» в C: путь не повторяет первый проход.
    const result = collapseOutAndBack([[A, B, C]]);
    expect(result.segments[0]).toHaveLength(3);
  });
});

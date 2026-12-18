import { describe, expect, it } from 'vitest';

import {
  DUPLICATE_LINE_THRESHOLD,
  findDuplicateOwnLine,
  type LineGeometry,
  type OwnLineGeometry,
} from './geo-duplicates';

/**
 * Защита от дублей линий (18.12.2026).
 *
 * Сравниваем только с линиями того же автора; ≥10% уникальных точек
 * нового трека, точно совпавших с одной из его линий, — отказ. Подрезанный
 * фрагмент даёт 100%, а визуально похожая линия с другими вершинами — 0%.
 */
function line(
  coordinates: Array<[number, number]>,
  type: 'LineString' | 'MultiLineString' = 'LineString',
): LineGeometry {
  return type === 'LineString'
    ? { type: 'LineString', coordinates }
    : { type: 'MultiLineString', coordinates: [coordinates] };
}

function own(id: string, coordinates: Array<[number, number]>): OwnLineGeometry {
  return { id, name: `Линия ${id}`, geometry: line(coordinates) };
}

describe('защита от дублей линий', () => {
  it('ровно 10% совпавших точек уже дубль', () => {
    const existing = Array.from({ length: 10 }, (_, index) => [
      100 + index,
      50,
    ] as [number, number]);
    const novel: Array<[number, number]> = Array.from({ length: 9 }, (_, index) => [
      200 + index,
      60,
    ]);
    novel.push([100, 50]);

    const match = findDuplicateOwnLine(line(novel), [own('1', existing)]);
    expect(match).toMatchObject({
      id: '1',
      matched: 1,
      total: 10,
    });
    expect(match?.ratio).toBeCloseTo(DUPLICATE_LINE_THRESHOLD);
  });

  it('меньше 10% — не дубль', () => {
    const existing: Array<[number, number]> = Array.from(
      { length: 10 },
      (_, index) => [100 + index, 50],
    );
    const novel: Array<[number, number]> = Array.from(
      { length: 10 },
      (_, index) => [200 + index, 60],
    );
    novel.push([100, 50]);
    expect(
      findDuplicateOwnLine(line(novel), [own('1', existing)]),
    ).toBeNull();
  });

  it('подрезанный фрагмент своей линии даёт 100%', () => {
    const existing: Array<[number, number]> = [
      [100, 50],
      [101, 51],
      [102, 52],
      [103, 53],
      [104, 54],
    ];
    const fragment: Array<[number, number]> = [
      [101, 51],
      [102, 52],
      [103, 53],
    ];
    const match = findDuplicateOwnLine(line(fragment), [own('7', existing)]);
    expect(match?.ratio).toBe(1);
    expect(match?.name).toBe('Линия 7');
  });

  it('совпадающие с разными линиями точки не складываются', () => {
    const first = own('1', [
      [100, 50],
      [101, 50],
    ]);
    const second = own('2', [
      [200, 60],
      [201, 60],
    ]);
    const novel = line([
      [100, 50],
      [200, 60],
      [300, 70],
      [301, 70],
      [302, 70],
      [303, 70],
      [304, 70],
      [305, 70],
      [306, 70],
      [307, 70],
    ]);
    // С каждой линией совпадает по одной точке из десяти = 10%, и это
    // именно дубль: порог считается по одной линии, а не по объединению.
    expect(findDuplicateOwnLine(novel, [first, second])?.id).toBe('1');
  });

  it('визуально похожая линия с другими точками не блокируется', () => {
    const existing: Array<[number, number]> = [
      [100, 50],
      [100.5, 50.5],
      [101, 51],
    ];
    const other = line([
      [100.001, 50.001],
      [100.501, 50.501],
      [101.001, 51.001],
    ]);
    expect(findDuplicateOwnLine(other, [own('1', existing)])).toBeNull();
  });

  it('уникальные точки считаются один раз: повтор не снижает долю', () => {
    const existing = own('1', [
      [100, 50],
      [101, 51],
    ]);
    const novel = line([
      [100, 50],
      [200, 60],
      [100, 50],
      [100, 50],
      [100, 50],
      [100, 50],
      [100, 50],
      [100, 50],
      [100, 50],
      [100, 50],
    ]);
    // Уникальных точек две, одна совпала — 50%, а не 10%.
    expect(findDuplicateOwnLine(novel, [existing])?.ratio).toBe(0.5);
  });

  it('MultiLineString тоже считается', () => {
    const existing = own('1', [
      [100, 50],
      [101, 51],
    ]);
    const novel: LineGeometry = {
      type: 'MultiLineString',
      coordinates: [
        [
          [100, 50],
          [200, 60],
        ],
        [
          [201, 61],
          [202, 62],
        ],
      ],
    };
    expect(findDuplicateOwnLine(novel, [existing])?.ratio).toBe(0.25);
  });
});

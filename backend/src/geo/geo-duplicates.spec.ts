import { describe, expect, it } from 'vitest';

import {
  DUPLICATE_LINE_THRESHOLD,
  findDuplicateOwnLine,
  type LineGeometry,
  type OwnLineGeometry,
} from './geo-duplicates';

/**
 * Защита от дублей линий (18.12.2026; только 100% с 25.12.2026).
 *
 * Сравниваем только с линиями того же автора; отказ — когда все уникальные
 * точки нового трека точно совпали с одной из его линий. Частичное наложение
 * своих треков разрешено: при утверждении такие участки сливаются. Подрезанный
 * фрагмент даёт 100%, визуально похожая линия с другими вершинами — 0%.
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
  it('100% совпавших точек — дубль', () => {
    const existing: Array<[number, number]> = [
      [100, 50],
      [101, 51],
      [102, 52],
    ];
    const novel: Array<[number, number]> = [
      [100, 50],
      [101, 51],
      [102, 52],
    ];

    const match = findDuplicateOwnLine(line(novel), [own('1', existing)]);
    expect(match).toMatchObject({
      id: '1',
      matched: 3,
      total: 3,
    });
    expect(match?.ratio).toBeCloseTo(DUPLICATE_LINE_THRESHOLD);
  });

  it('частичное наложение своей линии — не дубль', () => {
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
    // С каждой линией совпадает по одной точке из десяти, но ни одна не
    // даёт 100% — значит, это не дубль.
    expect(findDuplicateOwnLine(novel, [first, second])).toBeNull();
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
      [100, 50],
      [101, 51],
      [100, 50],
      [101, 51],
      [100, 50],
      [101, 51],
      [100, 50],
      [101, 51],
      [100, 50],
    ]);
    // Уникальных точек две, обе совпали — дубль, несмотря на повторы.
    expect(findDuplicateOwnLine(novel, [existing])?.ratio).toBe(1);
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
          [101, 51],
        ],
        [
          [101, 51],
          [100, 50],
        ],
      ],
    };
    expect(findDuplicateOwnLine(novel, [existing])?.ratio).toBe(1);
  });
});

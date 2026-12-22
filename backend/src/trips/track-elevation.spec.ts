import { describe, expect, it } from 'vitest';

import {
  buildElevationProfile,
  parseTrackElevation,
} from './track-elevation';

/**
 * Форма профиля высот (22.12.2026).
 *
 * Профиль — массив компонентов геометрии, в каждом высоты вершин по
 * порядку. Пропуск — `null`, а высот нет вовсе — `null` (SQL NULL),
 * не `[[null]]`.
 */
describe('buildElevationProfile', () => {
  it('точка с высотой — [[z]]', () => {
    expect(buildElevationProfile([[465]])).toEqual([[465]]);
  });

  it('линия сохраняет пропуски на своих вершинах', () => {
    expect(buildElevationProfile([[100, null, 125.5]])).toEqual([
      [100, null, 125.5],
    ]);
  });

  it('мультилиния — по массиву на каждый компонент', () => {
    expect(
      buildElevationProfile([
        [10, 20],
        [null, 30],
      ]),
    ).toEqual([
      [10, 20],
      [null, 30],
    ]);
  });

  it('нет ни одной высоты — null, а не [[null]]', () => {
    expect(buildElevationProfile([[null]])).toBeNull();
    expect(buildElevationProfile([[null, null]])).toBeNull();
    expect(buildElevationProfile([[null], [null]])).toBeNull();
    expect(buildElevationProfile([])).toBeNull();
  });

  it('нулевая высота — это известная высота, а не пропуск', () => {
    expect(buildElevationProfile([[0, null]])).toEqual([[0, null]]);
  });

  it('профиль не делит массивы с источником', () => {
    const source = [10, 20];
    const profile = buildElevationProfile([source]);
    source[0] = 99;
    expect(profile).toEqual([[10, 20]]);
  });
});

describe('parseTrackElevation', () => {
  it('читает число, пробелы и пустоту', () => {
    expect(parseTrackElevation(' 465.5 ')).toBe(465.5);
    expect(parseTrackElevation('-12.5')).toBe(-12.5);
    expect(parseTrackElevation('')).toBeNull();
    expect(parseTrackElevation('  ')).toBeNull();
    expect(parseTrackElevation(undefined)).toBeNull();
    expect(parseTrackElevation('abc')).toBeNull();
    expect(parseTrackElevation('Infinity')).toBeNull();
  });
});

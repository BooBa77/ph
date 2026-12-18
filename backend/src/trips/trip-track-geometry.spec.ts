import { describe, expect, it } from 'vitest';

import {
  segmentsFromGeoJson,
  segmentsToGeoJson,
} from './trip-track-geometry';

/**
 * Геометрия трека похода в PostGIS (18.12.2026, шаг 7).
 *
 * Проверяем порядок координат: в сегментах `{ lat, lng }`, в GeoJSON —
 * `[долгота, широта]`. Ошибка здесь зеркалит трек по диагонали, поэтому
 * тест дешёвый, а проверка точная.
 */
describe('геометрия трека похода в PostGIS', () => {
  it('один сегмент — LineString, несколько — MultiLineString', () => {
    const one = segmentsToGeoJson([
      [
        { lat: 51.5, lng: 103.6 },
        { lat: 51.6, lng: 103.7 },
      ],
    ]);
    expect(one).toEqual({
      type: 'LineString',
      coordinates: [
        [103.6, 51.5],
        [103.7, 51.6],
      ],
    });

    const two = segmentsToGeoJson([
      [
        { lat: 51.5, lng: 103.6 },
        { lat: 51.6, lng: 103.7 },
      ],
      [
        { lat: 51.7, lng: 103.8 },
        { lat: 51.8, lng: 103.9 },
      ],
    ]);
    expect(two?.type).toBe('MultiLineString');
    expect(two?.coordinates).toHaveLength(2);
  });

  it('сегмент короче двух точек не создаёт линию', () => {
    expect(segmentsToGeoJson([])).toBeNull();
    expect(
      segmentsToGeoJson([[{ lat: 51.5, lng: 103.6 }]]),
    ).toBeNull();
  });

  it('геометрия из PostGIS возвращается сегментами в обратном порядке', () => {
    expect(
      segmentsFromGeoJson({
        type: 'LineString',
        coordinates: [
          [103.6, 51.5],
          [103.7, 51.6],
        ],
      }),
    ).toEqual([
      [
        { lat: 51.5, lng: 103.6 },
        { lat: 51.6, lng: 103.7 },
      ],
    ]);

    expect(
      segmentsFromGeoJson(
        JSON.stringify({
          type: 'MultiLineString',
          coordinates: [
            [
              [103.6, 51.5],
              [103.7, 51.6],
            ],
            [
              [103.8, 51.7],
              [103.9, 51.8],
            ],
          ],
        }),
      ),
    ).toHaveLength(2);
  });

  it('битая строка и пустое значение — пустой список, а не исключение', () => {
    expect(segmentsFromGeoJson(null)).toEqual([]);
    expect(segmentsFromGeoJson('не json')).toEqual([]);
    expect(segmentsFromGeoJson({ type: 'Point', coordinates: [1, 2] })).toEqual(
      [],
    );
  });
});

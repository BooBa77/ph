import { BadRequestException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';

import { renderGeoKml, buildGeoKml } from './geo-kml';
import {
  buildAutoName,
  parseAuthorIds,
  parseSkiSeason,
  skiSeasonRange,
} from './geo.service';

/**
 * Фильтр авторов и KML-экспорт «Троп» (16.12.2026).
 *
 * Пустой фильтр авторов — ANY; не-uuid — понятная 400-ошибка. KML с фото
 * встраивает фото только у точек (data-URI), а линии идут LineString без
 * склейки.
 */
const UUID = 'a0000000-0000-4000-8000-000000000001';

describe('geo export helpers', () => {
  it('пустой список авторов — ANY, валидные — через запятую', () => {
    expect(parseAuthorIds(undefined)).toBeNull();
    expect(parseAuthorIds('')).toBeNull();
    expect(parseAuthorIds(' , ')).toBeNull();
    expect(parseAuthorIds(UUID)).toEqual([UUID]);
    expect(parseAuthorIds(`${UUID},${UUID}`)).toEqual([UUID]);
    expect(() => parseAuthorIds('not-a-uuid')).toThrow(BadRequestException);
  });

  it('сезон «Лыжни»: эта зима, прошлая и все; межсезонье — прошедшая зима', () => {
    expect(parseSkiSeason(undefined)).toBe('all');
    expect(parseSkiSeason('current')).toBe('current');
    expect(parseSkiSeason('previous')).toBe('previous');
    expect(parseSkiSeason('all')).toBe('all');
    expect(() => parseSkiSeason('summer')).toThrow(BadRequestException);

    // 17.12.2026 (зима 2026/27): «эта» — 08.11.2026–01.06.2027.
    const winter = skiSeasonRange('current', new Date('2026-12-17T12:00:00+08:00'));
    expect(winter?.start.toISOString()).toBe('2026-11-07T16:00:00.000Z');
    expect(winter?.end.toISOString()).toBe('2027-05-31T16:00:00.000Z');

    // 1 июня 2027 (межсезонье): последняя начавшаяся — зима 2026/27.
    const offSeason = skiSeasonRange(
      'current',
      new Date('2027-06-01T12:00:00+08:00'),
    );
    expect(offSeason?.start.toISOString()).toBe('2026-11-07T16:00:00.000Z');
    expect(offSeason?.end.toISOString()).toBe('2027-05-31T16:00:00.000Z');

    // «Прошлая» от зимы 2026/27 — 08.11.2025–01.06.2026.
    const previous = skiSeasonRange(
      'previous',
      new Date('2026-12-17T12:00:00+08:00'),
    );
    expect(previous?.start.toISOString()).toBe('2025-11-07T16:00:00.000Z');
    expect(previous?.end.toISOString()).toBe('2026-05-31T16:00:00.000Z');

    expect(skiSeasonRange('all', new Date())).toBeNull();
  });

  it('автоназвание: тип и время создания в Иркутске', () => {
    expect(
      buildAutoName('Тропа торная', new Date('2026-12-17T05:45:00Z')),
    ).toBe('Тропа торная 202612171345');
    expect(
      buildAutoName('Лыжня', new Date('2026-12-31T16:30:00Z')),
    ).toBe('Лыжня 202701010030');
  });

  it('KML: точка с фото получает data-URI, линия — LineString', () => {
    const xml = renderGeoKml([
      {
        name: 'Изба <у озера>',
        description: 'Тёплая',
        typeName: 'Изба',
        geometry: { type: 'Point', coordinates: [104.2, 52.2] },
        photos: [{ mime: 'image/webp', data: Buffer.from('abc') }],
      },
      {
        name: 'Тропа',
        description: null,
        typeName: 'Тропа',
        geometry: {
          type: 'LineString',
          coordinates: [
            [104.1, 52.1],
            [104.2, 52.2],
          ],
        },
        photos: [{ mime: 'image/webp', data: Buffer.from('ignored') }],
      },
    ]);

    expect(xml).toContain('<name>PeakHunter — Тропы</name>');
    expect(xml).toContain('Изба &lt;у озера&gt;');
    expect(xml).toContain('data:image/webp;base64,YWJj');
    expect(xml).toContain('<LineString><coordinates>104.1000000,52.1000000 104.2000000,52.2000000</coordinates></LineString>');
    // Фото трека (линии) не выгружается.
    expect(xml.match(/data:image\/webp/g) ?? []).toHaveLength(1);
  });

  it('KMZ: фото точки — отдельный файл files/, а не data-URI', () => {
    const objects = [
      {
        name: 'Изба',
        description: 'Тёплая',
        typeName: 'Изба',
        geometry: { type: 'Point' as const, coordinates: [104.2, 52.2] as [number, number] },
        photos: [{ mime: 'image/webp', data: Buffer.from('abc') }],
      },
      {
        name: 'Тропа',
        description: null,
        typeName: 'Тропа',
        geometry: {
          type: 'LineString' as const,
          coordinates: [
            [104.1, 52.1] as [number, number],
            [104.2, 52.2] as [number, number],
          ],
        },
        photos: [{ mime: 'image/webp', data: Buffer.from('ignored') }],
      },
    ];

    const { kml, files } = buildGeoKml(objects, 'files');
    expect(kml).toContain('files/photo-0-0.webp');
    expect(kml).not.toContain('data:image');
    expect(files).toHaveLength(1);
    expect(files[0]).toMatchObject({ name: 'files/photo-0-0.webp' });
    expect(files[0]!.data.toString()).toBe('abc');
    // Фото линии в архив не попадает.
    expect(kml.match(/files\/photo-/g) ?? []).toHaveLength(1);
  });
});

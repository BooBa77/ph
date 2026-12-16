import { BadRequestException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';

import { renderGeoKml } from './geo-kml';
import { parseAuthorIds } from './geo.service';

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
});

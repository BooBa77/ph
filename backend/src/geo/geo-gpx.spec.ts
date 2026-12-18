import { describe, expect, it } from 'vitest';

import { renderGeoGpx } from './geo-gpx';
import { parseBbox, parseTypeCodes } from './geo.service';

/**
 * GPX гео-объектов (15.12.2026).
 *
 * Главное требование заказчика: точки — отдельными `<wpt>`, каждая линия —
 * отдельным `<trk>`, линии не склеиваются в «паутину». Эти тесты ловят
 * именно это, а также экранирование XML.
 */
describe('renderGeoGpx', () => {
  it('точка — wpt, каждая линия — свой trk, линии не склеены', () => {
    const gpx = renderGeoGpx([
      {
        name: 'Изба',
        description: 'Тёплая изба',
        typeName: 'Изба',
        geometry: { type: 'Point', coordinates: [106.9, 53.05] },
      },
      {
        name: 'Тропа',
        description: 'Берег',
        typeName: 'Тропа',
        geometry: {
          type: 'LineString',
          coordinates: [
            [105.07, 51.87],
            [105.25, 51.88],
          ],
        },
      },
      {
        name: 'Лыжня',
        description: null,
        typeName: 'Лыжня',
        geometry: {
          type: 'LineString',
          coordinates: [
            [104.25, 51.85],
            [104.45, 51.82],
          ],
        },
      },
    ]);

    expect((gpx.match(/<wpt\b/g) ?? []).length).toBe(1);
    expect((gpx.match(/<trk>/g) ?? []).length).toBe(2);
    expect((gpx.match(/<trkseg>/g) ?? []).length).toBe(2);

    // Каждый trk содержит только свою линию: имена и точки не смешались.
    const tracks = gpx.split('<trk>');
    expect(tracks).toHaveLength(3);
    expect(tracks[1]).toContain('<name>Тропа</name>');
    expect(tracks[1]).not.toContain('Лыжня');
    expect(tracks[1]).toContain('lat="51.8700000" lon="105.0700000"');
    expect(tracks[2]).toContain('<name>Лыжня</name>');
    expect(tracks[2]).not.toContain('Тропа');
    expect(tracks[2]).not.toContain('<desc>');

    expect(gpx).toContain('<wpt lat="53.0500000" lon="106.9000000">');
    expect(gpx).toContain('<desc>Тёплая изба</desc>');
    expect(gpx).toContain('<type>Тропа</type>');
    expect(gpx).toContain('<desc>Объектов: 3</desc>');
  });

  it('экранирует XML в имени и описании', () => {
    const gpx = renderGeoGpx([
      {
        name: 'Родник <Серебряный> & Ко',
        description: '1 < 2 & "кавычки"',
        typeName: 'Родник',
        geometry: { type: 'Point', coordinates: [105.6, 51.75] },
      },
    ]);

    expect(gpx).toContain('<name>Родник &lt;Серебряный&gt; &amp; Ко</name>');
    expect(gpx).toContain('<desc>1 &lt; 2 &amp; &quot;кавычки&quot;</desc>');
    expect(gpx).not.toContain('<Серебряный>');
  });
});

describe('parseBbox', () => {
  it('разбирает четыре числа', () => {
    expect(parseBbox('104.5,51.5,110.5,56.5')).toEqual({
      minLon: 104.5,
      minLat: 51.5,
      maxLon: 110.5,
      maxLat: 56.5,
    });
  });

  it('без bbox и с мусором — 400', () => {
    expect(() => parseBbox(undefined)).toThrow(/bbox/);
    expect(() => parseBbox('1,2,3')).toThrow(/четырёх/);
    expect(() => parseBbox('110,51,104,56')).toThrow(/границ/);
    expect(() => parseBbox('104,51,110,95')).toThrow(/границ/);
  });
});

describe('parseTypeCodes', () => {
  it('без параметра — все типы, пустой параметр — ни одного, дубли убираются', () => {
    expect(parseTypeCodes(undefined)).toBeNull();
    expect(parseTypeCodes('')).toEqual([]);
    expect(parseTypeCodes(' , ')).toEqual([]);
    expect(parseTypeCodes('trail, hut, trail')).toEqual(['trail', 'hut']);
  });
});

import { describe, expect, it } from 'vitest';

import { parseNakarteTracksPayload } from './nakarte-track';
import {
  MAX_MAP_POINTS,
  countPoints,
  fitMapPosition,
  parseTrackGpx,
  parseUploadedGpx,
  parseUploadedGpxWithElevations,
  renderTrackGpx,
  simplifySegments,
  trackBbox,
} from './trip-tracks.gpx';
import { buildTracksMapUrlFromGeometry } from './trip-tracks.link';

/**
 * Геометрия трека и GPX (12.12.2026).
 *
 * Настоящий ответ `tracks.nakarte.me/track/<ключ>`: имя «12.08», 464 точки,
 * рамка 53.79889…53.87116 / 88.95315…89.08529. На нём проверяем, что по
 * ключу действительно приходит трек, а не только имя, — именно на этом
 * держится «храним GPX у себя».
 */
const REAL_TRACK =
  'RAoECAMQARLjCAoFMTIuMDgStgcK0wPgu7ICBA0ADxUVDVEXFSkVBQ0PAh01GysfHScTCxsPIwMKFRkZGwcZDQcxEy8RHxMRAQYFAAUNBw8TDQkFARkbBRUPBA8JAAcDDQAPBgAEARcDCx8RCwUJEw0TDTMPBQEPDQsFDSERBwALEwcPAQ0FBycJAgUDBAUaAgMCAwsFTR8dRRkXCwEJJQQABwILAQsFDxMXCQQPExEIBwAFBBERAg8GDAAIBAsPGSUTBRkNCQkbFw8lIwIJAScRGwcXCQ0TCRcpFx0ZGT0VFycZHR0RHxEFGwsJBwIDBQIFAQ0JBgIDFQsHGQQLBxMPCRENBwdBAzUJFU8rFRMVAQUPEwMLGQkXFxUVHRMbEystDTEFIwAZDSMNDQkhDQsACQ8LCQk7DQADCxUNFSUPIRUjCx0PCQslFxsVGREbFRUlBQwCChUNCxUHDREHDQEFAAcDBA0PAhcHGQMLEQ8TGzUdCwAHBAMHAAcLAQsFCRELCwIHGwAVCw8BFwkNCwMBBQkMAQcCCAIRAAcHFwsNDQ8LBxEbBQAPCwEHAQQMBAUCCQALJwkNAxMCBwoPAhEFAQsDBAMhAgcLDw0ACQMHCAIHDw0PDxELDRURFwsRCQcFKw8NDwUICRLdA_bl-gMFWyEzlQFhKXsbDwkTIwVbM8UBawAXCwMZDxUdI0MrLx8LAgkGCQ8ZWw85BRcTOz1dIREBMQsjNVkhHy1TQxkvLyc3MxEjJRM1ZxE_GQ83LQc9DSctHSEhIR2ZAWcNS10fERkfhwEjKykzFxc_JScxJW1BExk9GVejAT8JHR8VHZ8BWxEZGS1DIysjORsZES0TIzEjIU0vJSUhDx8VCxURR31PNQ8JHR8xKykfRQcnIykTCTMlJz1vOykxWzEVAiNDLSsvE0UbDx8XHxsTVyMTHSc3JQVFIy0JFSUbJyNpWxVTXS0rWx0zBS0LEwcHGyEpU50BE4kBJQ1FLUUdGwkLBg8HBwcLHxsRKxEZFyNDJRNzEz8LGx0jHw8bO00XKSclJSsjbxcOCBIcAh4oBDQGGBoYFAAFHgkXGQMKBgcQAAZ2YlhaLIIBIiomGihSUiIiIkAcXh4YQjJMGBYKFg42TEZCOCQQDgwqFhgwHggeChYmECAuQBIWJhIwDBomKgY4HBAmEhQSQiAUCBoEGDYOMAoSPE4eIjgePiZCGh4oIhgKRiIKggEgOkoUGA5GKEImQBweFDZAHCIiICBCIhoMHBgkFBgiKhImFhwOJAooKBAWEQIGDxEVCRqgAQjQnbICEMy9-gMaIQj8HRD8JxoZ0L_RgNC40Y7RgiDQotCw0LnQttC10YHRgxoQCPobEPoiGgjQsdGA0L7QtBopCI0LENc1GiHQv9GA0LjRjtGCINCf0L7QtNC90LXQsdC10YHQvdGL0LkaDgi_FhCfCxoG0YIv0YEgGiQIoRgQ_wkaHNC-0LcuINCS0YvQv9GD0YHQutC90LjQutC-0Lv=';

describe('parseNakarteTracksPayload', () => {
  it('достаёт из ключа весь трек: имя, 464 точки и рамку', () => {
    const [track] = parseNakarteTracksPayload(REAL_TRACK);

    expect(track).toBeDefined();
    expect(track?.trackName).toBe('12.08');
    expect(countPoints(track?.segments ?? [])).toBe(464);

    const bbox = trackBbox(track?.segments ?? []);
    expect(bbox?.minLat).toBeCloseTo(53.79889, 3);
    expect(bbox?.maxLat).toBeCloseTo(53.87116, 3);
    expect(bbox?.minLng).toBeCloseTo(88.95315, 3);
    expect(bbox?.maxLng).toBeCloseTo(89.08529, 3);
  });

  it('ключ с двумя треками даёт два трека', () => {
    const tracks = parseNakarteTracksPayload(`${REAL_TRACK}/${REAL_TRACK}`);

    expect(tracks).toHaveLength(2);
    expect(tracks.every((track) => track.segments.length > 0)).toBe(true);
  });
});

describe('parseUploadedGpx', () => {
  it('читает trkpt в любом порядке и без trkseg', () => {
    const xml = `<gpx><trk><trkseg>
      <trkpt lon='103.6' lat='51.5'><ele>500</ele></trkpt>
      <trkpt lat="51.51" lon="103.61"/>
    </trkseg></trk></gpx>`;

    expect(parseUploadedGpx(xml)).toEqual([
      [
        { lat: 51.5, lng: 103.6 },
        { lat: 51.51, lng: 103.61 },
      ],
    ]);
  });

  it('файл без сегментов считается одним сегментом', () => {
    const xml = `<gpx><trkpt lat="51.5" lon="103.6"/><trkpt lat="51.6" lon="103.7"/></gpx>`;

    expect(parseUploadedGpx(xml)).toHaveLength(1);
    expect(parseUploadedGpx(xml)[0]).toHaveLength(2);
  });

  it('точки вне диапазона выбрасываются', () => {
    const xml = `<gpx><trkpt lat="91" lon="103.6"/><trkpt lat="51.5" lon="200"/><trkpt lat="51.6" lon="103.7"/></gpx>`;

    expect(parseUploadedGpx(xml)).toEqual([
      [{ lat: 51.6, lng: 103.7 }],
    ]);
  });

  it('читает высоты <ele> и оставляет пропуски на своих вершинах', () => {
    const xml = `<gpx><trk><trkseg>
      <trkpt lon='103.6' lat='51.5'><ele>500</ele></trkpt>
      <trkpt lat="51.51" lon="103.61"/>
      <trkpt lat="51.52" lon="103.62"><ele> 510.5 </ele><time>2026-12-22T00:00:00Z</time></trkpt>
      <trkpt lat="91" lon="103.63"><ele>999</ele></trkpt>
      <trkpt lat="51.53" lon="103.64"><ele></ele></trkpt>
    </trkseg></trk></gpx>`;

    expect(parseUploadedGpxWithElevations(xml)).toEqual([
      {
        points: [
          { lat: 51.5, lng: 103.6 },
          { lat: 51.51, lng: 103.61 },
          { lat: 51.52, lng: 103.62 },
          { lat: 51.53, lng: 103.64 },
        ],
        elevations: [500, null, 510.5, null],
      },
    ]);
  });

  it('самозакрывающийся trkpt и файл без trkseg не ломают высоты', () => {
    const selfClosed = `<gpx><trkpt lat="51.5" lon="103.6"/><trkpt lat="51.6" lon="103.7"><ele>42</ele></trkpt></gpx>`;

    expect(parseUploadedGpxWithElevations(selfClosed)).toEqual([
      {
        points: [
          { lat: 51.5, lng: 103.6 },
          { lat: 51.6, lng: 103.7 },
        ],
        elevations: [null, 42],
      },
    ]);
    // Прежний вид для походов и маршрутов высоты в точки не добавляет.
    expect(parseUploadedGpx(selfClosed)).toEqual([
      [
        { lat: 51.5, lng: 103.6 },
        { lat: 51.6, lng: 103.7 },
      ],
    ]);
  });
});

describe('GPX', () => {  const segments = [
    [
      { lat: 51.5, lng: 103.6 },
      { lat: 51.51, lng: 103.61 },
    ],
    [{ lat: 51.52, lng: 103.62 }],
  ];

  it('пишет GPX с нашим именем и читает его обратно', () => {
    const xml = renderTrackGpx('Пешая & часть', segments);
    expect(xml).toContain('<name>Пешая &amp; часть</name>');
    expect(parseTrackGpx(xml)).toEqual(segments);
  });

  it('прореживает длинный трек, сохраняя первую и последнюю точки', () => {
    const long = Array.from({ length: 5000 }, (_, index) => ({
      lat: 51.5 + index * 0.0001,
      lng: 103.6 + index * 0.0001,
    }));

    const simplified = simplifySegments([long], MAX_MAP_POINTS);

    expect(countPoints(simplified)).toBeLessThanOrEqual(MAX_MAP_POINTS);
    expect(simplified[0]?.[0]).toEqual(long[0]);
    expect(simplified[0]?.at(-1)).toEqual(long.at(-1));
  });

  it('положение карты — центр рамки и целый зум', () => {
    const position = fitMapPosition({
      minLat: 51.5,
      maxLat: 51.6,
      minLng: 103.6,
      maxLng: 103.7,
    });

    expect(position).toMatch(/^\d+\/51\.55000\/103\.65000$/);
    expect(Number(position.split('/')[0])).toBeGreaterThan(8);
  });
});

describe('buildTracksMapUrlFromGeometry', () => {
  it('складывает два трека в nktj с нашими именами и общей рамкой', () => {
    const url = buildTracksMapUrlFromGeometry([
      {
        name: 'Пешая часть',
        segments: [[{ lat: 51.5, lng: 103.6 }, { lat: 51.6, lng: 103.7 }]],
      },
      {
        name: 'Сплав',
        segments: [[{ lat: 51.7, lng: 103.8 }, { lat: 51.8, lng: 103.9 }]],
      },
    ]);

    expect(url).not.toBeNull();
    expect(url).toContain('min=2/1/1/1');
    expect(url).toContain('m=');

    const hash = new URL(url!).hash.replace(/^#/, '');
    const nktj = hash
      .split('&')
      .find((part) => part.startsWith('nktj='))
      ?.slice('nktj='.length);

    const tracks = JSON.parse(
      Buffer.from(nktj!, 'base64url').toString('utf8'),
    ) as Array<{ n: string; t: Array<Array<[number, number]>> }>;

    expect(tracks.map((track) => track.n)).toEqual(['Пешая часть', 'Сплав']);
    expect(tracks[0]?.t[0]).toEqual([
      [51.5, 103.6],
      [51.6, 103.7],
    ]);
  });

  it('без точек карты нет', () => {
    expect(
      buildTracksMapUrlFromGeometry([{ name: 'Пусто', segments: [] }]),
    ).toBeNull();
  });

  it('цвет слоя уходит в nktj как c', () => {
    const url = buildTracksMapUrlFromGeometry([
      {
        name: 'Сплав',
        segments: [
          [
            { lat: 51.5, lng: 103.6 },
            { lat: 51.6, lng: 103.7 },
          ],
        ],
        color: 2,
      },
    ]);

    const hash = new URL(url!).hash.replace(/^#/, '');
    const nktj = hash
      .split('&')
      .find((part) => part.startsWith('nktj='))
      ?.slice('nktj='.length);
    const tracks = JSON.parse(
      Buffer.from(nktj!, 'base64url').toString('utf8'),
    ) as Array<{ c?: number }>;

    expect(tracks[0]?.c).toBe(2);
  });
});

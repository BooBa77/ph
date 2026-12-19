import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  NakarteTrackService,
  parseNakarteTrackPayload,
  parseNakarteTracksPayload,
  singleTrackPoint,
  stripTrackSuffix,
} from './nakarte-track';

/**
 * Трек nakarte: имя и точка из `nktl` (05.12.2026).
 *
 * Образец — настоящий ответ `tracks.nakarte.me/track/THxuSI7lKAIQNKR-0UPIMg`
 * из ссылки исследователя: url-safe base64, версия 4, protobuf с именем
 * трека «Ушаковское кольцо ТРЕК» и путевой точкой «Ушаковское кольцо».
 * Тест фиксирует не только имя, но и координаты: они приходят дельтой
 * от средней точки, и ошибка в единицах (`arcUnit`) увела бы объект
 * на сотни километров.
 */
const TRACK =
  'RAoCEAESXQoq0KPRiNCw0LrQvtCy0YHQutC-0LUg0LrQvtC70YzRhtC-INCi0KDQldCaGi8I0sKpAhDCqtEEGiMaIdCj0YjQsNC60L7QstGB0LrQvtC1INC60L7Qu9GM0YbQvg==';

describe('parseNakarteTrackPayload', () => {
  it('берёт имя точки, имя трека и координаты', () => {
    const track = parseNakarteTrackPayload(TRACK);

    expect(track).not.toBeNull();
    expect(track?.trackName).toBe('Ушаковское кольцо ТРЕК');
    expect(track?.pointName).toBe('Ушаковское кольцо');
    expect(track?.name).toBe('Ушаковское кольцо');
    expect(track?.lat).toBeCloseTo(52.29855, 4);
    expect(track?.lng).toBeCloseTo(104.29668, 4);
  });

  it('служебный суффикс « ТРЕК» снимается, обычное имя — нет', () => {
    expect(stripTrackSuffix('Ушаковское кольцо ТРЕК')).toBe(
      'Ушаковское кольцо',
    );
    expect(stripTrackSuffix('Ушаковское кольцо')).toBe('Ушаковское кольцо');
  });

  it('берёт первый пригодный фрагмент из последовательности', () => {
    const track = parseNakarteTrackPayload(`AAAA/${TRACK}`);

    expect(track?.name).toBe('Ушаковское кольцо');
  });

  it('битый ответ — null, а не исключение', () => {
    expect(parseNakarteTrackPayload('')).toBeNull();
    expect(parseNakarteTrackPayload('AAAA')).toBeNull();
    expect(parseNakarteTrackPayload('%%%')).toBeNull();
  });
});

/**
 * Точка, сохранённая на nakarte треком: ключ из ссылки пользователя
 * 19.12.2026 (`New track`, одна путевая точка «001», сегментов нет).
 */
const SINGLE_POINT_TRACK = 'RAoECAEQARIeCglOZXcgdHJhY2saEQiAhqUCEOSD0AQaBRoDMDAx';

describe('singleTrackPoint', () => {
  it('одна путевая точка без сегментов — это точка', () => {
    const tracks = parseNakarteTracksPayload(SINGLE_POINT_TRACK);

    expect(tracks).toHaveLength(1);
    expect(tracks[0]?.segments).toEqual([]);
    expect(tracks[0]?.waypoints).toHaveLength(1);

    const point = singleTrackPoint(tracks);
    expect(point?.lat).toBeCloseTo(51.512149, 5);
    expect(point?.lng).toBeCloseTo(104.067699, 5);
  });

  it('линия, несколько точек и несколько треков — не точка', () => {
    const line = {
      trackName: 'Линия',
      pointName: null,
      segments: [
        [
          { lat: 51.5, lng: 103.5 },
          { lat: 51.6, lng: 103.6 },
        ],
      ],
      waypoints: [],
    };
    const twoWaypoints = {
      trackName: null,
      pointName: null,
      segments: [],
      waypoints: [
        { lat: 51.5, lng: 103.5, name: 'Первая' },
        { lat: 51.6, lng: 103.6, name: 'Вторая' },
      ],
    };

    expect(singleTrackPoint([line])).toBeNull();
    expect(singleTrackPoint([twoWaypoints])).toBeNull();
    expect(singleTrackPoint(null)).toBeNull();
    expect(singleTrackPoint([])).toBeNull();
    expect(
      singleTrackPoint([
        ...parseNakarteTracksPayload(SINGLE_POINT_TRACK),
        ...parseNakarteTracksPayload(SINGLE_POINT_TRACK),
      ]),
    ).toBeNull();
  });

  it('единственный пункт сегмента без путевых точек — тоже точка', () => {
    expect(
      singleTrackPoint([
        {
          trackName: null,
          pointName: null,
          segments: [[{ lat: 51.5, lng: 103.5 }]],
          waypoints: [],
        },
      ]),
    ).toEqual({ lat: 51.5, lng: 103.5 });
  });
});

describe('NakarteTrackService', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('отдаёт разобранный трек из сети', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        headers: { get: () => null },
        text: async () => TRACK,
      }),
    );

    const service = new NakarteTrackService();
    const track = await service.resolve('THxuSI7lKAIQNKR-0UPIMg');

    expect(track?.name).toBe('Ушаковское кольцо');
    expect(fetch).toHaveBeenCalledWith(
      'https://tracks.nakarte.me/track/THxuSI7lKAIQNKR-0UPIMg',
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
  });

  it('сеть ответила ошибкой — null, вызывающий решает сам', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockRejectedValue(new Error('network is down')),
    );

    const service = new NakarteTrackService();

    await expect(service.resolve('track-id')).resolves.toBeNull();
  });

  it('пока запрос в полёте, второй вызов не идёт в сеть', async () => {
    let release: (value: unknown) => void = () => undefined;
    const response = new Promise((resolve) => {
      release = resolve;
    });

    vi.stubGlobal('fetch', vi.fn().mockReturnValue(response));

    const service = new NakarteTrackService();
    const first = service.resolve('same-track');
    const second = service.resolve('same-track');

    release({
      ok: true,
      headers: { get: () => null },
      text: async () => TRACK,
    });

    await Promise.all([first, second]);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});

import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { TripParticipant } from './entities/trip-participant.entity';
import { parseTrackGpx, renderTrackGpx } from './trip-tracks.gpx';
import { TripTracksService } from './trip-tracks.service';
import { buildZip } from './track-file';
import type { DataSource } from 'typeorm';
import type { StorageService } from '../storage/storage.service';
import type { NakarteTrackService } from './nakarte-track';
import type { TripEventsService } from './trip-events.service';
import type { TripsService } from './trips.service';

/**
 * Треки похода (12.12.2026).
 *
 * Проверяем права (участник, приглашённый, отказавшийся, чужой, автор
 * похода), видимость (гость — только одобренные, участник — ещё и свои),
 * одобрение, правку описания и способа перемещения, удаление и карту.
 */
const TRIP_ID = '1674';
const AUTHOR = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
const MEMBER = '9c858901-8a57-4791-81fe-4c455b099bc9';
const OTHER = 'c4a1d1c2-3333-4333-8333-333333333333';

interface Row {
  id: string;
  name: string;
  nakarteUrl: string;
  movementType: string | null;
  description: string | null;
  createdAt: string;
  approvedAt: string | null;
  approvedBy: string | null;
  authorUserId: string;
  displayName: string;
  avatarUrl: string | null;
  geometry: string | null;
}

function row(overrides: Partial<Row> = {}): Row {
  return {
    id: '5',
    name: 'Пешая часть',
    nakarteUrl: 'https://nakarte.me/#m=12/51.5/103.6&nktl=walk_KEY',
    movementType: null,
    description: null,
    createdAt: '2026-12-12T08:00:00.000Z',
    approvedAt: null,
    approvedBy: null,
    authorUserId: MEMBER,
    displayName: 'Михаил',
    avatarUrl: null,
    geometry: null,
    ...overrides,
  };
}

describe('TripTracksService', () => {
  let service: TripTracksService;
  let manager: { findOne: ReturnType<typeof vi.fn> };
  let dataSource: {
    manager: typeof manager;
    query: ReturnType<typeof vi.fn>;
  };
  let trips: { getVisibleTrip: ReturnType<typeof vi.fn> };
  let events: { emitTracks: ReturnType<typeof vi.fn> };
  let storage: {
    readTrackGpx: ReturnType<typeof vi.fn>;
    saveTrackGpx: ReturnType<typeof vi.fn>;
    deleteTrackGpx: ReturnType<typeof vi.fn>;
  };
  let nakarteTracks: { resolveGeometry: ReturnType<typeof vi.fn> };

  beforeEach(() => {
    manager = { findOne: vi.fn() };
    dataSource = { manager, query: vi.fn().mockResolvedValue([]) };
    trips = {
      // По умолчанию — завершённый поход: прежние тесты треков
      // проверяют итоговую фазу (`result`). Планируемая фаза — в тестах
      // ниже через `openTrip()`.
      getVisibleTrip: vi.fn().mockResolvedValue({
        id: TRIP_ID,
        organizerUserId: AUTHOR,
        completedAt: '2026-12-12T10:00:00.000Z',
        cancelledAt: null,
      }),
    };
    events = { emitTracks: vi.fn() };
    storage = {
      readTrackGpx: vi.fn().mockResolvedValue(null),
      saveTrackGpx: vi.fn().mockResolvedValue({ filePath: '/tmp/track.gpx' }),
      deleteTrackGpx: vi.fn().mockResolvedValue(true),
    };
    nakarteTracks = { resolveGeometry: vi.fn().mockResolvedValue(null) };

    service = new TripTracksService(
      dataSource as unknown as DataSource,
      trips as unknown as TripsService,
      events as unknown as TripEventsService,
      storage as unknown as StorageService,
      nakarteTracks as unknown as NakarteTrackService,
    );
  });

  /** Статус участия смотрящего (и автора строк по умолчанию). */
  function participant(status: string | null): void {
    manager.findOne.mockImplementation(async (entity: unknown) =>
      entity === TripParticipant && status !== null ? { status } : null,
    );
  }

  /** Незавершённый поход: секция показывает планируемые треки. */
  function openTrip(): void {
    trips.getVisibleTrip.mockResolvedValue({
      id: TRIP_ID,
      organizerUserId: AUTHOR,
      completedAt: null,
      cancelledAt: null,
    });
  }

  /** Ответы базы: список треков. */
  function rows(value: Row[]): void {
    dataSource.query.mockImplementation(async (sql: string) =>
      sql.includes('FROM trip_tracks t') ? value : [],
    );
  }

  it('гость видит только одобренные треки и карту из них', async () => {
    participant(null);
    rows([
      row({ id: '1', approvedAt: '2026-12-12T09:00:00.000Z', approvedBy: AUTHOR }),
      row({ id: '2', authorUserId: OTHER, nakarteUrl: 'https://nakarte.me/#nktl=pending' }),
    ]);

    const tracks = await service.getTracks(
      '7f1f0f1e-1111-4111-8111-111111111111',
      Number(TRIP_ID),
    );

    expect(tracks.canAdd).toBe(false);
    expect(tracks.canManage).toBe(false);
    expect(tracks.tracks.map((item) => item.id)).toEqual(['1']);
    // Гость объекты не правит: это дело автора трека и автора похода.
    expect(tracks.tracks[0]?.canEdit).toBe(false);
    expect(tracks.mapUrl).toContain('nktl=walk_KEY');
    expect(tracks.mapUrl).not.toContain('pending');
  });

  it('участник видит свои неодобренные и все одобренные, но не чужие неодобренные', async () => {
    participant('going');
    rows([
      row({
        id: '1',
        authorUserId: OTHER,
        approvedAt: '2026-12-12T09:00:00.000Z',
        approvedBy: AUTHOR,
      }),
      row({ id: '2', authorUserId: MEMBER }),
      row({ id: '3', authorUserId: OTHER }),
    ]);

    const tracks = await service.getTracks(MEMBER, Number(TRIP_ID));

    expect(tracks.canAdd).toBe(true);
    expect(tracks.canManage).toBe(false);
    expect(tracks.tracks.map((item) => item.id)).toEqual(['1', '2']);
    expect(tracks.tracks.every((item) => item.canManage === false)).toBe(true);
    // Объекты на своём треке участник указывает сам (12.12.2026),
    // на чужом принятом — нет: это дело автора того трека и автора похода.
    expect(tracks.tracks.find((item) => item.id === '2')?.canEdit).toBe(true);
    expect(tracks.tracks.find((item) => item.id === '1')?.canEdit).toBe(false);
  });

  it('автор похода видит все треки и управляет ими', async () => {
    participant(null);
    rows([
      row({ id: '1' }),
      row({ id: '2', authorUserId: OTHER }),
    ]);

    const tracks = await service.getTracks(AUTHOR, Number(TRIP_ID));

    expect(tracks.canAdd).toBe(true);
    expect(tracks.canManage).toBe(true);
    expect(tracks.tracks).toHaveLength(2);
    expect(tracks.tracks.every((item) => item.canManage)).toBe(true);
  });

  it('участник добавляет трек: имя обрезается, событие tracks', async () => {
    participant('going');
    rows([row({ id: '9' })]);
    dataSource.query.mockImplementation(async (sql: string) => {
      if (sql.includes('FROM trip_tracks t')) return [row({ id: '9' })];
      return [];
    });

    const tracks = await service.addTrack(MEMBER, Number(TRIP_ID), {
      name: '  Пешая часть  ',
      nakarteUrl: 'https://nakarte.me/#m=12/51.5/103.6&nktl=walk_KEY',
    });

    expect(dataSource.query).toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO trip_tracks'),
      [
        TRIP_ID,
        MEMBER,
        'Пешая часть',
        'https://nakarte.me/#m=12/51.5/103.6&nktl=walk_KEY',
        // Завершённый поход: итоговая фаза, трек участника ждёт решения.
        'result',
        false,
      ],
    );
    expect(events.emitTracks).toHaveBeenCalledWith(TRIP_ID, MEMBER);
    expect(tracks.tracks).toHaveLength(1);
  });

  it('трек автора похода принимается сразу — без «на рассмотрении»', async () => {
    participant(null);
    rows([
      row({
        id: '9',
        authorUserId: AUTHOR,
        approvedAt: '2026-12-12T09:00:00.000Z',
        approvedBy: AUTHOR,
      }),
    ]);

    const tracks = await service.addTrack(AUTHOR, Number(TRIP_ID), {
      name: 'Пешая часть',
      nakarteUrl: 'https://nakarte.me/#m=12/51.5/103.6&nktl=walk_KEY',
    });

    expect(dataSource.query).toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO trip_tracks'),
      [
        TRIP_ID,
        AUTHOR,
        'Пешая часть',
        'https://nakarte.me/#m=12/51.5/103.6&nktl=walk_KEY',
        'result',
        // Автор похода сам решает — трек сразу принят и попадает на карту.
        true,
      ],
    );
    expect(tracks.mapUrl).not.toBeNull();
  });

  it('карта «Гостевой» строится из геометрии PostGIS, даже без GPX-файла', async () => {
    participant(null);
    storage.readTrackGpx.mockResolvedValue(null);
    rows([
      row({
        id: '31',
        approvedAt: '2026-12-12T09:00:00.000Z',
        approvedBy: AUTHOR,
        geometry: JSON.stringify({
          type: 'LineString',
          coordinates: [
            [103.6, 51.5],
            [103.7, 51.6],
          ],
        }),
      }),
    ]);

    const tracks = await service.getTracks(AUTHOR, Number(TRIP_ID));

    expect(tracks.mapUrl).toContain('nktj=');
    expect(tracks.mapUrl).not.toContain('nktl=');
    expect(tracks.tracks[0]?.hasGpx).toBe(false);
  })

  it('добавляет трек с геометрией: сохраняет GPX и строит карту по ней', async () => {
    participant(null);
    nakarteTracks.resolveGeometry.mockResolvedValue([
      {
        trackName: 'Пешая часть',
        pointName: null,
        segments: [
          [
            { lat: 51.5, lng: 103.6 },
            { lat: 51.6, lng: 103.7 },
          ],
        ],
        waypoints: [],
      },
    ]);
    storage.readTrackGpx.mockResolvedValue(
      Buffer.from(
        renderTrackGpx('Пешая часть', [
          [
            { lat: 51.5, lng: 103.6 },
            { lat: 51.6, lng: 103.7 },
          ],
        ]),
      ),
    );
    dataSource.query.mockImplementation(async (sql: string) => {
      if (sql.includes('INSERT INTO trip_tracks')) return [{ id: '9' }];
      if (sql.includes('FROM trip_tracks t')) {
        return [
          row({
            id: '9',
            authorUserId: AUTHOR,
            approvedAt: '2026-12-12T09:00:00.000Z',
            approvedBy: AUTHOR,
          }),
        ];
      }
      return [];
    });

    const tracks = await service.addTrack(AUTHOR, Number(TRIP_ID), {
      name: 'Пешая часть',
      nakarteUrl: 'https://nakarte.me/#m=12/51.5/103.6&nktl=walk_KEY',
    });

    expect(storage.saveTrackGpx).toHaveBeenCalledWith(
      TRIP_ID,
      '9',
      expect.any(Buffer),
    );
    // Карта собрана из нашей геометрии: имена наши, рамка по обоим трекам.
    expect(tracks.mapUrl).toContain('nktj=');
    expect(tracks.mapUrl).not.toContain('nktl=');
    expect(tracks.tracks[0]?.hasGpx).toBe(true);
  });

  it('ссылка с несколькими треками не принимается: в ней старые треки', async () => {
    participant('going');
    nakarteTracks.resolveGeometry.mockResolvedValue([
      { trackName: 'Пешая часть', pointName: null, segments: [], waypoints: [] },
      { trackName: 'Сплав', pointName: null, segments: [], waypoints: [] },
    ]);

    await expect(
      service.addTrack(MEMBER, Number(TRIP_ID), {
        name: 'Сплав',
        nakarteUrl: 'https://nakarte.me/#nktl=two_tracks',
      }),
    ).rejects.toThrow('В ссылке несколько треков: Пешая часть, Сплав');

    expect(dataSource.query).not.toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO trip_tracks'),
      expect.anything(),
    );
  });

  it('ссылка без ключа трека не принимается — нечего сохранять', async () => {
    participant('going');

    await expect(
      service.addTrack(MEMBER, Number(TRIP_ID), {
        name: 'Пешая часть',
        nakarteUrl: 'https://nakarte.me/#m=12/51.5/103.6',
      }),
    ).rejects.toThrow('В ссылке нет трека');

    expect(dataSource.query).not.toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO trip_tracks'),
      expect.anything(),
    );
  });

  it('добавляет трек файлом GPX и сохраняет наш файл', async () => {
    participant('going');
    const gpx = renderTrackGpx('Файл', [
      [
        { lat: 51.5, lng: 103.6 },
        { lat: 51.6, lng: 103.7 },
      ],
    ]);
    storage.readTrackGpx.mockResolvedValue(Buffer.from(gpx));
    dataSource.query.mockImplementation(async (sql: string) => {
      if (sql.includes('INSERT INTO trip_tracks')) return [{ id: '10' }];
      if (sql.includes('FROM trip_tracks t')) return [row({ id: '9' })];
      return [];
    });

    const tracks = await service.addGpxTrack(
      MEMBER,
      Number(TRIP_ID),
      'Файл',
      Buffer.from(gpx),
    );

    expect(dataSource.query).toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO trip_tracks'),
      [TRIP_ID, MEMBER, 'Файл', '', 'result', false],
    );
    expect(storage.saveTrackGpx).toHaveBeenCalledWith(
      TRIP_ID,
      '10',
      expect.any(Buffer),
    );
    // Обе копии геометрии: файл для скачивания и PostGIS для карты/«Троп».
    expect(dataSource.query).toHaveBeenCalledWith(
      expect.stringContaining('ST_GeomFromGeoJSON'),
      ['10', expect.stringContaining('LineString')],
    );
    expect(tracks.tracks).toHaveLength(1);
  });

  it('читает KML и KMZ (только геометрия) и сохраняет наш GPX', async () => {
    participant('going');
    const kml = `<kml xmlns="http://www.opengis.net/kml/2.2"><Document>
      <Placemark><name>Линия</name>
        <LineString><coordinates>103.6,51.5 103.7,51.6</coordinates></LineString>
      </Placemark></Document></kml>`;
    const kmz = buildZip([
      { name: 'doc.kml', data: Buffer.from(kml, 'utf8') },
      { name: 'files/photo.jpg', data: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]) },
    ]);

    let saved = '';
    storage.saveTrackGpx.mockImplementation(
      async (_tripId: string, _trackId: string, data: Buffer) => {
        saved = data.toString('utf8');
        return { filePath: '/tmp/track.gpx' };
      },
    );
    let inserted = 0;
    dataSource.query.mockImplementation(async (sql: string) => {
      if (sql.includes('INSERT INTO trip_tracks')) {
        inserted += 1;
        return [{ id: String(10 + inserted) }];
      }
      if (sql.includes('FROM trip_tracks t')) return [row({ id: '9' })];
      return [];
    });

    await service.addGpxTrack(
      MEMBER,
      Number(TRIP_ID),
      'Из KML',
      Buffer.from(kml),
    );
    expect(parseTrackGpx(saved)[0]).toHaveLength(2);
    expect(saved).toContain('<trkpt lat="51.5000000" lon="103.6000000"/>');

    await service.addGpxTrack(MEMBER, Number(TRIP_ID), 'Из KMZ', kmz);
    const segments = parseTrackGpx(saved);
    expect(segments[0]).toHaveLength(2);
    // Фото из KMZ в походы не попадают — только геометрия.
    expect(saved).not.toContain('JFIF');
    expect(saved).toContain('Из KMZ');
  });

  it('не-GPX и файл без трека не принимаются', async () => {
    participant('going');

    await expect(
      service.addGpxTrack(MEMBER, Number(TRIP_ID), 'Файл', Buffer.from('нет')),
    ).rejects.toThrow('нужен файл GPX или KMZ');

    const onePoint = renderTrackGpx('Точка', [[{ lat: 51.5, lng: 103.6 }]]);
    await expect(
      service.addGpxTrack(
        MEMBER,
        Number(TRIP_ID),
        'Точка',
        Buffer.from(onePoint),
      ),
    ).rejects.toThrow('нужны хотя бы две точки');

    expect(dataSource.query).not.toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO trip_tracks'),
      expect.anything(),
    );
  });

  it('старым трекам добирает GPX при показе секции', async () => {
    participant(null);
    let saved: Buffer | null = null;
    storage.readTrackGpx.mockImplementation(async () => saved);
    storage.saveTrackGpx.mockImplementation(
      async (_tripId: string, _trackId: string, data: Buffer) => {
        saved = data;
        return { filePath: '/tmp/track.gpx' };
      },
    );
    nakarteTracks.resolveGeometry.mockResolvedValue([
      {
        trackName: 'Пешка',
        pointName: null,
        segments: [
          [
            { lat: 51.5, lng: 103.6 },
            { lat: 51.6, lng: 103.7 },
          ],
        ],
        waypoints: [],
      },
    ]);
    rows([
      row({
        id: '22',
        name: 'Пешка',
        approvedAt: '2026-12-12T09:00:00.000Z',
        approvedBy: AUTHOR,
      }),
    ]);

    const tracks = await service.getTracks(AUTHOR, Number(TRIP_ID));

    expect(storage.saveTrackGpx).toHaveBeenCalledWith(
      TRIP_ID,
      '22',
      expect.any(Buffer),
    );
    expect(tracks.mapUrl).toContain('nktj=');
    expect(tracks.tracks[0]?.name).toBe('Пешка');
  });

  it('приглашённый, отказавшийся и посторонний трек не добавляют — 403', async () => {    for (const status of ['invited', 'declined', null]) {
      participant(status);

      await expect(
        service.addTrack(MEMBER, Number(TRIP_ID), {
          name: 'Сплав',
          nakarteUrl: 'https://nakarte.me/#nktl=raft_KEY',
        }),
      ).rejects.toBeInstanceOf(ForbiddenException);
    }

    expect(dataSource.query).not.toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO trip_tracks'),
      expect.anything(),
    );
  });

  it('пустое имя и чужая ссылка — 400, вставки нет', async () => {
    participant('going');

    await expect(
      service.addTrack(MEMBER, Number(TRIP_ID), {
        name: '   ',
        nakarteUrl: 'https://nakarte.me/#nktl=walk_KEY',
      }),
    ).rejects.toThrow('Имя трека не может быть пустым');

    await expect(
      service.addTrack(MEMBER, Number(TRIP_ID), {
        name: 'Сплав',
        nakarteUrl: 'https://example.com/#nktl=raft_KEY',
      }),
    ).rejects.toThrow('Ссылка должна вести на nakarte.me или tracks.nakarte.me');

    expect(dataSource.query).not.toHaveBeenCalled();
  });

  it('автор одобряет трек, повтор не сдвигает дату', async () => {
    participant(null);
    dataSource.query.mockImplementation(async (sql: string) => {
      if (sql.includes('UPDATE trip_tracks')) return [{ id: '5', authorUserId: MEMBER }];
      if (sql.includes('FROM trip_tracks t')) return [row({ id: '5' })];
      return [];
    });

    const tracks = await service.approve(AUTHOR, Number(TRIP_ID), 5);

    expect(dataSource.query).toHaveBeenCalledWith(
      expect.stringContaining('COALESCE(approved_at, now())'),
      [5, TRIP_ID, AUTHOR],
    );
    expect(events.emitTracks).toHaveBeenCalledWith(TRIP_ID, AUTHOR);
    expect(tracks.canManage).toBe(true);
  });

  it('участник и соорганизатор одобрить не могут — 403', async () => {
    participant('going');

    await expect(
      service.approve(MEMBER, Number(TRIP_ID), 5),
    ).rejects.toBeInstanceOf(ForbiddenException);

    expect(events.emitTracks).not.toHaveBeenCalled();
  });

  it('автор пишет описание и способ перемещения; null убирает', async () => {
    participant(null);
    dataSource.query.mockImplementation(async (sql: string) => {
      if (sql.includes('SELECT id,')) return [{ id: '5', authorUserId: MEMBER }];
      if (sql.includes('UPDATE trip_tracks')) return [{ id: '5', authorUserId: MEMBER }];
      if (sql.includes('FROM trip_tracks t')) {
        return [
          row({
            id: '5',
            movementType: 'raft',
            description: 'Сплав по Иркуту',
          }),
        ];
      }
      return [];
    });

    const tracks = await service.updateTrack(AUTHOR, Number(TRIP_ID), 5, {
      description: '  Сплав по Иркуту  ',
      movementType: 'raft',
    });

    const update = dataSource.query.mock.calls.find((call) =>
      String(call[0]).includes('UPDATE trip_tracks'),
    );
    expect(update?.[1]).toEqual([5, TRIP_ID, 'Сплав по Иркуту', 'raft']);
    expect(events.emitTracks).toHaveBeenCalledWith(TRIP_ID, AUTHOR);
    expect(tracks.tracks[0]?.description).toBe('Сплав по Иркуту');
    expect(tracks.tracks[0]?.movementType).toBe('raft');

    // Пустая строка — это «убрать описание», а не пустой текст в карточке.
    dataSource.query.mockClear();
    dataSource.query.mockImplementation(async (sql: string) => {
      if (sql.includes('SELECT id,')) return [{ id: '5', authorUserId: MEMBER }];
      if (sql.includes('UPDATE trip_tracks')) return [{ id: '5', authorUserId: MEMBER }];
      if (sql.includes('FROM trip_tracks t')) return [row({ id: '5' })];
      return [];
    });

    await service.updateTrack(AUTHOR, Number(TRIP_ID), 5, {
      description: '   ',
      movementType: null,
    });

    const cleared = dataSource.query.mock.calls.find((call) =>
      String(call[0]).includes('UPDATE trip_tracks'),
    );
    expect(cleared?.[1]).toEqual([5, TRIP_ID, null, null]);
  });

  it('объекты на своём треке правит его автор; способ — только автор похода', async () => {
    participant('going');

    // MEMBER — автор строки по умолчанию (`row()`), поэтому объекты
    // на своём треке он указывает сам (решение 12.12.2026).
    dataSource.query.mockImplementation(async (sql: string) => {
      if (sql.includes('SELECT id,')) {
        return [{ id: '5', authorUserId: MEMBER }];
      }
      if (sql.includes('UPDATE trip_tracks')) return [{ id: '5', authorUserId: MEMBER }];
      if (sql.includes('FROM trip_tracks t')) {
        return [row({ id: '5', description: '[[object:49]]' })];
      }
      return [];
    });

    const tracks = await service.updateTrack(MEMBER, Number(TRIP_ID), 5, {
      description: '[[object:49]]',
    });

    const update = dataSource.query.mock.calls.find((call) =>
      String(call[0]).includes('UPDATE trip_tracks'),
    );
    expect(update?.[1]).toEqual([5, TRIP_ID, '[[object:49]]']);
    expect(events.emitTracks).toHaveBeenCalledWith(TRIP_ID, MEMBER);
    expect(tracks.tracks[0]?.canEdit).toBe(true);

    // Способ перемещения остаётся решением автора похода.
    await expect(
      service.updateTrack(MEMBER, Number(TRIP_ID), 5, {
        movementType: 'raft',
      }),
    ).rejects.toThrow('Способ перемещения ставит автор похода');

    // Чужой трек участник не правит.
    dataSource.query.mockImplementation(async (sql: string) =>
      sql.includes('SELECT id,')
        ? [{ id: '5', authorUserId: OTHER }]
        : [],
    );
    await expect(
      service.updateTrack(MEMBER, Number(TRIP_ID), 5, {
        description: '[[object:50]]',
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('чужой поход — 404 от getVisibleTrip; несуществующий трек — 404', async () => {
    participant('going');

    trips.getVisibleTrip.mockRejectedValueOnce(new NotFoundException());

    await expect(
      service.getTracks(OTHER, Number(TRIP_ID)),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('автор правит несуществующий трек — 404', async () => {
    participant(null);
    dataSource.query.mockImplementation(async (sql: string) =>
      sql.includes('SELECT id,') ? [] : [],
    );

    await expect(
      service.updateTrack(AUTHOR, Number(TRIP_ID), 404, { description: 'x' }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('автор удаляет трек: событие и 204; повтор без события', async () => {
    participant(null);
    dataSource.query.mockImplementation(async (sql: string) =>
      sql.includes('DELETE FROM trip_tracks') ? [{ id: '5' }] : [],
    );

    await service.remove(AUTHOR, Number(TRIP_ID), 5);

    expect(events.emitTracks).toHaveBeenCalledWith(TRIP_ID, AUTHOR);

    events.emitTracks.mockClear();
    dataSource.query.mockImplementation(async () => []);

    await service.remove(AUTHOR, Number(TRIP_ID), 5);

    expect(events.emitTracks).not.toHaveBeenCalled();
  });

  it('участник удалить трек не может — 403', async () => {
    participant('going');

    await expect(
      service.remove(MEMBER, Number(TRIP_ID), 5),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(events.emitTracks).not.toHaveBeenCalled();
  });

  it('планируемый поход: гость видит треки и скачивает, подписи нет', async () => {
    openTrip();
    participant(null);
    rows([
      row({
        id: '1',
        authorUserId: AUTHOR,
        approvedAt: '2026-12-12T09:00:00.000Z',
        approvedBy: AUTHOR,
      }),
    ]);

    const section = await service.getTracks(
      '7f1f0f1e-1111-4111-8111-111111111111',
      Number(TRIP_ID),
    );

    expect(section.phase).toBe('planned');
    expect(section.canAdd).toBe(false);
    expect(section.canManage).toBe(false);
    // Скачивание гостю доступно, а подпись «как скачать» — участнику.
    expect(section.showDownloadHint).toBe(false);
    expect(section.tracks).toHaveLength(1);
    expect(section.tracks[0]?.canEdit).toBe(false);
    expect(section.mapUrl).toContain('nktl=walk_KEY');
  });

  it('планируемый поход: участник видит подпись, но добавить не может', async () => {
    openTrip();
    participant('going');
    rows([
      row({
        id: '1',
        authorUserId: AUTHOR,
        approvedAt: '2026-12-12T09:00:00.000Z',
        approvedBy: AUTHOR,
      }),
    ]);

    const section = await service.getTracks(MEMBER, Number(TRIP_ID));

    expect(section.phase).toBe('planned');
    expect(section.canAdd).toBe(false);
    expect(section.canManage).toBe(false);
    expect(section.showDownloadHint).toBe(true);
    expect(section.tracks[0]?.canEdit).toBe(false);

    await expect(
      service.addTrack(MEMBER, Number(TRIP_ID), {
        name: 'Сплав',
        nakarteUrl: 'https://nakarte.me/#nktl=raft_KEY',
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);

    expect(dataSource.query).not.toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO trip_tracks'),
      expect.anything(),
    );
  });

  it('планируемый поход: организатор публикует трек сразу принятым', async () => {
    openTrip();
    participant(null);
    dataSource.query.mockImplementation(async (sql: string) => {
      if (sql.includes('INSERT INTO trip_tracks')) return [{ id: '9' }];
      if (sql.includes('FROM trip_tracks t')) {
        return [
          row({
            id: '9',
            authorUserId: AUTHOR,
            approvedAt: '2026-12-12T09:00:00.000Z',
            approvedBy: AUTHOR,
          }),
        ];
      }
      return [];
    });

    const section = await service.addTrack(AUTHOR, Number(TRIP_ID), {
      name: 'Пешая часть',
      nakarteUrl: 'https://nakarte.me/#m=12/51.5/103.6&nktl=walk_KEY',
    });

    expect(dataSource.query).toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO trip_tracks'),
      [
        TRIP_ID,
        AUTHOR,
        'Пешая часть',
        'https://nakarte.me/#m=12/51.5/103.6&nktl=walk_KEY',
        'planned',
        true,
      ],
    );
    expect(section.phase).toBe('planned');
    expect(section.canAdd).toBe(true);
    expect(section.canManage).toBe(true);
    expect(section.showDownloadHint).toBe(true);
    expect(section.tracks[0]).toMatchObject({
      canManage: true,
      canEdit: true,
      approvedAt: '2026-12-12T09:00:00.000Z',
    });
    expect(section.mapUrl).not.toBeNull();
  });

  it('планируемый трек принимать не нужно — 409', async () => {
    openTrip();
    participant(null);

    await expect(
      service.approve(AUTHOR, Number(TRIP_ID), 5),
    ).rejects.toThrow('Планируемый трек публикует организатор');
  });
});

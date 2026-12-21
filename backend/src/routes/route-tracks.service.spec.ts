import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DataSource } from 'typeorm';

import type { StorageService } from '../storage/storage.service';
import type { NakarteTrackService } from '../trips/nakarte-track';
import { renderTrackGpx } from '../trips/trip-tracks.gpx';
import type { RouteEventsService } from './route-events.service';
import { RouteTracksService } from './route-tracks.service';

/**
 * GPS-треки маршрута (21.12.2026).
 *
 * Проверяем права автора маршрута, приём ссылки nakarte и файла
 * GPX/KML/KMZ, поиск геометрии, карту и скачивание GPX. Разбор самих
 * форматов живёт в `track-file.spec.ts` и здесь не дублируется.
 */
const AUTHOR = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
const OTHER = '9c858901-8a57-4791-81fe-4c455b099bc9';
const ROUTE_ID = '7';
const TRACK_ID = '9';

function trackRow(overrides: Record<string, unknown> = {}) {
  return {
    id: TRACK_ID,
    name: 'Пешая часть',
    nakarteUrl: 'https://nakarte.me/#nktl=walk_KEY',
    movementType: 'walk',
    description: null,
    createdAt: '2026-12-21T08:00:00.000Z',
    authorUserId: AUTHOR,
    displayName: 'Анна',
    avatarUrl: null,
    geometry: JSON.stringify({
      type: 'LineString',
      coordinates: [
        [103.6, 51.5],
        [103.7, 51.6],
      ],
    }),
    ...overrides,
  };
}

const GPX = renderTrackGpx('Пешая часть', [
  [
    { lat: 51.5, lng: 103.6 },
    { lat: 51.6, lng: 103.7 },
  ],
]);

describe('RouteTracksService', () => {
  let service: RouteTracksService;
  let dataSource: { query: ReturnType<typeof vi.fn> };
  let storage: {
    saveRouteTrackGpx: ReturnType<typeof vi.fn>;
    readRouteTrackGpx: ReturnType<typeof vi.fn>;
    deleteRouteTrackGpx: ReturnType<typeof vi.fn>;
  };
  let nakarteTracks: { resolveGeometry: ReturnType<typeof vi.fn> };

  beforeEach(() => {
    dataSource = { query: vi.fn().mockResolvedValue([]) };
    storage = {
      saveRouteTrackGpx: vi
        .fn()
        .mockResolvedValue({ filePath: '/tmp/route-track.gpx' }),
      readRouteTrackGpx: vi.fn().mockResolvedValue(null),
      deleteRouteTrackGpx: vi.fn().mockResolvedValue(true),
    };
    nakarteTracks = { resolveGeometry: vi.fn().mockResolvedValue(null) };
    service = new RouteTracksService(
      dataSource as unknown as DataSource,
      storage as unknown as StorageService,
      nakarteTracks as unknown as NakarteTrackService,
      { emit: vi.fn() } as unknown as RouteEventsService,
    );
  });

  function queries(
    rowsByPart: Record<string, unknown[]>,
  ): void {
    dataSource.query.mockImplementation(async (sql: string) => {
      for (const [part, rows] of Object.entries(rowsByPart)) {
        if (sql.includes(part)) return rows;
      }
      return [];
    });
  }

  it('автор маршрута видит права, гость — только чтение и карту из геометрии', async () => {
    queries({
      'SELECT author_user_id': [{ authorUserId: AUTHOR }],
      'FROM route_tracks t': [trackRow()],
    });

    const authorView = await service.getTracks(AUTHOR, ROUTE_ID);
    expect(authorView.canAdd).toBe(true);
    expect(authorView.canManage).toBe(true);
    expect(authorView.tracks[0]?.canManage).toBe(true);
    expect(authorView.mapUrl).toContain('nktj=');
    expect(authorView.mapUrl).not.toContain('nktl=');

    const guestView = await service.getTracks(OTHER, ROUTE_ID);
    expect(guestView.canAdd).toBe(false);
    expect(guestView.canManage).toBe(false);
    expect(guestView.tracks[0]?.canManage).toBe(false);
  });

  it('маршрута нет — 404', async () => {
    await expect(service.getTracks(OTHER, '999')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('чужой не добавляет трек — 403', async () => {
    queries({ 'SELECT author_user_id': [{ authorUserId: AUTHOR }] });

    await expect(
      service.addTrack(OTHER, ROUTE_ID, {
        name: 'Чужой трек',
        nakarteUrl: 'https://nakarte.me/#nktl=walk_KEY',
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(dataSource.query).not.toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO route_tracks'),
      expect.anything(),
    );
  });

  it('ссылка без ключа трека не принимается', async () => {
    queries({ 'SELECT author_user_id': [{ authorUserId: AUTHOR }] });

    await expect(
      service.addTrack(AUTHOR, ROUTE_ID, {
        name: 'Трек',
        nakarteUrl: 'https://nakarte.me/#m=12/51.5/103.6',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(nakarteTracks.resolveGeometry).not.toHaveBeenCalled();
  });

  it('ссылка с несколькими треками не принимается', async () => {
    queries({ 'SELECT author_user_id': [{ authorUserId: AUTHOR }] });
    nakarteTracks.resolveGeometry.mockResolvedValue([
      { trackName: 'Пешая часть', pointName: null, segments: [], waypoints: [] },
      { trackName: 'Сплав', pointName: null, segments: [], waypoints: [] },
    ]);

    await expect(
      service.addTrack(AUTHOR, ROUTE_ID, {
        name: 'Сплав',
        nakarteUrl: 'https://nakarte.me/#nktl=two_tracks',
      }),
    ).rejects.toThrow('В ссылке несколько треков');
    expect(dataSource.query).not.toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO route_tracks'),
      expect.anything(),
    );
  });

  it('добавляет трек ссылкой: сохраняет GPX и геометрию, карта из неё', async () => {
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
    queries({
      'SELECT author_user_id': [{ authorUserId: AUTHOR }],
      'INSERT INTO route_tracks': [{ id: TRACK_ID }],
      'FROM route_tracks t': [trackRow()],
    });

    const tracks = await service.addTrack(AUTHOR, ROUTE_ID, {
      name: '  Пешая часть  ',
      nakarteUrl: 'https://nakarte.me/#nktl=walk_KEY',
      movementType: 'walk',
    });

    expect(dataSource.query).toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO route_tracks'),
      [ROUTE_ID, AUTHOR, 'Пешая часть', 'https://nakarte.me/#nktl=walk_KEY', 'walk'],
    );
    expect(storage.saveRouteTrackGpx).toHaveBeenCalledWith(
      ROUTE_ID,
      TRACK_ID,
      expect.any(Buffer),
    );
    expect(dataSource.query).toHaveBeenCalledWith(
      expect.stringContaining('UPDATE route_tracks'),
      [
        TRACK_ID,
        expect.stringContaining('"type":"LineString"'),
      ],
    );
    expect(tracks.mapUrl).toContain('nktj=');
  });

  it('добавляет трек файлом GPX: имя, способ и наша копия файла', async () => {
    queries({
      'SELECT author_user_id': [{ authorUserId: AUTHOR }],
      'INSERT INTO route_tracks': [{ id: '10' }],
      'FROM route_tracks t': [trackRow({ id: '10', nakarteUrl: '' })],
    });

    await service.addGpxTrack(
      AUTHOR,
      ROUTE_ID,
      'Файл',
      'ski',
      Buffer.from(GPX),
    );

    expect(dataSource.query).toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO route_tracks'),
      [ROUTE_ID, AUTHOR, 'Файл', 'ski'],
    );
    expect(dataSource.query).toHaveBeenCalledWith(
      expect.stringContaining("VALUES ($1, $2, $3, '', $4)"),
      [ROUTE_ID, AUTHOR, 'Файл', 'ski'],
    );
    expect(storage.saveRouteTrackGpx).toHaveBeenCalledWith(
      ROUTE_ID,
      '10',
      expect.any(Buffer),
    );
  });

  it('пустой файл трека — 400', async () => {
    queries({ 'SELECT author_user_id': [{ authorUserId: AUTHOR }] });

    await expect(
      service.addGpxTrack(AUTHOR, ROUTE_ID, 'Файл', undefined, Buffer.alloc(0)),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('правка трека: только автор, поля обновляются по наличию ключа', async () => {
    queries({ 'SELECT author_user_id': [{ authorUserId: AUTHOR }] });

    await expect(
      service.updateTrack(OTHER, ROUTE_ID, TRACK_ID, { name: 'Чужое' }),
    ).rejects.toBeInstanceOf(ForbiddenException);

    queries({
      'SELECT author_user_id': [{ authorUserId: AUTHOR }],
      'UPDATE route_tracks': [{ id: TRACK_ID }],
      'FROM route_tracks t': [trackRow()],
    });

    await service.updateTrack(AUTHOR, ROUTE_ID, TRACK_ID, {
      name: 'Новое имя',
      movementType: null,
      description: null,
    });

    expect(dataSource.query).toHaveBeenCalledWith(
      expect.stringContaining('UPDATE route_tracks'),
      ['Новое имя', null, null, TRACK_ID, ROUTE_ID],
    );
  });

  it('правка несуществующего трека — 404', async () => {
    queries({
      'SELECT author_user_id': [{ authorUserId: AUTHOR }],
      'UPDATE route_tracks': [],
    });

    await expect(
      service.updateTrack(AUTHOR, ROUTE_ID, TRACK_ID, { name: 'Имя' }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('удаляет трек только автор и убирает GPX', async () => {
    queries({ 'SELECT author_user_id': [{ authorUserId: AUTHOR }] });

    await expect(service.remove(OTHER, ROUTE_ID, TRACK_ID)).rejects.toBeInstanceOf(
      ForbiddenException,
    );

    queries({
      'SELECT author_user_id': [{ authorUserId: AUTHOR }],
      'DELETE FROM route_tracks': [{ id: TRACK_ID }],
    });

    await service.remove(AUTHOR, ROUTE_ID, TRACK_ID);

    expect(storage.deleteRouteTrackGpx).toHaveBeenCalledWith(ROUTE_ID, TRACK_ID);
  });

  it('скачивание GPX: файла нет — 404, маршрута нет — 404', async () => {
    queries({ 'SELECT author_user_id': [] });
    await expect(service.readGpx('999', TRACK_ID)).rejects.toBeInstanceOf(
      NotFoundException,
    );

    queries({ 'SELECT author_user_id': [{ authorUserId: AUTHOR }] });
    await expect(service.readGpx(ROUTE_ID, TRACK_ID)).rejects.toBeInstanceOf(
      NotFoundException,
    );

    storage.readRouteTrackGpx.mockResolvedValue(Buffer.from(GPX));
    await expect(service.readGpx(ROUTE_ID, TRACK_ID)).resolves.toEqual({
      buffer: Buffer.from(GPX),
      fileName: `route-${ROUTE_ID}-track-${TRACK_ID}.gpx`,
    });
  });
});

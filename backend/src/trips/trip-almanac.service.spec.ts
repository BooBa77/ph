import { beforeEach, describe, expect, it, vi } from 'vitest';

import { TripAlmanacService } from './trip-almanac.service';
import { TripParticipant } from './entities/trip-participant.entity';
import type { DataSource } from 'typeorm';
import type { NotificationsService } from './notifications.service';
import type { TripEventsService } from './trip-events.service';
import type { TripsService } from './trips.service';

/**
 * Альманах похода и уточнение заказчика 06.12.2026.
 *
 * В Альманахе остаётся **одно** итоговое фото — обложка `trips.photo_url`.
 * Сетку фото записей убрали: `GET /almanac` больше не отдаёт `photos`
 * у строк `entries`, поле ушло из `AlmanacEntryDto` и frontend-типа.
 * Таблица `trip_diary_photos` и фото в Дневнике при этом остаются, поэтому
 * отдельно проверяем, что выдача альманаха вообще не читает эту таблицу:
 * иначе фото вернулись бы в ответ незаметно для DTO.
 */
const TRIP_ID = '1674';
const VIEWER = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';

describe('TripAlmanacService: фото записей', () => {
  let queries: Array<{ sql: string; params: unknown[] }>;
  let manager: {
    findOne: ReturnType<typeof vi.fn>;
    query: ReturnType<typeof vi.fn>;
  };
  let service: TripAlmanacService;

  beforeEach(() => {
    queries = [];
    manager = {
      findOne: vi.fn(async (entity: unknown) =>
        entity === TripParticipant ? null : null,
      ),
      query: vi.fn(async (sql: string, params: unknown[]) => {
        queries.push({ sql, params });

        if (sql.includes('FROM trip_diary_entries')) {
          return [
            {
              id: 'd-1',
              body: 'Дошли до озера.',
              createdAt: '2026-11-16T03:00:00.000Z',
              userId: VIEWER,
              displayName: 'Анна',
              avatarUrl: null,
            },
          ];
        }

        if (sql.includes('FROM trip_almanac_entries')) {
          return [
            {
              id: 'm-1',
              body: 'Вечером был закат.',
              createdAt: '2026-11-16T12:00:00.000Z',
              updatedAt: '2026-11-16T12:00:00.000Z',
              placement: 'after',
              dayIndex: 0,
              userId: VIEWER,
              displayName: 'Анна',
              avatarUrl: null,
            },
          ];
        }

        return [];
      }),
    };

    const dataSource = {
      manager,
    } as unknown as DataSource;

    const trips = {
      getVisibleTrip: vi.fn().mockResolvedValue({
        id: TRIP_ID,
        organizerUserId: VIEWER,
        completedAt: new Date('2026-11-18T20:00:00.000Z'),
        cancelledAt: null,
        photoUrl: '/api/uploads/photos/trips/1674/cover.webp',
      }),
    } as unknown as TripsService;

    const notifications = {} as NotificationsService;
    const events = { emitAlmanac: vi.fn() } as unknown as TripEventsService;

    service = new TripAlmanacService(dataSource, trips, notifications, events);
  });

  it('не отдаёт photos у entries и не читает trip_diary_photos', async () => {
    const almanac = await service.getAlmanac(VIEWER, Number(TRIP_ID));

    expect(almanac.entries).toHaveLength(2);
    for (const entry of almanac.entries) {
      expect(entry).not.toHaveProperty('photos');
    }

    expect(
      queries.some((query) => query.sql.includes('trip_diary_photos')),
    ).toBe(false);
  });

  it('обложка похода остаётся итоговым фото альманаха', async () => {
    const almanac = await service.getAlmanac(VIEWER, Number(TRIP_ID));

    expect(almanac.photoUrl).toBe(
      '/api/uploads/photos/trips/1674/cover.webp',
    );
  });
});

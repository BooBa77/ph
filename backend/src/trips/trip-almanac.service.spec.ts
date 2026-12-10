import { beforeEach, describe, expect, it, vi } from 'vitest';

import { TripAlmanacService } from './trip-almanac.service';
import { TripParticipant } from './entities/trip-participant.entity';
import type { DataSource } from 'typeorm';
import type { NotificationsService } from './notifications.service';
import type { TripCoverService } from './trip-cover.service';
import type { TripEventsService } from './trip-events.service';
import type { TripPhotosService } from './trip-photos.service';
import type { TripsService } from './trips.service';

const TRIP_ID = '1674';
const VIEWER = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
const MEMORY_ID = '4c1f3a84-1111-4111-8111-111111111111';

describe('TripAlmanacService: фото воспоминаний и счётчик', () => {
  let queries: Array<{ sql: string; params: unknown[] }>;
  let manager: {
    findOne: ReturnType<typeof vi.fn>;
    query: ReturnType<typeof vi.fn>;
  };
  let trips: {
    getVisibleTrip: ReturnType<typeof vi.fn>;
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
              id: MEMORY_ID,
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

        if (sql.includes('FROM trip_almanac_photos')) {
          return [
            {
              id: 'p-2',
              entryId: MEMORY_ID,
              url: '/api/uploads/photos/almanac/1674/…/p-2.webp',
              position: 1,
            },
            {
              id: 'p-1',
              entryId: MEMORY_ID,
              url: '/api/uploads/photos/almanac/1674/…/p-1.webp',
              position: 0,
            },
          ];
        }

        return [];
      }),
    };

    const dataSource = {
      manager,
    } as unknown as DataSource;

    trips = {
      getVisibleTrip: vi.fn().mockResolvedValue({
        id: TRIP_ID,
        organizerUserId: VIEWER,
        completedAt: new Date('2026-11-18T20:00:00.000Z'),
        cancelledAt: null,
        photoUrl: '/api/uploads/photos/trips/1674/cover.webp',
      }),
    };

    const notifications = {} as NotificationsService;
    const events = { emitAlmanac: vi.fn() } as unknown as TripEventsService;

    const photos = {
      countPersonPhotos: vi.fn().mockResolvedValue(3),
    } as unknown as TripPhotosService;

    const cover = {
      getCover: vi.fn().mockResolvedValue({
        photoUrl: '/api/uploads/photos/covers/1674/proposal.webp',
        canPropose: true,
        canChoose: true,
        proposals: [
          {
            id: 'proposal',
            url: '/api/uploads/photos/covers/1674/proposal.webp',
            author: { userId: VIEWER, displayName: 'Анна', avatarUrl: null },
            chosenAt: null,
            canDelete: true,
          },
        ],
      }),
    } as unknown as TripCoverService;

    service = new TripAlmanacService(
      dataSource,
      trips as unknown as TripsService,
      notifications,
      events,
      photos,
      cover,
    );
  });

  it('у воспоминания есть photos по position, у дневниковой строки поля нет', async () => {
    const almanac = await service.getAlmanac(VIEWER, Number(TRIP_ID));

    const diary = almanac.entries.find((entry) => entry.kind === 'diary');
    const memory = almanac.entries.find((entry) => entry.kind === 'memory');

    expect(diary).toBeDefined();
    expect(diary).not.toHaveProperty('photos');

    expect(memory?.photos?.map((photo) => photo.position)).toEqual([0, 1]);
    expect(memory?.photos?.map((photo) => photo.id)).toEqual(['p-1', 'p-2']);

    // Фото дневника в Альманах не читаются вовсе: они личные.
    expect(
      queries.some((query) => query.sql.includes('trip_diary_photos')),
    ).toBe(false);
  });

  it('счётчик изображений человека и предложения обложки приходят в ответе', async () => {
    const almanac = await service.getAlmanac(VIEWER, Number(TRIP_ID));

    expect(almanac.photoCount).toBe(3);
    expect(almanac.photoLimit).toBe(10);
    expect(almanac.canPropose).toBe(true);
    expect(almanac.coverProposals).toHaveLength(1);
    // Обложка — итоговая из секции предложений.
    expect(almanac.photoUrl).toBe(
      '/api/uploads/photos/covers/1674/proposal.webp',
    );
  });

  it('у отменённого похода completedAt — null, а не падение', async () => {
    // Альманах подготовки у отменённого похода открыт (26.11.2026),
    // а `completed_at` у него не заполняется — DTO обязан это пережить.
    trips.getVisibleTrip.mockResolvedValue({
      id: TRIP_ID,
      organizerUserId: VIEWER,
      completedAt: null,
      cancelledAt: new Date('2026-11-26T10:00:00.000Z'),
      photoUrl: null,
    });

    const almanac = await service.getAlmanac(VIEWER, Number(TRIP_ID));

    expect(almanac.completedAt).toBeNull();
  });
});

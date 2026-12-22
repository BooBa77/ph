import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DataSource } from 'typeorm';

import type { StorageService } from '../storage/storage.service';
import type { RouteEventsService } from './route-events.service';
import { RoutesService } from './routes.service';

/**
 * API «Маршрутов» (21.12.2026).
 *
 * Проверяем то, что легко сломать незаметно: создание маршрута с типами
 * движения одной транзакцией, права автора на правку/удаление, фильтры
 * списка, счёт рейтинга, правило «проект главнее ручной отметки» и снятие
 * ручных отметок при удалении маршрута.
 */
const AUTHOR = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
const OTHER = '9c858901-8a57-4791-81fe-4c455b099bc9';
const ROUTE_ID = '7';
const OBJECT_ID = '42';

function routeRow(overrides: Record<string, unknown> = {}) {
  return {
    id: ROUTE_ID,
    objectId: OBJECT_ID,
    name: 'Трёхдневка на Витязь',
    description: 'Идём на [[object:42]]',
    daysCount: 3,
    pace: 'average',
    season: 'summer',
    authorUserId: AUTHOR,
    displayName: 'Анна',
    avatarUrl: null,
    createdAt: '2026-12-21T08:00:00.000Z',
    updatedAt: '2026-12-21T08:00:00.000Z',
    hasTents: false,
    rating: 2,
    likes: 2,
    dislikes: 0,
    myVote: 1,
    movementTypes: ['walk', 'ski'],
    visitsCount: 3,
    visitorsCount: 2,
    tracksCount: 1,
    viewerProjectVisited: false,
    viewerManual: false,
    ...overrides,
  };
}

describe('RoutesService', () => {
  let service: RoutesService;
  let dataSource: {
    query: ReturnType<typeof vi.fn>;
    transaction: ReturnType<typeof vi.fn>;
  };
  let managerQuery: ReturnType<typeof vi.fn>;
  let storage: { deleteRouteTrackGpx: ReturnType<typeof vi.fn> };
  let events: { emit: ReturnType<typeof vi.fn> };

  beforeEach(() => {
    managerQuery = vi.fn();
    dataSource = {
      query: vi.fn().mockResolvedValue([]),
      transaction: vi.fn(
        async (work: (manager: { query: typeof managerQuery }) => Promise<unknown>) =>
          work({ query: managerQuery }),
      ),
    };
    storage = { deleteRouteTrackGpx: vi.fn().mockResolvedValue(true) };
    events = { emit: vi.fn() };
    service = new RoutesService(
      dataSource as unknown as DataSource,
      storage as unknown as StorageService,
      events as unknown as RouteEventsService,
    );
  });

  function queryReturns(sqlPart: string, rows: unknown[]): void {
    dataSource.query.mockImplementation(async (sql: string) =>
      sql.includes(sqlPart) ? rows : [],
    );
  }

  it('создаёт маршрут, объект-зеркало и типы движения одной транзакцией, схлопывая дубли', async () => {
    managerQuery.mockImplementation(async (sql: string) => {
      if (sql.includes('INSERT INTO objects')) return [{ id: OBJECT_ID }];
      if (sql.includes('INSERT INTO routes')) return [{ id: ROUTE_ID }];
      return [];
    });
    queryReturns('FROM routes r', [routeRow()]);

    const result = await service.create(AUTHOR, {
      name: '  Трёхдневка на Витязь  ',
      description: 'Идём на [[object:42]]',
      movementTypes: ['walk', 'ski', 'walk'],
      daysCount: 3,
      pace: 'average',
      season: 'summer',
    });

    expect(managerQuery).toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO objects'),
      ['Трёхдневка на Витязь', AUTHOR],
    );
    expect(managerQuery).toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO routes'),
      [
        OBJECT_ID,
        AUTHOR,
        'Трёхдневка на Витязь',
        'Идём на [[object:42]]',
        3,
        'average',
        'summer',
        false,
      ],
    );
    expect(managerQuery).toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO route_movement_types'),
      [ROUTE_ID, ['walk', 'ski']],
    );
    expect(result.id).toBe(ROUTE_ID);
    expect(result.objectId).toBe(OBJECT_ID);
    expect(result.movementTypes).toEqual(['walk', 'ski']);
  });

  it('не создаёт маршрут без названия или без типа движения', async () => {
    await expect(
      service.create(AUTHOR, {
        name: '   ',
        movementTypes: ['walk'],
        daysCount: 1,
        pace: 'average',
        season: 'summer',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);

    await expect(
      service.create(AUTHOR, {
        name: 'Маршрут',
        movementTypes: [],
        daysCount: 1,
        pace: 'average',
        season: 'summer',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(dataSource.transaction).not.toHaveBeenCalled();
  });

  it('правит маршрут только автор; чужой получает 403', async () => {
    managerQuery.mockResolvedValue([{ authorUserId: AUTHOR }]);

    await expect(
      service.update(OTHER, ROUTE_ID, { name: 'Чужое имя' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('несуществующий маршрут при правке — 404', async () => {
    managerQuery.mockResolvedValue([]);

    await expect(
      service.update(AUTHOR, '999', { name: 'Новое имя' }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('обновляет поля и заменяет типы движения целиком', async () => {
    managerQuery.mockImplementation(async (sql: string) => {
      if (sql.includes('SELECT author_user_id')) {
        return [{ authorUserId: AUTHOR, objectId: OBJECT_ID }];
      }
      return [];
    });
    queryReturns('FROM routes r', [routeRow()]);

    await service.update(AUTHOR, ROUTE_ID, {
      name: 'Новое имя',
      description: '',
      daysCount: 5,
      pace: 'above_average',
      season: 'winter',
      movementTypes: ['bike'],
    });

    expect(managerQuery).toHaveBeenCalledWith(
      'DELETE FROM route_movement_types WHERE route_id = $1',
      [ROUTE_ID],
    );
    expect(managerQuery).toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO route_movement_types'),
      [ROUTE_ID, ['bike']],
    );
    const updateCall = managerQuery.mock.calls.find(([sql]) =>
      String(sql).includes('UPDATE routes SET'),
    );
    expect(updateCall?.[1]).toEqual([
      'Новое имя',
      '',
      5,
      'above_average',
      'winter',
      ROUTE_ID,
    ]);
  });

  it('удаляет маршрут только автор; файлы треков убираются после коммита', async () => {
    managerQuery.mockImplementation(async (sql: string) => {
      if (sql.includes('SELECT author_user_id')) {
        return [{ authorUserId: AUTHOR, objectId: OBJECT_ID }];
      }
      if (sql.includes('DELETE FROM route_tracks')) return [{ id: '9' }, { id: '10' }];
      return [];
    });

    await expect(service.remove(OTHER, ROUTE_ID)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(dataSource.transaction).toHaveBeenCalledTimes(1);
    expect(managerQuery).not.toHaveBeenCalledWith(
      expect.stringContaining('DELETE FROM routes'),
      expect.anything(),
    );

    managerQuery.mockClear();
    managerQuery.mockImplementation(async (sql: string) => {
      if (sql.includes('SELECT author_user_id')) {
        return [{ authorUserId: AUTHOR, objectId: OBJECT_ID }];
      }
      if (sql.includes('DELETE FROM route_tracks')) return [{ id: '9' }, { id: '10' }];
      return [];
    });

    await service.remove(AUTHOR, ROUTE_ID);

    expect(managerQuery).toHaveBeenCalledWith('DELETE FROM routes WHERE id = $1', [
      ROUTE_ID,
    ]);
    expect(managerQuery).toHaveBeenCalledWith('DELETE FROM objects WHERE id = $1', [
      OBJECT_ID,
    ]);
    expect(storage.deleteRouteTrackGpx).toHaveBeenCalledWith(ROUTE_ID, '9');
    expect(storage.deleteRouteTrackGpx).toHaveBeenCalledWith(ROUTE_ID, '10');
  });

  it('маршрут со ссылками удаляется мягко: объект и походы сохраняют имя', async () => {
    managerQuery.mockImplementation(async (sql: string) => {
      if (sql.includes('SELECT author_user_id')) {
        return [{ authorUserId: AUTHOR, objectId: OBJECT_ID }];
      }
      if (sql.includes('FROM trips t')) return [{ exists: 1 }];
      return [];
    });

    await service.remove(AUTHOR, ROUTE_ID);

    expect(managerQuery).toHaveBeenCalledWith(
      expect.stringContaining('UPDATE routes'),
      [ROUTE_ID],
    );
    expect(managerQuery).toHaveBeenCalledWith(
      'UPDATE objects SET deleted_at = now() WHERE id = $1',
      [OBJECT_ID],
    );
    expect(managerQuery).toHaveBeenCalledWith(
      'DELETE FROM route_visits WHERE route_id = $1',
      [ROUTE_ID],
    );
    expect(storage.deleteRouteTrackGpx).not.toHaveBeenCalled();
  });

  it('голос ставится, меняется и снимается; рейтинг — сумма', async () => {
    dataSource.query.mockImplementation(async (sql: string) => {
      if (sql.includes('SELECT author_user_id')) return [{ authorUserId: AUTHOR }];
      if (sql.includes('INSERT INTO route_votes')) return [];
      if (sql.includes('DELETE FROM route_votes')) return [];
      if (sql.includes('AS rating')) {
        return [{ rating: 2, likes: 2, dislikes: 0, myVote: 1, authorUserId: AUTHOR }];
      }
      return [];
    });

    await expect(
      service.setVote(OTHER, ROUTE_ID, { vote: 1 }),
    ).resolves.toEqual({
      rating: 2,
      likes: 2,
      dislikes: 0,
      myVote: 1,
      canVote: true,
    });
    expect(dataSource.query).toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO route_votes'),
      [ROUTE_ID, OTHER, 1],
    );

    await expect(service.clearVote(OTHER, ROUTE_ID)).resolves.toEqual({
      rating: 2,
      likes: 2,
      dislikes: 0,
      myVote: 1,
      canVote: true,
    });
    expect(dataSource.query).toHaveBeenCalledWith(
      'DELETE FROM route_votes WHERE route_id = $1 AND user_id = $2',
      [ROUTE_ID, OTHER],
    );
  });

  it('автор не может оценивать собственный маршрут', async () => {
    dataSource.query.mockImplementation(async (sql: string) => {
      if (sql.includes('SELECT author_user_id')) return [{ authorUserId: AUTHOR }];
      return [];
    });

    await expect(
      service.setVote(AUTHOR, ROUTE_ID, { vote: 1 }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(dataSource.query).not.toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO route_votes'),
      expect.anything(),
    );
  });

  it('голос за несуществующий маршрут — 404, мусорный голос — 400', async () => {
    dataSource.query.mockResolvedValue([]);

    await expect(
      service.setVote(OTHER, ROUTE_ID, { vote: 1 }),
    ).rejects.toBeInstanceOf(NotFoundException);

    dataSource.query.mockResolvedValue([{ exists: 1 }]);
    await expect(
      service.setVote(OTHER, ROUTE_ID, { vote: 0 as 1 }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('ручная отметка: проектное прохождение главнее — строка снимается, 409', async () => {
    dataSource.query.mockImplementation(async (sql: string) => {
      if (sql.includes('FROM routes')) return [{ authorUserId: AUTHOR }];
      if (sql.includes('FROM trips t')) return [{ exists: 1 }];
      return [];
    });

    await expect(service.markVisit(OTHER, ROUTE_ID)).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(dataSource.query).toHaveBeenCalledWith(
      'DELETE FROM route_visits WHERE route_id = $1 AND user_id = $2',
      [ROUTE_ID, OTHER],
    );
    expect(dataSource.query).not.toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO route_visits'),
      expect.anything(),
    );
  });

  it('ручная отметка ставится, если проектного прохождения нет', async () => {
    dataSource.query.mockImplementation(async (sql: string) => {
      if (sql.includes('FROM routes')) return [{ authorUserId: AUTHOR }];
      return [];
    });

    await service.markVisit(OTHER, ROUTE_ID);

    expect(dataSource.query).toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO route_visits'),
      [ROUTE_ID, OTHER],
    );
  });

  it('отметку можно снять; маршрута нет — 404', async () => {
    dataSource.query.mockImplementation(async (sql: string) =>
      sql.includes('FROM routes') ? [{ authorUserId: AUTHOR }] : [],
    );

    await service.cancelVisit(OTHER, ROUTE_ID);
    expect(dataSource.query).toHaveBeenCalledWith(
      'DELETE FROM route_visits WHERE route_id = $1 AND user_id = $2',
      [ROUTE_ID, OTHER],
    );

    dataSource.query.mockResolvedValue([]);
    await expect(service.cancelVisit(OTHER, '999')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('список: фильтры собираются в SQL, total приходит отдельным запросом', async () => {
    dataSource.query.mockImplementation(async (sql: string) => {
      if (sql.includes('count(*)::int AS total')) return [{ total: 4 }];
      if (sql.includes('FROM routes r')) return [routeRow()];
      return [];
    });

    const list = await service.list(OTHER, {
      movementType: ['walk', 'ski'],
      daysMin: 1,
      daysMax: 5,
      pace: ['average'],
      season: ['summer'],
      visitedBy: [AUTHOR],
      sort: 'visits',
      limit: 10,
      offset: 5,
    });

    expect(list.total).toBe(4);
    expect(list.routes).toHaveLength(1);
    expect(list.routes[0]?.canEdit).toBe(false);

    const pageCall = dataSource.query.mock.calls.find(([sql]) =>
      String(sql).includes('LIMIT'),
    );
    expect(pageCall?.[0]).toContain('route_movement_types');
    expect(pageCall?.[0]).toContain('r.days_count >= $3');
    expect(pageCall?.[0]).toContain('r.days_count <= $4');
    expect(pageCall?.[0]).toContain('r.pace = ANY($5');
    expect(pageCall?.[0]).toContain('r.season = ANY($6');
    expect(pageCall?.[0]).toContain('route_visits');
    expect(pageCall?.[0]).toContain('ORDER BY stats."visitsCount" DESC');
    expect(pageCall?.[1]).toEqual([
      OTHER,
      ['walk', 'ski'],
      1,
      5,
      ['average'],
      ['summer'],
      [AUTHOR],
      10,
      5,
    ]);
  });

  it('список: минимум дней больше максимума — 400 до запроса', async () => {
    await expect(
      service.list(OTHER, { daysMin: 5, daysMax: 2 }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(dataSource.query).not.toHaveBeenCalled();
  });

  it('карточка: флаги смотрящего собираются из проекта и ручной отметки', async () => {
    queryReturns('FROM routes r', [
      routeRow({ viewerManual: true, viewerProjectVisited: false }),
    ]);

    const route = await service.getRoute(OTHER, ROUTE_ID);

    expect(route.canEdit).toBe(false);
    expect(route.viewerManual).toBe(true);
    expect(route.viewerVisited).toBe(true);
    expect(route.canMarkVisited).toBe(false);
    expect(route.movementTypes).toEqual(['walk', 'ski']);
    expect(route.rating).toBe(2);
    expect(route.visitsCount).toBe(3);
    expect(route.visitorsCount).toBe(2);
  });

  it('карточка несуществующего маршрута — 404', async () => {
    dataSource.query.mockResolvedValue([]);

    await expect(service.getRoute(OTHER, '999')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('прошедшие: люди и счётчики, своя ручная отметка отменяема', async () => {
    dataSource.query.mockImplementation(async (sql: string) => {
      if (sql.includes('WITH project_hits')) {
        return [
          {
            id: OTHER,
            displayName: 'Михаил',
            avatarUrl: null,
            visitsCount: 2,
            source: 'project',
            canCancel: false,
          },
          {
            id: AUTHOR,
            displayName: 'Анна',
            avatarUrl: null,
            visitsCount: 1,
            source: 'manual',
            canCancel: true,
          },
        ];
      }
      if (sql.includes('FROM routes r')) {
        return [
          routeRow({
            visitsCount: 3,
            visitorsCount: 2,
            viewerManual: true,
            viewerVisited: true,
            canMarkVisited: false,
          }),
        ];
      }
      return [];
    });

    const visits = await service.getVisits(AUTHOR, ROUTE_ID);

    expect(visits.visitsTotal).toBe(3);
    expect(visits.visitorsTotal).toBe(2);
    expect(visits.viewerManual).toBe(true);
    expect(visits.canMarkVisited).toBe(false);
    expect(visits.items).toEqual([
      {
        id: OTHER,
        displayName: 'Михаил',
        avatarUrl: null,
        visitsCount: 2,
        source: 'project',
        canCancel: false,
      },
      {
        id: AUTHOR,
        displayName: 'Анна',
        avatarUrl: null,
        visitsCount: 1,
        source: 'manual',
        canCancel: true,
      },
    ]);
  });
});

import { NotFoundException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { GeoObject } from './entities/geo-object.entity';
import { ObjectsService } from './objects.service';

/**
 * Объекты справочника (03.12.2026).
 *
 * Проверяем не SQL целиком, а контракт: у существующего родителя дети
 * приходят в форме `GeoObjectDto` с именем родителя, у несуществующего —
 * 404, а не пустой список.
 *
 * У списков вокруг объекта (походы и люди) проверяется то, что нельзя
 * увидеть в ответе, но можно потерять в запросе: правило видимости похода,
 * «только состоявшиеся» (`completed_at`, `cancelled_at`), состав строки
 * похода, условие «был» (`going`), сортировка и счётчик `total` отдельно
 * от усечённого `items`.
 */
const repository = {
  existsBy: vi.fn(),
  find: vi.fn(),
};

const dataSource = {
  query: vi.fn(),
};

const service = new ObjectsService(repository as never, dataSource as never);

function child(overrides: Partial<GeoObject> = {}): GeoObject {
  return {
    id: '1775',
    name: 'Пик Мунку-Сардык',
    type: 'вершина',
    url: null,
    latitude: null,
    longitude: null,
    coordSource: null,
    parentId: '1760',
    parent: { name: 'Мунку-Сардык' } as GeoObject,
    ...overrides,
  } as GeoObject;
}

describe('ObjectsService: дочерние объекты', () => {
  beforeEach(() => {
    repository.existsBy.mockReset();
    repository.find.mockReset();
  });

  it('отдаёт детей с именем родителя и сортировкой по типу и имени', async () => {
    repository.existsBy.mockResolvedValue(true);
    repository.find.mockResolvedValue([child()]);

    const result = await service.children('1760');

    expect(repository.find).toHaveBeenCalledWith({
      where: { parentId: '1760' },
      relations: { parent: true },
      order: { type: 'ASC', name: 'ASC' },
    });
    expect(result.objects).toHaveLength(1);
    expect(result.objects[0]).toMatchObject({
      id: '1775',
      name: 'Пик Мунку-Сардык',
      type: 'вершина',
      parentName: 'Мунку-Сардык',
    });
  });

  it('у листа отдаёт пустой список', async () => {
    repository.existsBy.mockResolvedValue(true);
    repository.find.mockResolvedValue([]);

    const result = await service.children('1774');

    expect(result.objects).toEqual([]);
  });

  it('несуществующий объект — 404, а не пустой список', async () => {
    repository.existsBy.mockResolvedValue(false);

    await expect(service.children('999999')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(repository.find).not.toHaveBeenCalled();
  });
});

describe('ObjectsService: походы и люди вокруг объекта', () => {
  beforeEach(() => {
    repository.existsBy.mockReset();
    dataSource.query.mockReset();
  });

  it('несуществующий объект — 404, запросов нет', async () => {
    repository.existsBy.mockResolvedValue(false);

    await expect(
      service.relations('999999', 'viewer-uuid'),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(dataSource.query).not.toHaveBeenCalled();
  });

  it('отдаёт походы и людей с датами ISO и total отдельно от items', async () => {
    repository.existsBy.mockResolvedValue(true);
    dataSource.query
      .mockResolvedValueOnce([
        {
          id: '193',
          title: 'Хамар-Дабан',
          participants: [
            { id: 'user-mikhail', displayName: 'Михаил' },
            { id: 'user-anna', displayName: 'Анна' },
          ],
          routeText:
            'Подход от станции, ночёвка на [[object:1818]], утром — **[[object:1774]]**.',
          routeObjects: [
            { id: '1818', name: 'Седло Мунку' },
            { id: '1774', name: 'Мунку-Сардык' },
          ],
          startsAt: new Date('2026-11-14T02:00:00.000Z'),
          endsAt: new Date('2026-11-18T10:00:00.000Z'),
          completedAt: new Date('2026-11-22T07:40:39.847Z'),
          total: '3',
        },
      ])
      .mockResolvedValueOnce([
        {
          id: 'user-1',
          displayName: 'Анна',
          avatarUrl: '/uploads/anna.webp',
          lastTripAt: new Date('2026-11-14T02:00:00.000Z'),
          total: '2',
        },
      ]);

    const result = await service.relations('1', 'viewer-uuid');

    expect(result.trips).toEqual({
      items: [
        {
          id: '193',
          title: 'Хамар-Дабан',
          participants: [
            { id: 'user-mikhail', displayName: 'Михаил' },
            { id: 'user-anna', displayName: 'Анна' },
          ],
          routePreview: 'Подход от станции, ночёвка на Седло Мунку, утром — Мунку-Сардык.',
          startsAt: '2026-11-14T02:00:00.000Z',
          endsAt: '2026-11-18T10:00:00.000Z',
          completedAt: '2026-11-22T07:40:39.847Z',
        },
      ],
      total: 3,
    });
    expect(result.people).toEqual({
      items: [
        {
          id: 'user-1',
          displayName: 'Анна',
          avatarUrl: '/uploads/anna.webp',
          lastTripAt: '2026-11-14T02:00:00.000Z',
        },
      ],
      total: 2,
    });

    expect(dataSource.query).toHaveBeenCalledTimes(2);
    expect(dataSource.query.mock.calls[0]?.[1]).toEqual(['viewer-uuid', '1']);
    expect(dataSource.query.mock.calls[1]?.[1]).toEqual(['viewer-uuid', '1']);
  });

  it('видимость похода спрашивается в обоих списках — та же, что у ленты', async () => {
    repository.existsBy.mockResolvedValue(true);
    dataSource.query.mockResolvedValue([]);

    await service.relations('1', 'viewer-uuid');

    const tripsSql = dataSource.query.mock.calls[0]?.[0] as string;
    const peopleSql = dataSource.query.mock.calls[1]?.[0] as string;

    for (const sql of [tripsSql, peopleSql]) {
      expect(sql).toContain("t.visibility = 'public'");
      expect(sql).toContain('t.organizer_user_id = $1');
      expect(sql).toContain('viewer.user_id = $1');
      // Объект — цель или упоминание в маршруте, а не только цель.
      expect(sql).toContain('t.goal_object_id = $2');
      expect(sql).toContain('trip_route_elements');
      // Проверить по-другому приватный поход в юните нельзя: прячет его
      // именно этот фрагмент запроса.
    }
  });

  it('походы — только завершённые и неотменённые', async () => {
    repository.existsBy.mockResolvedValue(true);
    dataSource.query.mockResolvedValue([]);

    await service.relations('1', 'viewer-uuid');

    const tripsSql = dataSource.query.mock.calls[0]?.[0] as string;
    expect(tripsSql).toContain('t.completed_at IS NOT NULL');
    expect(tripsSql).toContain('t.cancelled_at IS NULL');
    // Подписи «Завершён» больше нет — значит, и поля отмены в строке нет.
    expect(tripsSql).not.toContain('t.cancelled_at AS "cancelledAt"');
    expect(tripsSql).toContain(
      'ORDER BY COALESCE(t.starts_at, t.completed_at) DESC NULLS LAST',
    );
  });

  it('в строке похода — идущие участники, организатор первым', async () => {
    repository.existsBy.mockResolvedValue(true);
    dataSource.query.mockResolvedValue([]);

    await service.relations('1', 'viewer-uuid');

    const tripsSql = dataSource.query.mock.calls[0]?.[0] as string;
    expect(tripsSql).toContain('json_agg');
    expect(tripsSql).toContain("person.status = 'going'");
    // Организатор идёт первым, если он в составе; остальные — по имени.
    expect(tripsSql).toContain(
      'ORDER BY (person.user_id = t.organizer_user_id) DESC',
    );
    expect(tripsSql).toContain('participant.display_name ASC');
    // Маршрут тоже приходит в строке, с именами упомянутых объектов.
    expect(tripsSql).toContain('t.route_text AS "routeText"');
    expect(tripsSql).toContain('routeObjects');
  });

  it('маршрут отдаётся короткой строкой, пустой — null', async () => {
    repository.existsBy.mockResolvedValue(true);
    dataSource.query
      .mockResolvedValueOnce([
        {
          id: '1',
          title: 'Хамар-Дабан',
          participants: [],
          routeText: 'А'.repeat(300),
          routeObjects: [],
          startsAt: null,
          endsAt: null,
          completedAt: new Date('2026-11-22T07:40:39.847Z'),
          total: '2',
        },
        {
          id: '2',
          title: 'Хамар-Дабан',
          participants: [],
          routeText: '   ',
          routeObjects: [],
          startsAt: null,
          endsAt: null,
          completedAt: new Date('2026-11-22T07:40:39.847Z'),
          total: '2',
        },
      ])
      .mockResolvedValueOnce([]);

    const result = await service.relations('1', 'viewer-uuid');
    const [long, empty] = result.trips.items;

    expect(long?.routePreview).toHaveLength(240);
    expect(long?.routePreview?.endsWith('…')).toBe(true);
    expect(empty?.routePreview).toBeNull();
  });

  it('люди — только участники завершённых, неотменённых походов', async () => {
    repository.existsBy.mockResolvedValue(true);
    dataSource.query.mockResolvedValue([]);

    await service.relations('1', 'viewer-uuid');

    const peopleSql = dataSource.query.mock.calls[1]?.[0] as string;
    expect(peopleSql).toContain('t.completed_at IS NOT NULL');
    expect(peopleSql).toContain('t.cancelled_at IS NULL');
    expect(peopleSql).toContain("person.status = 'going'");
    expect(peopleSql).toContain('GROUP BY person.user_id');
    expect(peopleSql).toContain('ORDER BY hits.last_trip_at DESC');
    expect(peopleSql).toContain('max(COALESCE(t.starts_at, t.completed_at))');
    // Строка ведёт в /people/:id — у человека без аккаунта профиля нет.
    expect(peopleSql).toContain('u.deleted_at IS NULL');
    expect(peopleSql).toContain('u.is_virtual = false');
  });

  it('пустые списки — это нули, а не выдуманные строки', async () => {
    repository.existsBy.mockResolvedValue(true);
    dataSource.query.mockResolvedValue([]);

    const result = await service.relations('1774', 'viewer-uuid');

    expect(result).toEqual({
      trips: { items: [], total: 0 },
      people: { items: [], total: 0 },
    });
  });
});

import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { GeoObject } from './entities/geo-object.entity';
import { ObjectsService } from './objects.service';

/**
 * Объекты справочника (03.12.2026, дополнено 04.12.2026).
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
 *
 * С 04.12.2026 у людей два источника: поход (`trip`) и ручная отметка
 * «я здесь был» (`manual`). Ручная строка не показывается, если человек
 * был здесь походом, а доля считается от всех живых аккаунтов.
 */
const repository = {
  existsBy: vi.fn(),
  find: vi.fn(),
  findOne: vi.fn(),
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
      where: { parentId: '1760', deletedAt: expect.anything() },
      relations: { parent: true, author: true },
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

describe('ObjectsService: объекты одного автора', () => {
  /**
   * «Мои объекты» (06.12.2026) — выборка по `author_user_id`, свежие сверху.
   *
   * Проверяем два решения, которые нельзя увидеть в ответе: фильтр идёт
   * по автору, а не по имени, и порядок — по дате создания (у импорта дата
   * пуста, такие объекты уходят в конец, а не притворяются новыми).
   */
  const authorQb = {
    leftJoinAndSelect: vi.fn(),
    take: vi.fn(),
    andWhere: vi.fn(),
    orderBy: vi.fn(),
    addOrderBy: vi.fn(),
    getMany: vi.fn(),
  };

  beforeEach(() => {
    for (const method of Object.values(authorQb)) method.mockReset();
    for (const method of [
      authorQb.leftJoinAndSelect,
      authorQb.take,
      authorQb.andWhere,
      authorQb.orderBy,
      authorQb.addOrderBy,
    ]) {
      method.mockReturnValue(authorQb);
    }
    authorQb.getMany.mockResolvedValue([]);
    (repository as unknown as { createQueryBuilder: unknown }).createQueryBuilder =
      vi.fn(() => authorQb);
  });

  it('фильтрует по автору и ставит свежие сверху', async () => {
    await service.list({
      author: '90ca6b06-fb04-4c5e-8c49-36ef5d188c50',
      limit: 200,
    });

    expect(authorQb.andWhere).toHaveBeenCalledWith(
      'object.authorUserId = :author',
      { author: '90ca6b06-fb04-4c5e-8c49-36ef5d188c50' },
    );
    expect(authorQb.orderBy).toHaveBeenCalledWith(
      'object.createdAt',
      'DESC',
      'NULLS LAST',
    );
    expect(authorQb.addOrderBy).toHaveBeenCalledWith('object.name', 'ASC');
    expect(authorQb.andWhere).toHaveBeenCalledWith('object.deletedAt IS NULL');
    expect(authorQb.andWhere).toHaveBeenCalledWith(
      expect.stringContaining('NOT EXISTS (SELECT 1 FROM routes route_mirror'),
    );
  });

  it('без автора сортирует по имени и прячет удалённые и маршруты', async () => {
    await service.list({});

    expect(authorQb.andWhere).toHaveBeenCalledWith('object.deletedAt IS NULL');
    expect(authorQb.andWhere).toHaveBeenCalledWith(
      expect.stringContaining('route_mirror'),
    );
    expect(authorQb.andWhere).not.toHaveBeenCalledWith(
      'object.authorUserId = :author',
      expect.anything(),
    );
    expect(authorQb.orderBy).toHaveBeenCalledWith('object.name', 'ASC');
  });

  it('фильтр цели похода показывает удалённые и маршрутные объекты', async () => {
    await service.list({ includeRoutes: true, includeDeleted: true });

    expect(authorQb.andWhere).not.toHaveBeenCalledWith(
      'object.deletedAt IS NULL',
    );
    expect(authorQb.andWhere).not.toHaveBeenCalledWith(
      expect.stringContaining('route_mirror'),
    );
  });
});

describe('ObjectsService: походы и люди вокруг объекта', () => {
  beforeEach(() => {
    repository.existsBy.mockReset();
    repository.findOne.mockReset();
    dataSource.query.mockReset();
  });

  /** Ответ на второй запрос людей: пользователи и «смотрящий бывалый». */
  function usersAnswer(viewerVisited = false, total = 390) {
    return [{ total, viewerVisited }];
  }

  it('несуществующий объект — 404, дальше запросов нет', async () => {
    dataSource.query.mockResolvedValueOnce([]);

    await expect(
      service.relations('999999', 'viewer-uuid'),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(dataSource.query).toHaveBeenCalledTimes(1);
    expect(dataSource.query.mock.calls[0]?.[0]).toContain('FROM objects o');
    expect(dataSource.query.mock.calls[0]?.[0]).toContain('FROM routes r');
  });

  it('отдаёт походы и людей с датами ISO и total отдельно от items', async () => {
    repository.existsBy.mockResolvedValue(true);
    dataSource.query
      .mockResolvedValueOnce([{ '?column?': 1 }])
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
          source: 'trip',
          lastAt: new Date('2026-11-14T02:00:00.000Z'),
          visitYear: null,
          visitMonth: null,
          visitDay: null,
          canCancel: false,
          total: '2',
        },
      ])
      .mockResolvedValueOnce(usersAnswer());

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
          source: 'trip',
          lastTripAt: '2026-11-14T02:00:00.000Z',
          visitYear: null,
          visitMonth: null,
          visitDay: null,
          canCancel: false,
        },
      ],
      total: 2,
      usersTotal: 390,
      // 2 из 390 — 0,51 %: считает сервер, клиент видит усечённый список.
      sharePercent: 0.51,
      viewerVisited: false,
    });

    expect(dataSource.query).toHaveBeenCalledTimes(4);
    expect(dataSource.query.mock.calls[0]?.[1]).toEqual(['1']);
    expect(dataSource.query.mock.calls[1]?.[1]).toEqual(['viewer-uuid', '1']);
    expect(dataSource.query.mock.calls[2]?.[1]).toEqual(['viewer-uuid', '1']);
    expect(dataSource.query.mock.calls[3]?.[1]).toEqual(['1', 'viewer-uuid']);
  });

  it('видимость похода спрашивается в обоих списках — та же, что у ленты', async () => {
    dataSource.query.mockImplementation(async (sql: string) =>
      sql.includes('FROM objects o') ? [{ '?column?': 1 }] : [],
    );

    await service.relations('1', 'viewer-uuid');

    const tripsSql = dataSource.query.mock.calls[1]?.[0] as string;
    const peopleSql = dataSource.query.mock.calls[2]?.[0] as string;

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
    dataSource.query.mockImplementation(async (sql: string) =>
      sql.includes('FROM objects o') ? [{ '?column?': 1 }] : [],
    );

    await service.relations('1', 'viewer-uuid');

    const tripsSql = dataSource.query.mock.calls[1]?.[0] as string;
    expect(tripsSql).toContain('t.completed_at IS NOT NULL');
    expect(tripsSql).toContain('t.cancelled_at IS NULL');
    // Подписи «Завершён» больше нет — значит, и поля отмены в строке нет.
    expect(tripsSql).not.toContain('t.cancelled_at AS "cancelledAt"');
    expect(tripsSql).toContain(
      'ORDER BY COALESCE(t.starts_at, t.completed_at) DESC NULLS LAST',
    );
  });

  it('в строке похода — идущие участники, организатор первым', async () => {
    dataSource.query.mockImplementation(async (sql: string) =>
      sql.includes('FROM objects o') ? [{ '?column?': 1 }] : [],
    );

    await service.relations('1', 'viewer-uuid');

    const tripsSql = dataSource.query.mock.calls[1]?.[0] as string;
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
      .mockResolvedValueOnce([{ '?column?': 1 }])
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
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]);

    const result = await service.relations('1', 'viewer-uuid');
    const [long, empty] = result.trips.items;

    expect(long?.routePreview).toHaveLength(240);
    expect(long?.routePreview?.endsWith('…')).toBe(true);
    expect(empty?.routePreview).toBeNull();
  });

  it('люди — поход, а ручная отметка уступает походу и идёт с частями даты', async () => {
    repository.existsBy.mockResolvedValue(true);
    dataSource.query
      .mockResolvedValueOnce([{ '?column?': 1 }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        {
          id: 'user-anna',
          displayName: 'Анна',
          avatarUrl: null,
          source: 'trip',
          lastAt: new Date('2026-11-14T02:00:00.000Z'),
          visitYear: null,
          visitMonth: null,
          visitDay: null,
          canCancel: false,
          total: '2',
        },
        {
          id: 'user-me',
          displayName: 'Я',
          avatarUrl: null,
          source: 'manual',
          lastAt: '2024-01-01',
          visitYear: 2024,
          visitMonth: null,
          visitDay: null,
          canCancel: true,
          total: '2',
        },
      ])
      .mockResolvedValueOnce(usersAnswer(true));

    const result = await service.relations('1', 'user-me');

    const peopleSql = dataSource.query.mock.calls[2]?.[0] as string;
    expect(peopleSql).toContain('t.completed_at IS NOT NULL');
    expect(peopleSql).toContain('t.cancelled_at IS NULL');
    expect(peopleSql).toContain("person.status = 'going'");
    expect(peopleSql).toContain('GROUP BY person.user_id');
    expect(peopleSql).toContain('max(COALESCE(t.starts_at, t.completed_at))');
    // Ручная отметка: одна строка на человека, с датой по частям.
    expect(peopleSql).toContain('object_visits');
    expect(peopleSql).toContain('make_date');
    // Поход главнее: ручная строка отбрасывается, если человек был походом.
    expect(peopleSql).toContain('NOT EXISTS');
    // Без даты — в конец списка, как просил заказчик.
    expect(peopleSql).toContain('ORDER BY visits.last_at DESC NULLS LAST');
    // Строка ведёт в /people/:id — у человека без аккаунта профиля нет.
    expect(peopleSql).toContain('u.deleted_at IS NULL');
    expect(peopleSql).toContain('u.is_virtual = false');

    expect(result.people.items[1]).toMatchObject({
      id: 'user-me',
      source: 'manual',
      lastTripAt: null,
      visitYear: 2024,
      visitMonth: null,
      visitDay: null,
      canCancel: true,
    });
    expect(result.people.viewerVisited).toBe(true);
  });

  it('пустые списки — это нули, а не выдуманные строки', async () => {
    repository.existsBy.mockResolvedValue(true);
    dataSource.query
      .mockResolvedValueOnce([{ '?column?': 1 }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce(usersAnswer());

    const result = await service.relations('1774', 'viewer-uuid');

    expect(result).toEqual({
      trips: { items: [], total: 0 },
      people: {
        items: [],
        total: 0,
        usersTotal: 390,
        sharePercent: 0,
        viewerVisited: false,
      },
    });
  });
});

describe('ObjectsService: ручная отметка «я здесь был» (04.12.2026)', () => {
  beforeEach(() => {
    repository.existsBy.mockReset();
    repository.findOne.mockReset();
    dataSource.query.mockReset();
  });

  it('несуществующий объект — 404', async () => {
    repository.findOne.mockResolvedValue(null);

    await expect(
      service.visit('1', 'user-1', { year: 2020 }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(dataSource.query).not.toHaveBeenCalled();
  });

  it('у неточечного объекта отметки нет', async () => {
    repository.findOne.mockResolvedValue({ id: '1', type: 'озеро' });

    await expect(
      service.visit('1', 'user-1', { year: 2020 }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(dataSource.query).not.toHaveBeenCalled();
  });

  it('месяц без года и день без месяца — 400 до запросов', async () => {
    repository.findOne.mockResolvedValue({ id: '1', type: 'вершина' });

    await expect(
      service.visit('1', 'user-1', { month: 6 }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.visit('1', 'user-1', { year: 2020, day: 14 }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(dataSource.query).not.toHaveBeenCalled();
  });

  it('несуществующая дата — 400', async () => {
    repository.findOne.mockResolvedValue({ id: '1', type: 'вершина' });

    await expect(
      service.visit('1', 'user-1', { year: 2021, month: 2, day: 30 }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('без даты сохраняется «не помню»: все три поля null', async () => {
    repository.findOne.mockResolvedValue({ id: '1', type: 'вершина' });
    dataSource.query.mockResolvedValueOnce([]).mockResolvedValueOnce([]);

    await service.visit('1', 'user-1', {});

    expect(dataSource.query).toHaveBeenCalledTimes(2);
    expect(dataSource.query.mock.calls[1]?.[1]).toEqual([
      '1',
      'user-1',
      null,
      null,
      null,
    ]);
    expect(dataSource.query.mock.calls[1]?.[0]).toContain('ON CONFLICT');
  });

  it('был походом — ручная строка удаляется, ответ 409', async () => {
    repository.findOne.mockResolvedValue({ id: '1', type: 'вершина' });
    dataSource.query
      .mockResolvedValueOnce([{ '?column?': 1 }])
      .mockResolvedValueOnce([]);

    await expect(
      service.visit('1', 'user-1', { year: 2020 }),
    ).rejects.toBeInstanceOf(ConflictException);

    expect(dataSource.query.mock.calls[1]?.[0]).toContain('DELETE FROM object_visits');
    expect(dataSource.query.mock.calls[1]?.[1]).toEqual(['1', 'user-1']);
  });

  it('снятие своей отметки — DELETE по паре, без ошибки на пустом', async () => {
    repository.existsBy.mockResolvedValue(true);
    dataSource.query.mockResolvedValue([]);

    await service.cancelVisit('1', 'user-1');

    expect(dataSource.query).toHaveBeenCalledWith(expect.stringContaining('DELETE FROM object_visits'), [
      '1',
      'user-1',
    ]);
  });
});

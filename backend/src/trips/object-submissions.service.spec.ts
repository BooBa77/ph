import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';

import { ProjectHistoryEntry } from './entities/project-history.entity';
import { Trip } from './entities/trip.entity';
import { TripRouteElement } from './entities/trip-route-element.entity';
import { GeoObject } from './entities/geo-object.entity';
import { ObjectSubmissionsService } from './object-submissions.service';
import { USER_GROUP } from '../users/user-groups.service';
import { User } from '../users/entities/user.entity';

/**
 * Права на объект (05.12.2026).
 *
 * Проверяем модель, которую утвердил заказчик:
 *  - автор правит и удаляет свой объект, даже не будучи картографом;
 *  - чужой объект не правит никто, включая картографа;
 *  - импортированный объект (`author_user_id IS NULL`) править нельзя,
 *    а координаты картографу — можно;
 *  - удаление с ссылками (дети, походы, маршрут) — 409, а не 500;
 *  - создание пишет автора и дату, имя берёт из трека nakarte, но сеть
 *    не мешает, если имя введено руками;
 *  - точка берётся из трека (`nktl`), а не из центра карты (`m`): на этом
 *    картограф 05.12.2026 получал объект в стороне от поставленной точки.
 */
const AUTHOR = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';

interface Harness {
  service: ObjectSubmissionsService;
  objectRepo: Record<string, ReturnType<typeof vi.fn>>;
  userRepo: Record<string, ReturnType<typeof vi.fn>>;
  historyRepo: Record<string, ReturnType<typeof vi.fn>>;
  tripRepo: Record<string, ReturnType<typeof vi.fn>>;
  tripQb: Record<string, ReturnType<typeof vi.fn>>;
  routeRepo: Record<string, ReturnType<typeof vi.fn>>;
  objectQb: Record<string, ReturnType<typeof vi.fn>>;
  userGroups: { isMember: ReturnType<typeof vi.fn> };
  tracks: { resolve: ReturnType<typeof vi.fn> };
  dataSource: { transaction: ReturnType<typeof vi.fn> };
  manager: { query: ReturnType<typeof vi.fn> };
}

function harness(): Harness {
  const objectQb = {
    where: vi.fn().mockReturnThis(),
    andWhere: vi.fn().mockReturnThis(),
    getOne: vi.fn().mockResolvedValue(null),
  };
  const objectRepo = {
    findOne: vi.fn(),
    count: vi.fn().mockResolvedValue(0),
    save: vi.fn(async (entity: GeoObject) => entity),
    update: vi.fn().mockResolvedValue({ affected: 1 }),
    delete: vi.fn().mockResolvedValue({ affected: 1 }),
    create: vi.fn((values: Partial<GeoObject>) => values),
    createQueryBuilder: vi.fn(() => objectQb),
  };
  const userRepo = {
    findOne: vi.fn().mockResolvedValue({
      id: AUTHOR,
      displayName: 'Борис',
    }),
  };
  const historyRepo = { save: vi.fn(async (entry) => entry) };
  const tripQb = {
    where: vi.fn().mockReturnThis(),
    getCount: vi.fn().mockResolvedValue(0),
  };
  const tripRepo = {
    count: vi.fn().mockResolvedValue(0),
    createQueryBuilder: vi.fn(() => tripQb),
  };
  const routeRepo = { count: vi.fn().mockResolvedValue(0) };

  const repositories = new Map<unknown, unknown>([
    [GeoObject, objectRepo],
    [User, userRepo],
    [ProjectHistoryEntry, historyRepo],
    [Trip, tripRepo],
    [TripRouteElement, routeRepo],
  ]);

  const manager = {
    getRepository: (entity: unknown) => repositories.get(entity),
    query: vi.fn().mockResolvedValue([]),
  };
  const dataSource = {
    transaction: vi.fn(async (callback: (m: unknown) => unknown) =>
      callback(manager),
    ),
  };
  const userGroups = { isMember: vi.fn().mockResolvedValue(true) };
  const tracks = { resolve: vi.fn().mockResolvedValue(null) };

  const service = new ObjectSubmissionsService(
    dataSource as never,
    userGroups as never,
    tracks as never,
  );

  return {
    service,
    objectRepo,
    userRepo,
    historyRepo,
    tripRepo,
    tripQb,
    routeRepo,
    objectQb,
    userGroups,
    tracks,
    dataSource,
    manager,
  };
}

function makeObject(overrides: Partial<GeoObject> = {}): GeoObject {
  return {
    id: '10',
    name: 'Пик Черского',
    nameStressed: null,
    type: 'вершина',
    url: null,
    latitude: 51.5,
    longitude: 103.6,
    coordSource: 'exact',
    mapScale: 14,
    parentId: '1',
    parent: { id: '1', name: 'Хамар-Дабан', type: 'район' } as GeoObject,
    authorUserId: AUTHOR,
    author: {
      id: AUTHOR,
      displayName: 'Борис',
      avatarUrl: '/uploads/boris.webp',
    } as User,
    createdAt: new Date('2026-12-05T10:15:00.000Z'),
    ...overrides,
  } as GeoObject;
}

describe('ObjectSubmissionsService: правка автором', () => {
  let h: Harness;

  beforeEach(() => {
    h = harness();
  });

  it('автор меняет имя, тип и район, история пишет изменение', async () => {
    h.objectRepo.findOne
      .mockResolvedValueOnce(makeObject())
      .mockResolvedValueOnce({
        id: '2',
        name: 'Баргузинский',
        type: 'район',
      });

    const result = await h.service.updateObject(AUTHOR, '10', {
      name: 'Пик Черского (новый)',
      type: 'перевал',
      parentId: '2',
    });

    expect(result.name).toBe('Пик Черского (новый)');
    expect(result.type).toBe('перевал');
    expect(result.parentId).toBe('2');
    expect(h.objectRepo.save).toHaveBeenCalledTimes(1);
    expect(h.historyRepo.save).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'object_updated',
        actorUserId: AUTHOR,
        objectId: '10',
        objectName: 'Пик Черского (новый)',
      }),
    );
    const details = h.historyRepo.save.mock.calls[0]![0].details as {
      changes: unknown[];
    };
    expect(details.changes).toHaveLength(3);
  });

  it('автор ставит новую точку треком — координаты из трека', async () => {
    h.objectRepo.findOne.mockResolvedValueOnce(makeObject());
    h.tracks.resolve.mockResolvedValueOnce({
      name: 'Новая точка',
      trackName: 'Новая точка',
      pointName: 'Новая точка',
      lat: 51.70001,
      lng: 103.70002,
    });

    const result = await h.service.updateObject(AUTHOR, '10', {
      nakarteUrl:
        'https://nakarte.me/#m=16/51.5/103.6&min=1/1/1/1&l=O&nktl=track123',
    });

    expect(h.tracks.resolve).toHaveBeenCalledWith('track123');
    expect(result.latitude).toBeCloseTo(51.70001, 5);
    expect(result.longitude).toBeCloseTo(103.70002, 5);
  });

  it('чужой объект не правит даже картограф: 403', async () => {
    h.objectRepo.findOne.mockResolvedValueOnce(
      makeObject({ authorUserId: OTHER }),
    );

    await expect(
      h.service.updateObject(AUTHOR, '10', { name: 'Чужое имя' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(h.objectRepo.save).not.toHaveBeenCalled();
  });

  it('импортированный объект не правит никто: 403', async () => {
    h.objectRepo.findOne.mockResolvedValueOnce(
      makeObject({ authorUserId: null, author: null }),
    );

    await expect(
      h.service.updateObject(AUTHOR, '10', { name: 'Имя' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('пустое тело — 400, а не пустая правка', async () => {
    await expect(h.service.updateObject(AUTHOR, '10', {})).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('дубль по имени, типу и району — 409', async () => {
    h.objectRepo.findOne.mockResolvedValueOnce(makeObject());
    h.objectQb.getOne.mockResolvedValueOnce({ id: '99' });

    await expect(
      h.service.updateObject(AUTHOR, '10', { name: 'Пик Черского' }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(h.objectRepo.save).not.toHaveBeenCalled();
  });
});

describe('ObjectSubmissionsService: удаление автором', () => {
  let h: Harness;

  beforeEach(() => {
    h = harness();
  });

  it('автор удаляет свой объект, история хранит снимок', async () => {
    h.objectRepo.findOne.mockResolvedValueOnce(makeObject());

    await h.service.deleteObject(AUTHOR, '10');

    expect(h.objectRepo.delete).toHaveBeenCalledWith({ id: '10' });
    expect(h.historyRepo.save).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'object_deleted',
        actorUserId: AUTHOR,
        objectId: '10',
        objectName: 'Пик Черского',
        details: expect.objectContaining({ type: 'вершина' }),
      }),
    );
  });

  it('объект с детьми не удаляется: 409 и объяснение', async () => {
    h.objectRepo.findOne.mockResolvedValueOnce(makeObject());
    h.objectRepo.count.mockResolvedValueOnce(2);

    await expect(h.service.deleteObject(AUTHOR, '10')).rejects.toThrow(
      /2 дочерних/,
    );
    expect(h.objectRepo.delete).not.toHaveBeenCalled();
  });

  it('объект-цель похода удаляется мягко: строка остаётся для истории', async () => {
    h.objectRepo.findOne.mockResolvedValueOnce(makeObject());
    h.manager.query.mockImplementation(async (sql: string) =>
      sql.includes('FROM trips t') ? [{ exists: 1 }] : [],
    );

    await h.service.deleteObject(AUTHOR, '10');

    expect(h.objectRepo.update).toHaveBeenCalledWith(
      { id: '10' },
      { deletedAt: expect.any(Date) },
    );
    expect(h.objectRepo.delete).not.toHaveBeenCalled();
    expect(h.historyRepo.save).toHaveBeenCalledWith(
      expect.objectContaining({ event: 'object_deleted', objectId: '10' }),
    );
  });

  it('объект, упомянутый в маршруте, удаляется мягко', async () => {
    h.objectRepo.findOne.mockResolvedValueOnce(makeObject());
    h.manager.query.mockImplementation(async (sql: string) =>
      sql.includes('trip_route_elements') ? [{ exists: 1 }] : [],
    );

    await h.service.deleteObject(AUTHOR, '10');

    expect(h.objectRepo.update).toHaveBeenCalledWith(
      { id: '10' },
      { deletedAt: expect.any(Date) },
    );
    expect(h.objectRepo.delete).not.toHaveBeenCalled();
  });

  it('чужой объект удалить нельзя: 403', async () => {
    h.objectRepo.findOne.mockResolvedValueOnce(
      makeObject({ authorUserId: OTHER }),
    );

    await expect(h.service.deleteObject(AUTHOR, '10')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(h.objectRepo.delete).not.toHaveBeenCalled();
  });
});

describe('ObjectSubmissionsService: координаты картографом', () => {
  let h: Harness;

  beforeEach(() => {
    h = harness();
  });

  it('картограф уточняет импортированный объект', async () => {
    h.objectRepo.findOne.mockResolvedValueOnce(
      makeObject({ authorUserId: null, author: null }),
    );

    const result = await h.service.refineCoordinates(AUTHOR, '10', {
      nakarteUrl: 'https://nakarte.me/#m=14/51.51881/103.63360',
    });

    expect(h.userGroups.isMember).toHaveBeenCalledWith(
      AUTHOR,
      USER_GROUP.cartographers,
    );
    expect(result.latitude).toBeCloseTo(51.51881, 5);
    expect(result.coordSource).toBe('exact');
    expect(h.historyRepo.save).toHaveBeenCalledWith(
      expect.objectContaining({ event: 'object_coordinates_refined' }),
    );
  });

  it('точка берётся из трека, а не из центра карты', async () => {
    h.objectRepo.findOne.mockResolvedValueOnce(
      makeObject({ authorUserId: null, author: null }),
    );
    h.tracks.resolve.mockResolvedValueOnce({
      name: 'Пик Черского',
      trackName: 'Пик Черского',
      pointName: 'Пик Черского',
      lat: 51.51566812489439,
      lng: 103.62592837965062,
    });

    const result = await h.service.refineCoordinates(AUTHOR, '10', {
      nakarteUrl:
        'https://nakarte.me/#m=16/51.51590/103.62860&min=1/1/1/1&l=O&nktl=gVi2q9CBXZEQlOmPxehSmw',
    });

    expect(h.tracks.resolve).toHaveBeenCalledWith('gVi2q9CBXZEQlOmPxehSmw');
    expect(result.latitude).toBeCloseTo(51.515668, 5);
    expect(result.longitude).toBeCloseTo(103.625928, 5);
  });

  it('трек не прочитался — остаётся центр карты', async () => {
    h.objectRepo.findOne.mockResolvedValueOnce(
      makeObject({ authorUserId: null, author: null }),
    );

    const result = await h.service.refineCoordinates(AUTHOR, '10', {
      nakarteUrl: 'https://nakarte.me/#m=16/51.5159/103.6286&nktl=broken',
    });

    expect(h.tracks.resolve).toHaveBeenCalledWith('broken');
    expect(result.latitude).toBeCloseTo(51.5159, 5);
  });

  it('авторский объект картограф не уточняет: 403', async () => {
    h.objectRepo.findOne.mockResolvedValueOnce(makeObject());

    await expect(
      h.service.refineCoordinates(AUTHOR, '10', {
        nakarteUrl: 'https://nakarte.me/#m=14/51.51881/103.63360',
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(h.objectRepo.save).not.toHaveBeenCalled();
  });

  it('без группы — 403 ещё до похода в объект', async () => {
    h.userGroups.isMember.mockResolvedValueOnce(false);

    await expect(
      h.service.refineCoordinates(OTHER, '10', {
        nakarteUrl: 'https://nakarte.me/#m=14/51.51881/103.63360',
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(h.objectRepo.findOne).not.toHaveBeenCalled();
  });
});

describe('ObjectSubmissionsService: создание объектом', () => {
  let h: Harness;

  beforeEach(() => {
    h = harness();
    h.objectRepo.findOne.mockResolvedValue({
      id: '1',
      name: 'Хамар-Дабан',
      type: 'район',
    });
  });

  function link(): string {
    return 'https://nakarte.me/#m=14/52.3/104.3&nktl=THxuSI7lKAIQNKR-0UPIMg';
  }

  it('автор и дата записываются, имя берётся из трека nakarte', async () => {
    h.tracks.resolve.mockResolvedValueOnce({
      name: 'Ушаковское кольцо',
      trackName: 'Ушаковское кольцо ТРЕК',
      pointName: 'Ушаковское кольцо',
      lat: 52.29855,
      lng: 104.29668,
    });
    h.objectRepo.save.mockImplementationOnce(async (entity: GeoObject) => ({
      ...entity,
      id: '100',
    }));

    const result = await h.service.createObject(AUTHOR, {
      type: 'вершина',
      parentId: '1',
      nakarteUrl: link(),
    });

    expect(result.name).toBe('Ушаковское кольцо');
    expect(result.author?.id).toBe(AUTHOR);
    expect(result.createdAt).not.toBeNull();
    expect(h.objectRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({
        authorUserId: AUTHOR,
        createdAt: expect.any(Date),
      }),
    );
    expect(h.historyRepo.save).toHaveBeenCalledWith(
      expect.objectContaining({ event: 'object_created' }),
    );
  });

  it('сеть не ответила, но имя введено руками — объект создаётся', async () => {
    h.objectRepo.save.mockImplementationOnce(async (entity: GeoObject) => ({
      ...entity,
      id: '101',
    }));

    const result = await h.service.createObject(AUTHOR, {
      name: 'Ручное имя',
      type: 'вершина',
      parentId: '1',
      nakarteUrl: link(),
    });

    expect(result.name).toBe('Ручное имя');
    expect(h.tracks.resolve).toHaveBeenCalledTimes(1);
  });

  it('имени нет и трек не прочитан — 400 с подсказкой', async () => {
    await expect(
      h.service.createObject(AUTHOR, {
        type: 'вершина',
        parentId: '1',
        nakarteUrl: link(),
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(h.objectRepo.save).not.toHaveBeenCalled();
  });
});

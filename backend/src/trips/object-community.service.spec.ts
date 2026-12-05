import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ForbiddenException, NotFoundException } from '@nestjs/common';

import { adminUserIds } from '../calendar/admin';
import { User } from '../users/entities/user.entity';
import { UserGroupMember } from '../users/entities/user-group-member.entity';
import { ProjectHistoryEntry } from './entities/project-history.entity';
import { ObjectCommunityService } from './object-community.service';

/**
 * «Географическое сообщество» (05.12.2026).
 *
 * Проверяем админскую ограду и смысл экрана: список участников собирается
 * по группам, поиск показывает текущие группы, назначение идемпотентно,
 * отзыв удаляет строку. Удалённые и виртуальные в состав не попадают:
 * группу некому выдавать — входа у них нет.
 *
 * Отдельно — история (05.12.2026): назначение и отзыв пишут событие в
 * `project_history` той же транзакцией, что и членство, а ручка истории
 * отдаёт свежие сверху с курсором `before` и `hasMore`.
 */
const ADMIN = adminUserIds()[0]!;
const USER = '22222222-2222-4222-8222-222222222222';

const groupsRepository = {
  find: vi.fn(),
  findOne: vi.fn(),
};
const membersRepository = {
  find: vi.fn(),
  upsert: vi.fn(),
  delete: vi.fn(),
};
const historyRepository = {
  createQueryBuilder: vi.fn(),
};
const usersService = {
  searchForAdmin: vi.fn(),
  findById: vi.fn(),
};

/** Репозитории внутри транзакции: членство, история и сам админ. */
const txMembers = { findOne: vi.fn(), upsert: vi.fn(), delete: vi.fn() };
const txHistory = { save: vi.fn() };
const txUsers = { findOne: vi.fn() };
const manager = {
  getRepository: vi.fn((entity: unknown) => {
    if (entity === UserGroupMember) return txMembers;
    if (entity === ProjectHistoryEntry) return txHistory;
    return txUsers;
  }),
};
const dataSource = {
  transaction: vi.fn(async (work: (m: typeof manager) => Promise<void>) =>
    work(manager),
  ),
};

const service = new ObjectCommunityService(
  usersService as never,
  groupsRepository as never,
  membersRepository as never,
  historyRepository as never,
  dataSource as never,
);

function makeUser(overrides: Partial<User> = {}): User {
  return {
    id: USER,
    displayName: 'Борис',
    avatarUrl: '/uploads/boris.webp',
    deletedAt: null,
    isVirtual: false,
    ...overrides,
  } as User;
}

function makeEntry(
  overrides: Partial<ProjectHistoryEntry> = {},
): ProjectHistoryEntry {
  return {
    id: '10',
    event: 'group_assigned',
    actorUserId: ADMIN,
    actorName: 'Админ',
    objectId: null,
    objectName: null,
    details: {
      groupCode: 'researchers',
      groupTitle: 'Исследователи',
      targetUserId: USER,
      targetName: 'Борис',
    },
    createdAt: new Date('2026-12-05T12:00:00.000Z'),
    ...overrides,
  } as ProjectHistoryEntry;
}

function builderFor(rows: ProjectHistoryEntry[]) {
  const builder = {
    orderBy: vi.fn(() => builder),
    take: vi.fn(() => builder),
    where: vi.fn(() => builder),
    getMany: vi.fn().mockResolvedValue(rows),
  };
  return builder;
}

describe('ObjectCommunityService', () => {
  beforeEach(() => {
    groupsRepository.find.mockReset();
    groupsRepository.findOne.mockReset();
    membersRepository.find.mockReset();
    membersRepository.upsert.mockReset();
    membersRepository.delete.mockReset();
    historyRepository.createQueryBuilder.mockReset();
    usersService.searchForAdmin.mockReset();
    usersService.findById.mockReset();
    txMembers.findOne.mockReset().mockResolvedValue(null);
    txMembers.upsert.mockReset();
    txMembers.delete.mockReset().mockResolvedValue({ affected: 1 });
    txHistory.save.mockReset();
    txUsers.findOne.mockReset().mockResolvedValue({ displayName: 'Админ' });
    manager.getRepository.mockClear();
    dataSource.transaction.mockClear();
  });

  it('не-админу отказывает ещё до запросов', async () => {
    await expect(service.list(USER)).rejects.toBeInstanceOf(ForbiddenException);
    expect(groupsRepository.find).not.toHaveBeenCalled();
  });

  it('список: группы и участники, удалённые и виртуальные пропущены', async () => {
    groupsRepository.find.mockResolvedValue([
      { code: 'cartographers', title: 'Картографы' },
      { code: 'researchers', title: 'Исследователи' },
    ]);
    membersRepository.find.mockResolvedValue([
      {
        groupCode: 'cartographers',
        user: makeUser({ id: 'u1', displayName: 'Михаил' }),
      },
      {
        groupCode: 'researchers',
        user: makeUser({ id: 'u1', displayName: 'Михаил' }),
      },
      {
        groupCode: 'cartographers',
        user: makeUser({ id: 'u2', deletedAt: new Date() }),
      },
      {
        groupCode: 'researchers',
        user: makeUser({ id: 'u3', isVirtual: true }),
      },
    ]);

    const result = await service.list(ADMIN);

    expect(result.groups).toEqual([
      { code: 'cartographers', title: 'Картографы' },
      { code: 'researchers', title: 'Исследователи' },
    ]);
    expect(result.members).toEqual([
      {
        id: 'u1',
        displayName: 'Михаил',
        avatarUrl: '/uploads/boris.webp',
        groups: ['cartographers', 'researchers'],
      },
    ]);
  });

  it('поиск показывает группы найденного человека', async () => {
    usersService.searchForAdmin.mockResolvedValue([makeUser()]);
    membersRepository.find.mockResolvedValue([
      { groupCode: 'cartographers', userId: USER },
    ]);

    const result = await service.search(ADMIN, 'Бор');

    expect(result.users).toEqual([
      {
        id: USER,
        displayName: 'Борис',
        avatarUrl: '/uploads/boris.webp',
        groups: ['cartographers'],
      },
    ]);
  });

  it('назначение: пишет членство, событие и возвращает новый состав', async () => {
    groupsRepository.findOne.mockResolvedValue({
      code: 'researchers',
      title: 'Исследователи',
    });
    usersService.findById.mockResolvedValue(makeUser());
    membersRepository.find.mockResolvedValue([
      { groupCode: 'cartographers', userId: USER },
      { groupCode: 'researchers', userId: USER },
    ]);

    const result = await service.assign(ADMIN, USER, 'researchers');

    expect(dataSource.transaction).toHaveBeenCalledTimes(1);
    expect(txMembers.upsert).toHaveBeenCalledWith(
      { groupCode: 'researchers', userId: USER },
      { conflictPaths: ['groupCode', 'userId'] },
    );
    expect(txHistory.save).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'group_assigned',
        actorUserId: ADMIN,
        actorName: 'Админ',
        objectId: null,
        objectName: null,
        details: {
          groupCode: 'researchers',
          groupTitle: 'Исследователи',
          targetUserId: USER,
          targetName: 'Борис',
        },
      }),
    );
    expect(result.groups).toEqual(['cartographers', 'researchers']);
  });

  it('повторное назначение не пишет событие: состав не изменился', async () => {
    groupsRepository.findOne.mockResolvedValue({
      code: 'researchers',
      title: 'Исследователи',
    });
    usersService.findById.mockResolvedValue(makeUser());
    txMembers.findOne.mockResolvedValue({
      groupCode: 'researchers',
      userId: USER,
    });
    membersRepository.find.mockResolvedValue([
      { groupCode: 'researchers', userId: USER },
    ]);

    await service.assign(ADMIN, USER, 'researchers');

    expect(txHistory.save).not.toHaveBeenCalled();
  });

  it('неизвестная группа — ошибка, а не строка в базе', async () => {
    groupsRepository.findOne.mockResolvedValue(null);

    await expect(
      service.assign(ADMIN, USER, 'admins'),
    ).rejects.toThrow(/Неизвестная группа/);
    expect(dataSource.transaction).not.toHaveBeenCalled();
  });

  it('удалённого человека назначить нельзя: 404', async () => {
    groupsRepository.findOne.mockResolvedValue({
      code: 'researchers',
      title: 'Исследователи',
    });
    usersService.findById.mockResolvedValue(null);

    await expect(
      service.assign(ADMIN, USER, 'researchers'),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('отзыв удаляет строку членства и пишет событие', async () => {
    groupsRepository.findOne.mockResolvedValue({
      code: 'cartographers',
      title: 'Картографы',
    });
    usersService.findById.mockResolvedValue(makeUser());

    await service.revoke(ADMIN, USER, 'cartographers');

    expect(txMembers.delete).toHaveBeenCalledWith({
      groupCode: 'cartographers',
      userId: USER,
    });
    expect(txHistory.save).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'group_revoked',
        actorUserId: ADMIN,
        details: expect.objectContaining({
          groupCode: 'cartographers',
          groupTitle: 'Картографы',
          targetName: 'Борис',
        }),
      }),
    );
  });

  it('отзыв несуществующей группы событие не пишет', async () => {
    groupsRepository.findOne.mockResolvedValue({
      code: 'cartographers',
      title: 'Картографы',
    });
    usersService.findById.mockResolvedValue(makeUser());
    txMembers.delete.mockResolvedValue({ affected: 0 });

    await service.revoke(ADMIN, USER, 'cartographers');

    expect(txHistory.save).not.toHaveBeenCalled();
  });

  it('история: не-админу 403 и запрос не строится', async () => {
    await expect(service.history(USER, {})).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(historyRepository.createQueryBuilder).not.toHaveBeenCalled();
  });

  it('история: свежие сверху, limit+1 даёт hasMore и курсор', async () => {
    const builder = builderFor([makeEntry({ id: '9' }), makeEntry()]);
    historyRepository.createQueryBuilder.mockReturnValue(builder);

    const result = await service.history(ADMIN, { before: '10', limit: 1 });

    expect(historyRepository.createQueryBuilder).toHaveBeenCalledWith('entry');
    expect(builder.orderBy).toHaveBeenCalledWith('entry.id', 'DESC');
    expect(builder.take).toHaveBeenCalledWith(2);
    expect(builder.where).toHaveBeenCalledWith('entry.id < :before', {
      before: '10',
    });
    expect(result.hasMore).toBe(true);
    expect(result.items).toHaveLength(1);
    expect(result.items[0]).toEqual({
      id: '9',
      createdAt: '2026-12-05T12:00:00.000Z',
      event: 'group_assigned',
      actorName: 'Админ',
      targetName: 'Борис',
      groupTitle: 'Исследователи',
      objectId: null,
      objectName: null,
    });
  });

  it('история: объектное событие отдаёт объект и пустые поля назначения', async () => {
    const builder = builderFor([
      makeEntry({
        id: '5',
        event: 'object_created',
        actorName: 'Борис',
        objectId: '4862',
        objectName: 'Пик Черского',
        details: { type: 'вершина' },
      }),
    ]);
    historyRepository.createQueryBuilder.mockReturnValue(builder);

    const result = await service.history(ADMIN, {});

    expect(builder.take).toHaveBeenCalledWith(51);
    expect(builder.where).not.toHaveBeenCalled();
    expect(result.hasMore).toBe(false);
    expect(result.items[0]).toEqual(
      expect.objectContaining({
        event: 'object_created',
        targetName: null,
        groupTitle: null,
        objectId: '4862',
        objectName: 'Пик Черского',
      }),
    );
  });

  it('пустая история — пустой список без hasMore', async () => {
    historyRepository.createQueryBuilder.mockReturnValue(builderFor([]));

    const result = await service.history(ADMIN, { limit: 50 });

    expect(result).toEqual({ items: [], hasMore: false });
  });
});

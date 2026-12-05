import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ForbiddenException, NotFoundException } from '@nestjs/common';

import { adminUserIds } from '../calendar/admin';
import { User } from '../users/entities/user.entity';
import { ObjectCommunityService } from './object-community.service';

/**
 * «Географическое сообщество» (05.12.2026).
 *
 * Проверяем админскую ограду и смысл экрана: список участников собирается
 * по группам, поиск показывает текущие группы, назначение идемпотентно,
 * отзыв удаляет строку. Удалённые и виртуальные в состав не попадают:
 * группу некому выдавать — входа у них нет.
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
const usersService = {
  searchForAdmin: vi.fn(),
  findById: vi.fn(),
};

const service = new ObjectCommunityService(
  usersService as never,
  groupsRepository as never,
  membersRepository as never,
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

describe('ObjectCommunityService', () => {
  beforeEach(() => {
    groupsRepository.find.mockReset();
    groupsRepository.findOne.mockReset();
    membersRepository.find.mockReset();
    membersRepository.upsert.mockReset();
    membersRepository.delete.mockReset();
    usersService.searchForAdmin.mockReset();
    usersService.findById.mockReset();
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

  it('назначение: пишет членство и возвращает новый состав', async () => {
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

    expect(membersRepository.upsert).toHaveBeenCalledWith(
      { groupCode: 'researchers', userId: USER },
      { conflictPaths: ['groupCode', 'userId'] },
    );
    expect(result.groups).toEqual(['cartographers', 'researchers']);
  });

  it('неизвестная группа — ошибка, а не строка в базе', async () => {
    groupsRepository.findOne.mockResolvedValue(null);

    await expect(
      service.assign(ADMIN, USER, 'admins'),
    ).rejects.toThrow(/Неизвестная группа/);
    expect(membersRepository.upsert).not.toHaveBeenCalled();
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

  it('отзыв удаляет строку членства', async () => {
    groupsRepository.findOne.mockResolvedValue({
      code: 'cartographers',
      title: 'Картографы',
    });
    usersService.findById.mockResolvedValue(makeUser());

    await service.revoke(ADMIN, USER, 'cartographers');

    expect(membersRepository.delete).toHaveBeenCalledWith({
      groupCode: 'cartographers',
      userId: USER,
    });
  });
});

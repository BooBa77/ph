import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';

import { isAdminUser } from '../calendar/admin';
import { User } from '../users/entities/user.entity';
import { UserGroupMember } from '../users/entities/user-group-member.entity';
import { UserGroup } from '../users/entities/user-group.entity';
import { UsersService } from '../users/users.service';
import {
  CommunityListDto,
  CommunityMemberDto,
  CommunitySearchDto,
} from './dto/object-community.dto';

/**
 * «Географическое сообщество» в админке (05.12.2026).
 *
 * Заказчик: членство в группах `cartographers`/`researchers` до сих пор
 * заводилось только SQL, а нужен экран. Здесь — чтение состава, поиск
 * человека и назначение/отзыв группы. Права те же, что у книги обмена:
 * `isAdminUser` (захардкоженный UUID), а не группа объектов. Админ,
 * назначив себе картографа, получает и права картографа — но это его
 * осознанное действие, а не автоматическое следствие админки.
 *
 * Сервис живёт в модуле походов, потому что объекты — его домен; людей
 * он читает через `UsersService`, а членство — напрямую, чтобы не тащить
 * в `UserGroupsService` админские операции.
 */
@Injectable()
export class ObjectCommunityService {
  constructor(
    private readonly usersService: UsersService,
    @InjectRepository(UserGroup)
    private readonly groupsRepository: Repository<UserGroup>,
    @InjectRepository(UserGroupMember)
    private readonly membersRepository: Repository<UserGroupMember>,
  ) {}

  /** Все группы и все участники — одной пачкой для экрана. */
  async list(adminId: string): Promise<CommunityListDto> {
    this.assertAdmin(adminId);

    const [groups, members] = await Promise.all([
      this.groupsRepository.find({ order: { code: 'ASC' } }),
      this.membersRepository.find({
        relations: { user: true },
        order: { groupCode: 'ASC' },
      }),
    ]);

    const byUser = new Map<string, CommunityMemberDto>();

    for (const member of members) {
      const user = member.user;
      if (user === null || user.deletedAt !== null || user.isVirtual) continue;

      const existing = byUser.get(user.id);
      if (existing) {
        existing.groups.push(member.groupCode);
      } else {
        byUser.set(user.id, {
          id: user.id,
          displayName: user.displayName,
          avatarUrl: user.avatarUrl,
          groups: [member.groupCode],
        });
      }
    }

    return {
      groups: groups.map((group) => ({
        code: group.code,
        title: group.title,
      })),
      members: [...byUser.values()].sort((left, right) =>
        left.displayName.localeCompare(right.displayName, 'ru'),
      ),
    };
  }

  /** Поиск человека по имени с его текущими группами. */
  async search(adminId: string, search?: string): Promise<CommunitySearchDto> {
    this.assertAdmin(adminId);

    const users = await this.usersService.searchForAdmin(search);
    const codes = await this.codesForUsers(users.map((user) => user.id));

    return {
      users: users.map((user) => this.toMember(user, codes.get(user.id) ?? [])),
    };
  }

  /** Назначить группу. Повтор — не ошибка: членство идемпотентно. */
  async assign(
    adminId: string,
    userId: string,
    code: string,
  ): Promise<CommunityMemberDto> {
    this.assertAdmin(adminId);
    await this.assertGroup(code);
    const user = await this.assertUser(userId);

    await this.membersRepository.upsert(
      { groupCode: code, userId },
      { conflictPaths: ['groupCode', 'userId'] },
    );

    return this.toMember(user, await this.codesForUser(userId));
  }

  /** Отозвать группу. Повтор — 204: «её и так нет» не ошибка. */
  async revoke(adminId: string, userId: string, code: string): Promise<void> {
    this.assertAdmin(adminId);
    await this.assertGroup(code);
    await this.assertUser(userId);

    await this.membersRepository.delete({ groupCode: code, userId });
  }

  private async codesForUser(userId: string): Promise<string[]> {
    const rows = await this.membersRepository.find({
      where: { userId },
      order: { groupCode: 'ASC' },
    });

    return rows.map((row) => row.groupCode);
  }

  private async codesForUsers(userIds: string[]): Promise<Map<string, string[]>> {
    if (userIds.length === 0) return new Map();

    const rows = await this.membersRepository.find({
      where: { userId: In(userIds) },
      order: { groupCode: 'ASC' },
    });
    const result = new Map<string, string[]>();

    for (const row of rows) {
      const codes = result.get(row.userId) ?? [];
      codes.push(row.groupCode);
      result.set(row.userId, codes);
    }

    return result;
  }

  private async assertGroup(code: string): Promise<void> {
    const group = await this.groupsRepository.findOne({ where: { code } });

    if (group === null) {
      throw new BadRequestException(`Неизвестная группа «${code}»`);
    }
  }

  private async assertUser(userId: string): Promise<User> {
    const user = await this.usersService.findById(userId);

    if (user === null || user.deletedAt !== null || user.isVirtual) {
      throw new NotFoundException('Пользователь не найден');
    }

    return user;
  }

  private toMember(user: User, groups: string[]): CommunityMemberDto {
    return {
      id: user.id,
      displayName: user.displayName,
      avatarUrl: user.avatarUrl,
      groups: [...groups],
    };
  }

  private assertAdmin(userId: string): void {
    if (!isAdminUser(userId)) {
      throw new ForbiddenException('Раздел только для администратора');
    }
  }
}

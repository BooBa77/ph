import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, In, Repository, type EntityManager } from 'typeorm';

import { isAdminUser } from '../calendar/admin';
import { User } from '../users/entities/user.entity';
import { UserGroupMember } from '../users/entities/user-group-member.entity';
import { UserGroup } from '../users/entities/user-group.entity';
import { UsersService } from '../users/users.service';
import {
  CommunityHistoryDto,
  CommunityHistoryItemDto,
  CommunityHistoryQueryDto,
  CommunityListDto,
  CommunityMemberDto,
  CommunitySearchDto,
} from './dto/object-community.dto';
import { ProjectHistoryEntry } from './entities/project-history.entity';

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
 *
 * Назначение и отзыв пишутся в `project_history` той же транзакцией, что
 * и членство (`group_assigned`/`group_revoked`). Иначе экран истории
 * показывал бы назначение, которого в составе нет, или наоборот. Событие
 * пишется только при настоящем изменении: повторный PUT — не событие
 * (тот же принцип, что у `object_updated` с пустым списком правок).
 * `targetName` и `groupTitle` — снимки: человека могут удалить, строку
 * всё равно надо прочитать.
 */
@Injectable()
export class ObjectCommunityService {
  constructor(
    private readonly usersService: UsersService,
    @InjectRepository(UserGroup)
    private readonly groupsRepository: Repository<UserGroup>,
    @InjectRepository(UserGroupMember)
    private readonly membersRepository: Repository<UserGroupMember>,
    @InjectRepository(ProjectHistoryEntry)
    private readonly historyRepository: Repository<ProjectHistoryEntry>,
    private readonly dataSource: DataSource,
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
    const group = await this.assertGroup(code);
    const user = await this.assertUser(userId);

    await this.dataSource.transaction(async (manager) => {
      const members = manager.getRepository(UserGroupMember);
      const existing = await members.findOne({
        where: { groupCode: code, userId },
      });

      await members.upsert(
        { groupCode: code, userId },
        { conflictPaths: ['groupCode', 'userId'] },
      );

      // Уже состоял — состав не изменился, и событие было бы ложью.
      if (existing === null) {
        await this.writeHistory(manager, 'group_assigned', adminId, user, group);
      }
    });

    return this.toMember(user, await this.codesForUser(userId));
  }

  /** Отозвать группу. Повтор — 204: «её и так нет» не ошибка. */
  async revoke(adminId: string, userId: string, code: string): Promise<void> {
    this.assertAdmin(adminId);
    const group = await this.assertGroup(code);
    const user = await this.assertUser(userId);

    await this.dataSource.transaction(async (manager) => {
      const result = await manager
        .getRepository(UserGroupMember)
        .delete({ groupCode: code, userId });

      // Событие — только если строка действительно была: «снял» на пустом
      // месте сделало бы историю недостоверной.
      if ((result.affected ?? 0) > 0) {
        await this.writeHistory(manager, 'group_revoked', adminId, user, group);
      }
    });
  }

  /**
   * История сообщества: объектные события и назначения, свежие сверху.
   *
   * Не фильтруется по текущему членству: после снятия группы назначение
   * должно остаться в истории. Курсор — id, а не смещение: новое событие
   * во время листания не сдвигает страницу. `limit + 1` — чтобы отличить
   * «ровно последняя страница» от «есть ещё».
   */
  async history(
    adminId: string,
    query: CommunityHistoryQueryDto,
  ): Promise<CommunityHistoryDto> {
    this.assertAdmin(adminId);

    const limit = query.limit ?? 50;
    const builder = this.historyRepository
      .createQueryBuilder('entry')
      .orderBy('entry.id', 'DESC')
      .take(limit + 1);

    if (query.before !== undefined) {
      builder.where('entry.id < :before', { before: query.before });
    }

    const rows = await builder.getMany();
    const hasMore = rows.length > limit;

    return {
      items: rows.slice(0, limit).map((row) => this.toHistoryItem(row)),
      hasMore,
    };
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

  private async assertGroup(code: string): Promise<UserGroup> {
    const group = await this.groupsRepository.findOne({ where: { code } });

    if (group === null) {
      throw new BadRequestException(`Неизвестная группа «${code}»`);
    }

    return group;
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

  /**
   * Запись события членства. Вызывается только внутри транзакции
   * назначения/отзыва: история и членство коммитятся вместе.
   */
  private async writeHistory(
    manager: EntityManager,
    event: 'group_assigned' | 'group_revoked',
    adminId: string,
    target: User,
    group: UserGroup,
  ): Promise<void> {
    await manager.getRepository(ProjectHistoryEntry).save({
      event,
      actorUserId: adminId,
      actorName: await this.actorName(manager, adminId),
      objectId: null,
      objectName: null,
      details: {
        groupCode: group.code,
        groupTitle: group.title,
        targetUserId: target.id,
        targetName: target.displayName,
      },
    });
  }

  /** Снимок имени админа: человек может исчезнуть, событие — остаться. */
  private async actorName(
    manager: EntityManager,
    userId: string,
  ): Promise<string> {
    const user = await manager.getRepository(User).findOne({
      where: { id: userId },
    });

    return user?.displayName ?? 'Неизвестный';
  }

  private toHistoryItem(entry: ProjectHistoryEntry): CommunityHistoryItemDto {
    const details = entry.details ?? {};
    const text = (value: unknown): string | null =>
      typeof value === 'string' && value !== '' ? value : null;

    return {
      id: entry.id,
      createdAt: entry.createdAt.toISOString(),
      event: entry.event,
      actorName: entry.actorName,
      targetName: text(details.targetName),
      groupTitle: text(details.groupTitle),
      objectId: entry.objectId,
      objectName: entry.objectName,
    };
  }

  private assertAdmin(userId: string): void {
    if (!isAdminUser(userId)) {
      throw new ForbiddenException('Раздел только для администратора');
    }
  }
}

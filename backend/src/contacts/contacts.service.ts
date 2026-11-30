import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, In, IsNull, Repository } from 'typeorm';

import { User } from '../users/entities/user.entity';
import { ContactGroup } from './entities/contact-group.entity';
import { ContactGroupMember } from './entities/contact-group-member.entity';
import { ContactExclusion } from './entities/contact-exclusion.entity';
import {
  ContactGroupDto,
  ContactGroupMemberDto,
  ContactPersonDto,
  TripMateDto,
  TripMateListDto,
} from './dto/contact.dto';

/**
 * «Контакты»: одногруппники и кастомные группы (30.11.2026).
 *
 * Заказчик: «Добавляем встроенную секцию „Одногруппники“… В эту группу
 * нельзя добавлять вручную, но можно исключить… Добавляем функционал
 * создания/редактирования/удаления кастомных групп — наименование группы,
 * добавление/удаление участников. Родню пропускаем».
 *
 * ## Одногруппники считаются, а не хранятся
 *
 * Список выводится из `trip_participants` + `trips`: у обоих участие
 * `going`, поход завершён (`completed_at IS NOT NULL`) и не отменён.
 * Хранить копию значило бы держать вторую правду и чинить её на каждом
 * завершении, отмене и смене состава — а правило «оба `going`» живёт
 * в одном месте, в походах.
 *
 * Виртуальные люди (`is_virtual`) в «Одногруппники» не попадают: это
 * записи под чьим-то управлением, у них нет аккаунта и профиля, с ними
 * нельзя связаться. Родные в списке **не исключаются особо** — если вы
 * вместе сходили в поход, родной тоже одногруппник; отдельной секцией
 * занимается «Родные».
 *
 * ## Исключение — отметка со временем, а не удаление человека
 *
 * `contact_exclusions` вычитает человека, пока у пары нет общего
 * завершённого похода позже `created_at`. Поэтому «исключил, а потом
 * сходил — вернулся» получается само: новая совместная походная жизнь
 * делает отметку недействительной, и удалять её не нужно. Исключённые,
 * которых ещё не вернули походы, отдаются отдельным списком — кнопка
 * «Вернуть» снимает отметку.
 *
 * ## Группы личные
 *
 * Чужая группа отвечает 404, а не 403: для этого человека её не
 * существует (тот же выбор, что у чужих шаблонов фильтра и чужого
 * снаряжения). Имя сравнивается без учёта регистра — «Группа» и «группа»
 * одно имя; в базе при этом обычный уникальный индекс, чтобы `schema:log`
 * не спорил с функциональным.
 *
 * ## Имена разделов «Контактов» группам не дают
 *
 * Заказчик: «нельзя кастомным группам забинденные названия, „Одногруппники“
 * и пр.». Причина не косметическая: с 30.11.2026 группы стали пресетами
 * в фильтре «Анонсов» («Интересные участники»), и группа «Одногруппники»
 * рядом с встроенным списком читалась бы как он же. Поэтому имена секций
 * «Контактов» и свойств фильтра — занятые (`RESERVED_GROUP_NAMES`).
 */
/**
 * Имена, которые группа взять не может.
 *
 * Это названия секций «Контактов» и свойств фильтра «Анонсов»: группа
 * с таким именем путалась бы со встроенным списком и с пресетом фильтра.
 * Сравнение — без регистра и без «ё»/«е»: «Одногруппники» и «одногруппники»
 * одно имя.
 */
export const RESERVED_GROUP_NAMES = [
  'одногруппники',
  'родные',
  'группы',
  'люди без аккаунта',
  'исключенные',
  'интересные участники',
  'игнорлист',
] as const;

@Injectable()
export class ContactsService {  constructor(
    @InjectRepository(ContactGroup)
    private readonly groups: Repository<ContactGroup>,
    @InjectRepository(ContactGroupMember)
    private readonly members: Repository<ContactGroupMember>,
    @InjectRepository(ContactExclusion)
    private readonly exclusions: Repository<ContactExclusion>,
    @InjectRepository(User)
    private readonly users: Repository<User>,
    private readonly dataSource: DataSource,
  ) {}

  // ─────────────────────────── одногруппники ───────────────────────────

  /**
   * С кем уже сходил: оба `going`, поход завершён и не отменён.
   *
   * `max(completed_at)` сравнивается с отметкой исключения: если поход
   * завершился **после** исключения, человек снова в списке. Отменённый
   * поход не считается: в него не попали, и «сходил» про него неверно.
   */
  async listTripMates(ownerUserId: string): Promise<TripMateListDto> {
    const mates = (await this.dataSource.query(
      `WITH pairs AS (
         SELECT other.user_id AS user_id,
                count(DISTINCT t.id)::int AS trips_count,
                max(t.completed_at) AS last_trip_at
           FROM trip_participants me
           JOIN trips t ON t.id = me.trip_id
           JOIN trip_participants other
             ON other.trip_id = t.id
            AND other.user_id <> me.user_id
            AND other.status = 'going'
          WHERE me.user_id = $1
            AND me.status = 'going'
            AND t.completed_at IS NOT NULL
            AND t.cancelled_at IS NULL
          GROUP BY other.user_id
       )
       SELECT p.user_id AS "userId",
              u.display_name AS "displayName",
              u.avatar_url AS "avatarUrl",
              p.trips_count AS "tripsCount",
              p.last_trip_at AS "lastTripAt"
         FROM pairs p
         JOIN users u ON u.id = p.user_id
         LEFT JOIN contact_exclusions e
           ON e.owner_user_id = $1 AND e.user_id = p.user_id
        WHERE u.deleted_at IS NULL
          AND u.is_virtual = false
          AND (e.created_at IS NULL OR p.last_trip_at > e.created_at)
        ORDER BY p.last_trip_at DESC, u.display_name ASC`,
      [ownerUserId],
    )) as Array<{
      userId: string;
      displayName: string;
      avatarUrl: string | null;
      tripsCount: number;
      lastTripAt: Date;
    }>;

    const excluded = (await this.dataSource.query(
      `SELECT u.id AS "userId",
              u.display_name AS "displayName",
              u.avatar_url AS "avatarUrl"
         FROM contact_exclusions e
         JOIN users u ON u.id = e.user_id
        WHERE e.owner_user_id = $1
          AND u.deleted_at IS NULL
          AND NOT EXISTS (
            SELECT 1
              FROM trip_participants me
              JOIN trips t ON t.id = me.trip_id
              JOIN trip_participants other
                ON other.trip_id = t.id
               AND other.user_id = e.user_id
               AND other.status = 'going'
             WHERE me.user_id = $1
               AND me.status = 'going'
               AND t.completed_at IS NOT NULL
               AND t.cancelled_at IS NULL
               AND t.completed_at > e.created_at
          )
        ORDER BY e.created_at DESC`,
      [ownerUserId],
    )) as Array<{ userId: string; displayName: string; avatarUrl: string | null }>;

    return {
      mates: mates.map(
        (row): TripMateDto => ({
          userId: row.userId,
          displayName: row.displayName,
          avatarUrl: row.avatarUrl,
          tripsCount: row.tripsCount,
          lastTripAt: new Date(row.lastTripAt).toISOString(),
        }),
      ),
      excluded: excluded.map(
        (row): ContactPersonDto => ({
          userId: row.userId,
          displayName: row.displayName,
          avatarUrl: row.avatarUrl,
        }),
      ),
    };
  }

  /** Исключить из «Одногруппников»: повторное исключение — не ошибка. */
  async excludeTripMate(ownerUserId: string, userId: string): Promise<void> {
    if (ownerUserId === userId) {
      throw new BadRequestException('Себя из одногруппников не исключают');
    }

    await this.requirePerson(userId);

    /**
     * Повторное исключение **обновляет отметку**, а не игнорируется.
     *
     * Человек мог вернуться сам: после совместного похода старая отметка
     * перестала действовать, но строка осталась. Если теперь исключить
     * его снова, а время не обновить, отметка останется в прошлом — и он
     * снова окажется в списке. Поэтому `ON CONFLICT DO UPDATE SET
     * created_at = now()`.
     */
    await this.dataSource.query(
      `INSERT INTO contact_exclusions (owner_user_id, user_id, created_at)
       VALUES ($1, $2, now())
       ON CONFLICT (owner_user_id, user_id)
       DO UPDATE SET created_at = now()`,
      [ownerUserId, userId],
    );
  }

  /** Вернуть исключённого: снять отметку. Возврат несуществующей — 204. */
  async restoreTripMate(ownerUserId: string, userId: string): Promise<void> {
    await this.exclusions.delete({ ownerUserId, userId });
  }

  // ─────────────────────────── кастомные группы ───────────────────────────

  /** Группы человека с составом. Порядок — «заведённые раньше выше». */
  async listGroups(ownerUserId: string): Promise<ContactGroupDto[]> {
    const groups = await this.groups.find({
      where: { ownerUserId },
      order: { createdAt: 'ASC' },
    });

    if (groups.length === 0) return [];

    const members = await this.members.find({
      where: { groupId: In(groups.map((group) => group.id)) },
      relations: { user: true },
      order: { addedAt: 'ASC' },
    });

    const byGroup = new Map<string, ContactGroupMemberDto[]>();

    for (const member of members) {
      // Мягко удалённый человек остаётся строкой состава, но в списке его
      // нет: рассказывать про него нечего. Вернётся — вернётся и строка.
      if (!member.user || member.user.deletedAt !== null) continue;

      const list = byGroup.get(member.groupId) ?? [];
      list.push({
        userId: member.user.id,
        displayName: member.user.displayName,
        avatarUrl: member.user.avatarUrl,
        addedAt: member.addedAt.toISOString(),
      });
      byGroup.set(member.groupId, list);
    }

    return groups.map((group) => this.toDto(group, byGroup.get(group.id) ?? []));
  }

  /** Завести группу: имя проверяется на уникальность у владельца. */
  async createGroup(ownerUserId: string, name: string): Promise<ContactGroupDto> {
    const clean = this.cleanName(name);
    await this.assertNameFree(ownerUserId, clean);

    const group = await this.groups.save(
      this.groups.create({ ownerUserId, name: clean }),
    );

    return this.toDto(group, []);
  }

  /** Переименовать свою группу; чужая — 404. */
  async renameGroup(
    ownerUserId: string,
    groupId: string,
    name: string,
  ): Promise<ContactGroupDto> {
    const group = await this.requireGroup(ownerUserId, groupId);
    const clean = this.cleanName(name);

    if (clean !== group.name) {
      await this.assertNameFree(ownerUserId, clean, group.id);
      group.name = clean;
      await this.groups.save(group);
    }

    return this.toDto(group, await this.membersOf(group.id));
  }

  /** Удалить свою группу вместе с составом (`CASCADE` в базе). */
  async deleteGroup(ownerUserId: string, groupId: string): Promise<void> {
    const group = await this.requireGroup(ownerUserId, groupId);
    await this.groups.delete({ id: group.id, ownerUserId });
  }

  /**
   * Добавить человека в свою группу.
   *
   * Повторное добавление — не ошибка: человек уже в группе, и ответ
   * прежний. Так двойной клик не показывает красную плашку.
   */
  async addMember(
    ownerUserId: string,
    groupId: string,
    userId: string,
  ): Promise<ContactGroupMemberDto> {
    const group = await this.requireGroup(ownerUserId, groupId);

    if (userId === ownerUserId) {
      throw new BadRequestException('Себя в группу добавлять не нужно');
    }

    await this.requirePerson(userId);

    await this.members
      .createQueryBuilder()
      .insert()
      .values({ groupId: group.id, userId })
      .orIgnore()
      .execute();

    const row = await this.members.findOne({
      where: { groupId: group.id, userId },
      relations: { user: true },
    });

    if (!row) throw new NotFoundException('Человек не добавлен в группу');

    return {
      userId: row.user.id,
      displayName: row.user.displayName,
      avatarUrl: row.user.avatarUrl,
      addedAt: row.addedAt.toISOString(),
    };
  }

  /** Убрать человека из своей группы; отсутствие строки — не ошибка. */
  async removeMember(
    ownerUserId: string,
    groupId: string,
    userId: string,
  ): Promise<void> {
    const group = await this.requireGroup(ownerUserId, groupId);
    await this.members.delete({ groupId: group.id, userId });
  }

  // ─────────────────────────── внутреннее ───────────────────────────

  /** Имя без пробелов по краям; пустое и длинное ловит DTO, но и здесь не лишне. */
  private cleanName(name: string): string {
    const clean = name.trim();

    if (clean.length < 2) {
      throw new BadRequestException('Название группы — от 2 символов');
    }

    if (clean.length > 60) {
      throw new BadRequestException('Название группы — не длиннее 60 символов');
    }

    /**
     * Имя раздела занято (30.11.2026). Проверяем и при создании, и при
     * переименовании — иначе запрет обходился бы вторым шагом.
     */
    const normalized = clean.toLowerCase().replace(/ё/g, 'е');

    if ((RESERVED_GROUP_NAMES as readonly string[]).includes(normalized)) {
      throw new BadRequestException(
        `«${clean}» — название раздела «Контактов», придумай своё`,
      );
    }

    return clean;
  }

  /** Своя группа или 404: чужая для этого человека не существует. */
  private async requireGroup(
    ownerUserId: string,
    groupId: string,
  ): Promise<ContactGroup> {
    const group = await this.groups.findOne({ where: { id: groupId, ownerUserId } });

    if (!group) throw new NotFoundException('Группа не найдена');

    return group;
  }

  /**
   * Человек, которого можно показывать и добавлять: живой и с аккаунтом.
   *
   * Виртуальный — 400, а не 404: он существует, но в группу контактов
   * не годится (с ним нельзя связаться, им управляет владелец).
   */
  private async requirePerson(userId: string): Promise<User> {
    const user = await this.users.findOne({
      where: { id: userId, deletedAt: IsNull() },
    });

    if (!user) throw new NotFoundException('Человек не найден');

    if (user.isVirtual) {
      throw new BadRequestException(
        'Человек без аккаунта не может быть в группе контактов',
      );
    }

    return user;
  }

  /** Имя занято у этого владельца? Сравнение — без учёта регистра. */
  private async assertNameFree(
    ownerUserId: string,
    name: string,
    exceptId?: string,
  ): Promise<void> {
    const query = this.groups
      .createQueryBuilder('group')
      .where('group.ownerUserId = :ownerUserId', { ownerUserId })
      .andWhere('lower(group.name) = lower(:name)', { name });

    if (exceptId !== undefined) {
      query.andWhere('group.id <> :exceptId', { exceptId });
    }

    if ((await query.getCount()) > 0) {
      throw new ConflictException('Группа с таким именем уже есть');
    }
  }

  private async membersOf(groupId: string): Promise<ContactGroupMemberDto[]> {
    const rows = await this.members.find({
      where: { groupId },
      relations: { user: true },
      order: { addedAt: 'ASC' },
    });

    return rows
      .filter((row) => row.user && row.user.deletedAt === null)
      .map((row) => ({
        userId: row.user.id,
        displayName: row.user.displayName,
        avatarUrl: row.user.avatarUrl,
        addedAt: row.addedAt.toISOString(),
      }));
  }

  private toDto(
    group: ContactGroup,
    members: ContactGroupMemberDto[],
  ): ContactGroupDto {
    return {
      id: group.id,
      name: group.name,
      createdAt: group.createdAt.toISOString(),
      members,
    };
  }
}

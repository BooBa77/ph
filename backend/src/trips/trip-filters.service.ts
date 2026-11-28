import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { EntityManager } from 'typeorm';
import { In, QueryFailedError, Repository } from 'typeorm';

import { User } from '../users/entities/user.entity';
import {
  CreateTripFilterDto,
  UpdateTripFilterDto,
  type TripFilterDto,
  type TripFilterPersonDto,
} from './dto/trip-filter.dto';
import { TripFilter } from './entities/trip-filter.entity';
import {
  DEFAULT_FILTER_NAME,
  defaultFilterValues,
  normalizeFilterValues,
} from './trip-filter.types';

/**
 * Шаблоны фильтра ленты походов (28.11.2026).
 *
 * Шаблон принадлежит человеку: чужая строка не видна и не правится — она
 * просто не находится (`404`, а не `403`: существование чужого шаблона
 * никого не касается).
 *
 * Значения нормализуются **при записи и при чтении**. При записи — чтобы
 * в `jsonb` не попало неизвестное значение; при чтении — чтобы старые
 * строки без новых полей одинаково понимались всеми, кто их читает.
 *
 * Имя шаблона уникально у человека без учёта регистра. Индекс базы
 * проверяет точное совпадение (выражение `lower(name)` разошлось бы
 * со схемой entity), а `lower()` в проверке сервиса ловит «Выходные»
 * и «выходные» и отвечает внятной 400. Гонку двух одновременных
 * сохранений закрывает перехват `23505`.
 */
@Injectable()
export class TripFiltersService {
  constructor(
    @InjectRepository(TripFilter)
    private readonly filtersRepository: Repository<TripFilter>,
    @InjectRepository(User)
    private readonly usersRepository: Repository<User>,
  ) {}

  /** Шаблоны человека. Порядок — «сначала заведённые раньше». */
  async list(userId: string): Promise<TripFilterDto[]> {
    const rows = await this.filtersRepository.find({
      where: { userId },
      order: { createdAt: 'ASC' },
    });

    return this.decorate(rows);
  }

  async create(
    userId: string,
    dto: CreateTripFilterDto,
  ): Promise<TripFilterDto> {
    const name = this.normalizeName(dto.name);
    await this.assertNameFree(userId, name);

    const row = this.filtersRepository.create({
      userId,
      name,
      values: this.normalizeValues(dto.values),
      notify: dto.notify ?? false,
    });

    return this.save(row);
  }

  async update(
    userId: string,
    id: string,
    dto: UpdateTripFilterDto,
  ): Promise<TripFilterDto> {
    const row = await this.filtersRepository.findOne({ where: { id, userId } });

    if (!row) {
      throw new NotFoundException('Шаблон фильтра не найден');
    }

    if (dto.name !== undefined) {
      const name = this.normalizeName(dto.name);
      await this.assertNameFree(userId, name, id);
      row.name = name;
    }

    if (dto.values !== undefined) {
      row.values = this.normalizeValues(dto.values);
    }

    if (dto.notify !== undefined) {
      row.notify = dto.notify;
    }

    return this.save(row);
  }

  async remove(userId: string, id: string): Promise<void> {
    const result = await this.filtersRepository.delete({ id, userId });

    if (!result.affected) {
      throw new NotFoundException('Шаблон фильтра не найден');
    }
  }

  /**
   * Шаблон по умолчанию для нового человека.
   *
   * Зовётся регистрацией **в её транзакции**: человек не должен появиться
   * без шаблона, а шаблон — без человека. Существующим людям строку завела
   * миграция 107.
   */
  async createDefault(
    manager: EntityManager,
    userId: string,
  ): Promise<void> {
    const repository = manager.getRepository(TripFilter);

    await repository.save(
      repository.create({
        userId,
        name: DEFAULT_FILTER_NAME,
        values: defaultFilterValues(),
        notify: false,
      }),
    );
  }

  /** Сохранить и вернуть шаблон вместе с именами людей. */
  private async save(row: TripFilter): Promise<TripFilterDto> {
    let saved: TripFilter;

    try {
      saved = await this.filtersRepository.save(row);
    } catch (error) {
      if (
        error instanceof QueryFailedError &&
        (error.driverError as { code?: string } | undefined)?.code === '23505'
      ) {
        throw new BadRequestException('Шаблон с таким именем уже есть');
      }
      throw error;
    }

    return (await this.decorate([saved]))[0];
  }

  /** Дополнить строки именами людей из их id. */
  private async decorate(rows: TripFilter[]): Promise<TripFilterDto[]> {
    const valuesById = new Map(
      rows.map((row) => [row.id, normalizeFilterValues(row.values)]),
    );

    const userIds = [
      ...new Set(
        rows.flatMap((row) => {
          const values = valuesById.get(row.id)!;
          return [...values.interestingUserIds, ...values.excludedUserIds];
        }),
      ),
    ];

    const people = userIds.length
      ? await this.usersRepository.find({ where: { id: In(userIds) } })
      : [];

    const peopleById = new Map(people.map((person) => [person.id, person]));

    const personDtos = (ids: string[]): TripFilterPersonDto[] =>
      ids.flatMap((id) => {
        const person = peopleById.get(id);
        // Удалённый человек остаётся в `jsonb`: чистить массив у всех
        // шаблонов при удалении пользователя — отдельная забота, а на
        // показ он просто не попадает. Фильтр по нему не сработает,
        // и это честно: человека больше нет.
        if (!person) return [];

        return [
          {
            id: person.id,
            displayName: person.displayName,
            avatarUrl: person.avatarUrl,
          },
        ];
      });

    return rows.map((row) => {
      const values = valuesById.get(row.id)!;

      return {
        id: row.id,
        name: row.name,
        values,
        notify: row.notify,
        interestingUsers: personDtos(values.interestingUserIds),
        excludedUsers: personDtos(values.excludedUserIds),
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
      };
    });
  }

  private normalizeValues(raw: unknown) {
    try {
      return normalizeFilterValues(raw);
    } catch (error) {
      throw new BadRequestException((error as Error).message);
    }
  }

  private normalizeName(raw: string): string {
    const name = raw.trim();

    if (name.length === 0 || name.length > 60) {
      throw new BadRequestException('Имя шаблона — от 1 до 60 символов');
    }

    return name;
  }

  /** Свободно ли имя у этого человека (регистр не важен). */
  private async assertNameFree(
    userId: string,
    name: string,
    exceptId?: string,
  ): Promise<void> {
    const query = this.filtersRepository
      .createQueryBuilder('filter')
      .where('filter.user_id = :userId', { userId })
      .andWhere('lower(filter.name) = lower(:name)', { name });

    if (exceptId) {
      query.andWhere('filter.id <> :exceptId', { exceptId });
    }

    if ((await query.getCount()) > 0) {
      throw new BadRequestException('Шаблон с таким именем уже есть');
    }
  }
}

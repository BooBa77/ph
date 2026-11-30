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
  UpdateTripFilterStateDto,
  type TripFilterDto,
  type TripFilterPersonDto,
  type TripFilterStateDto,
} from './dto/trip-filter.dto';
import { TripFilter } from './entities/trip-filter.entity';
import { TripFilterState } from './entities/trip-filter-state.entity';
import {
  DEFAULT_FILTER_NAME,
  defaultFilterValues,
  emptyFilterValues,
  normalizeFilterValues,
} from './trip-filter.types';

/** Нарушение уникальности в Postgres: гонку двух сохранений ловим здесь. */
function isUniqueViolation(error: unknown): boolean {
  return (
    error instanceof QueryFailedError &&
    (error.driverError as { code?: string } | undefined)?.code === '23505'
  );
}

/**
 * Шаблоны фильтра ленты походов и текущий фильтр человека.
 *
 * Шаблон принадлежит человеку: чужая строка не видна и не правится — она
 * просто не находится (`404`, а не `403`: существование чужого шаблона
 * никого не касается).
 *
 * **Текущий фильтр — одна строка на человека** (30.11.2026). В ней лежит
 * то, что сейчас применено к ленте, и ссылка на шаблон-исходник. Это
 * заменяет память устройства: правка, не сохранённая в шаблон, видна
 * с другого устройства, а «Сбросить к шаблону» знает, куда возвращать.
 * Если строки нет (так быть не должно после миграции 108, но человек
 * мог появиться иначе), она создаётся из первого шаблона — лениво.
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
    @InjectRepository(TripFilterState)
    private readonly statesRepository: Repository<TripFilterState>,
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

    /**
     * Текущий фильтр при удалении шаблона не трогаем: `ON DELETE SET NULL`
     * снимет ссылку, а значения останутся — заказчик просил не терять
     * подобранное (29.11.2026).
     */
  }

  // ── текущий фильтр ─────────────────────────────────────────────────────

  /** Текущий фильтр человека; строки нет — создаём из первого шаблона. */
  async current(userId: string): Promise<TripFilterStateDto> {
    const row = await this.findOrCreateState(userId);

    return this.decorateState(row);
  }

  /** Сохранить текущий фильтр. Это делает каждое «Применить». */
  async updateCurrent(
    userId: string,
    dto: UpdateTripFilterStateDto,
  ): Promise<TripFilterStateDto> {
    const values = this.normalizeValues(dto.values);
    const baseFilterId = dto.baseFilterId ?? null;

    if (baseFilterId) {
      const base = await this.filtersRepository.findOne({
        where: { id: baseFilterId, userId },
      });

      if (!base) {
        throw new BadRequestException('Исходный шаблон не найден');
      }
    }

    let row = await this.statesRepository.findOne({ where: { userId } });

    if (!row) {
      row = this.statesRepository.create({
        userId,
        values,
        baseFilterId,
        notify: dto.notify ?? false,
      });
    } else {
      row.values = values;
      row.baseFilterId = baseFilterId;
      if (dto.notify !== undefined) row.notify = dto.notify;
    }

    try {
      row = await this.statesRepository.save(row);
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;

      // Два первых «Применить» одновременно: строку создал второй запрос.
      row = await this.statesRepository.findOneOrFail({ where: { userId } });
      row.values = values;
      row.baseFilterId = baseFilterId;
      if (dto.notify !== undefined) row.notify = dto.notify;
      row = await this.statesRepository.save(row);
    }

    return this.decorateState(row);
  }

  /**
   * Найти строку текущего фильтра или завести её из первого шаблона.
   *
   * Зовётся `GET /trip-filters/current`: ленивое создание проще, чем
   * верить, что миграция 108 и регистрация покрыли всех.
   */
  private async findOrCreateState(userId: string): Promise<TripFilterState> {
    const existing = await this.statesRepository.findOne({ where: { userId } });
    if (existing) return existing;

    const first = await this.filtersRepository.findOne({
      where: { userId },
      order: { createdAt: 'ASC' },
    });

    const row = this.statesRepository.create({
      userId,
      baseFilterId: first?.id ?? null,
      values: first ? normalizeFilterValues(first.values) : emptyFilterValues(),
      notify: first?.notify ?? false,
    });

    try {
      return await this.statesRepository.save(row);
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;

      return this.statesRepository.findOneOrFail({ where: { userId } });
    }
  }

  /**
   * Шаблон по умолчанию для нового человека.
   *
   * Зовётся регистрацией **в её транзакции**: человек не должен появиться
   * без шаблона и без текущего фильтра, а шаблон — без человека.
   * Существующим людям строки завели миграции 107 и 108.
   */
  async createDefault(
    manager: EntityManager,
    userId: string,
  ): Promise<void> {
    const templates = manager.getRepository(TripFilter);

    const template = await templates.save(
      templates.create({
        userId,
        name: DEFAULT_FILTER_NAME,
        values: defaultFilterValues(),
        notify: false,
      }),
    );

    const states = manager.getRepository(TripFilterState);

    await states.save(
      states.create({
        userId,
        baseFilterId: template.id,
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
      if (isUniqueViolation(error)) {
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

    const peopleById = await this.loadPeople(
      rows.flatMap((row) => {
        const values = valuesById.get(row.id)!;
        return [...values.interestingUserIds, ...values.excludedUserIds];
      }),
    );

    return rows.map((row) => {
      const values = valuesById.get(row.id)!;

      return {
        id: row.id,
        name: row.name,
        values,
        notify: row.notify,
        interestingUsers: this.personDtos(values.interestingUserIds, peopleById),
        excludedUsers: this.personDtos(values.excludedUserIds, peopleById),
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
      };
    });
  }

  /** Текущий фильтр вместе с именами людей — как шаблон в ответе. */
  private async decorateState(row: TripFilterState): Promise<TripFilterStateDto> {
    const values = normalizeFilterValues(row.values);
    const peopleById = await this.loadPeople([
      ...values.interestingUserIds,
      ...values.excludedUserIds,
    ]);

    return {
      values,
      baseFilterId: row.baseFilterId,
      notify: row.notify,
      interestingUsers: this.personDtos(values.interestingUserIds, peopleById),
      excludedUsers: this.personDtos(values.excludedUserIds, peopleById),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  /** Люди, встречающиеся в значениях, одним запросом. */
  private async loadPeople(ids: string[]): Promise<Map<string, User>> {
    const unique = [...new Set(ids)];
    const people = unique.length
      ? await this.usersRepository.find({ where: { id: In(unique) } })
      : [];

    return new Map(people.map((person) => [person.id, person]));
  }

  private personDtos(
    ids: string[],
    peopleById: Map<string, User>,
  ): TripFilterPersonDto[] {
    return ids.flatMap((id) => {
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

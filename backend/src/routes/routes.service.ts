import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DataSource, type EntityManager } from 'typeorm';

import { StorageService } from '../storage/storage.service';
import { returningRows } from '../trips/query-rows';
import { tripVisibleToViewerSql } from '../trips/trip-visibility';
import {
  TRACK_MOVEMENT_TYPES,
  type TrackMovementType,
} from '../trips/trip-tracks.types';
import {
  CreateRouteDto,
  RouteDto,
  RouteListDto,
  RouteListQueryDto,
  RouteRatingDto,
  RouteVisitsDto,
  SetRouteVoteDto,
  UpdateRouteDto,
} from './dto/route.dto';
import { RouteEventsService } from './route-events.service';
import {
  ROUTE_DAYS_MAX,
  ROUTE_DESCRIPTION_MAX,
  ROUTE_NAME_MAX,
  ROUTE_PACES,
  ROUTE_SEASONS,
  type RoutePace,
  type RouteSeason,
} from './route.types';

/** Сколько маршрутов отдавать, если клиент не попросил иначе. */
const DEFAULT_LIMIT = 20;

/** Потолок списка прошедших маршрут — как у «Бывалых туристов» объектов. */
const VISITORS_LIMIT = 200;

/**
 * «Маршруты» — чтение, правка, рейтинг и прохождения (21.12.2026).
 *
 * Схема — миграция 149: `routes`, `route_movement_types`, `route_tracks`,
 * `route_votes`, `route_visits`, `trips.route_id`. Здесь — всё, кроме
 * GPS-треков: они живут в `RouteTracksService` и читаются/пишутся
 * отдельно, как секция «Треки» у похода.
 *
 * **Права.** Создать маршрут может любой авторизованный человек; правит и
 * удаляет только автор (`routes.author_user_id`) — та же модель, что у
 * объектов справочника. Роуты закрыты глобальным JWT-guard: «публичен для
 * всех» здесь значит «виден всем зарегистрированным», черновиков и
 * админской проверки нет.
 *
 * **Рейтинг** не хранится колонкой: сумма голосов считается запросом по
 * `route_votes`, чтобы два места не разошлись. Голос один на пару
 * «маршрут + пользователь», его меняют и снимают.
 *
 * **Прохождения.** Проектное — участники `going` завершённых
 * неотменённых походов с `trips.route_id`: каждый поход считается
 * отдельно, отдельной таблицы нет. Ручное прошлое — строка `route_visits`,
 * одна на пару. Проект главнее ручной отметки: если человек уже прошёл
 * маршрут походом, ручная строка не считается и при попытке отметиться
 * снимается. При завершении похода ручные отметки его идущих снимает
 * `TripsService.complete` (как у «я здесь был» объектов).
 *
 * **Видимость.** Все маршруты видны всем зарегистрированным. Люди в
 * списке прошедших подчиняются правилу видимости похода (как «Бывалые
 * туристы»): участник приватного похода не раскрывается постороннему.
 * Счётчики прохождений — агрегаты, их приватность похода не меняет.
 */
@Injectable()
export class RoutesService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly storage: StorageService,
    private readonly events: RouteEventsService,
  ) {}

  /**
   * Создать маршрут: сам маршрут и его типы движения одной транзакцией.
   *
   * Без транзакции маршрут мог бы остаться без типов — а фильтр по типу
   * движения тогда не нашёл бы его ни при каком запросе. Дубликаты типов
   * схлопываются: составной ключ `(route_id, movement_type)` иначе упал бы
   * на второй вставке.
   */
  async create(userId: string, dto: CreateRouteDto): Promise<RouteDto> {
    const name = normalizeRouteName(dto.name);
    const movementTypes = normalizeMovementTypes(dto.movementTypes);
    const description =
      dto.description === undefined ? '' : normalizeDescription(dto.description);
    const daysCount = normalizeDaysCount(dto.daysCount);
    const pace = normalizePace(dto.pace);
    const season = normalizeSeason(dto.season);
    const hasTents = dto.hasTents === true;

    const routeId = await this.dataSource.transaction(async (manager) => {
      const inserted = returningRows<{ id: string }>(
        await manager.query(
          `INSERT INTO routes
             (author_user_id, name, description, days_count, pace, season,
              has_tents)
           VALUES ($1, $2, $3, $4, $5, $6, $7)
           RETURNING id`,
          [userId, name, description, daysCount, pace, season, hasTents],
        ),
      );

      if (!inserted[0]) {
        throw new Error('Маршрут не создался');
      }
      const id = String(inserted[0].id);

      await manager.query(
        `INSERT INTO route_movement_types (route_id, movement_type)
         SELECT $1, unnest($2::varchar[])`,
        [id, movementTypes],
      );

      return id;
    });

    this.events.emit(routeId, 'route', userId);

    return this.getRoute(userId, routeId);
  }

  /**
   * Список маршрутов с фильтрами и сортировкой.
   *
   * Два запроса: страница и общее число. `total` считается отдельно, а не
   * `count(*) OVER()`: при `offset` за концом списка строк нет, и окно
   * отдало бы ноль вместо настоящего числа. Оба запроса идут с одной
   * строкой условий, поэтому не разойдутся.
   */
  async list(viewerId: string, query: RouteListQueryDto): Promise<RouteListDto> {
    const limit = query.limit ?? DEFAULT_LIMIT;
    const offset = query.offset ?? 0;
    const { conditions, params } = this.buildListFilter(viewerId, query);
    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    // Счётный запрос не содержит `ROUTE_SELECT_SQL`, но получает те же
    // параметры: `$1` — смотрящий. Ссылка на него в условии нужна, чтобы
    // PostgreSQL не отверг лишний параметр, когда фильтров нет.
    const countWhere =
      conditions.length > 0
        ? `WHERE $1::uuid IS NOT NULL AND ${conditions.join(' AND ')}`
        : 'WHERE $1::uuid IS NOT NULL';

    const sortSql =
      query.sort === 'visits'
        ? 'ORDER BY stats."visitsCount" DESC, rating DESC, r.id DESC'
        : 'ORDER BY rating DESC, stats."visitsCount" DESC, r.id DESC';

    const pageParams = [...params, limit, offset];
    const [rows, countRows] = await Promise.all([
      this.dataSource.query(
        `${ROUTE_SELECT_SQL}
          ${where}
         ${sortSql}
         LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
        pageParams,
      ) as Promise<RouteRow[]>,
      this.dataSource.query(
        `SELECT count(*)::int AS total
           FROM routes r
          ${countWhere}`,
        params,
      ) as Promise<{ total: number }[]>,
    ]);

    return {
      routes: rows.map((row) => this.toDto(row, viewerId)),
      total: Number(countRows[0]?.total ?? 0),
    };
  }

  /** Один маршрут с правами и счётчиками смотрящего. */
  async getRoute(viewerId: string, routeId: string | number): Promise<RouteDto> {
    const rows = (await this.dataSource.query(
      `${ROUTE_SELECT_SQL}
        WHERE r.id = $2`,
      [viewerId, String(routeId)],
    )) as RouteRow[];

    if (rows.length === 0) {
      throw new NotFoundException('Маршрут не найден');
    }

    return this.toDto(rows[0]!, viewerId);
  }

  /**
   * Изменить маршрут — только автор.
   *
   * Присланные поля перезаписываются, отсутствующие не трогаются.
   * `movementTypes` — замена целиком: типы не имеют своего id, и
   * «третий тип» после правки списка означал бы уже другой. `PATCH {}`
   * ничего не меняет и `updated_at` не двигает.
   */
  async update(
    userId: string,
    routeId: string | number,
    dto: UpdateRouteDto,
  ): Promise<RouteDto> {
    const id = String(routeId);

    await this.dataSource.transaction(async (manager) => {
      await this.assertAuthor(manager, id, userId);

      const sets: string[] = [];
      const values: unknown[] = [];
      const add = (column: string, value: unknown) => {
        values.push(value);
        sets.push(`${column} = $${values.length}`);
      };

      if (dto.name !== undefined) add('name', normalizeRouteName(dto.name));
      if (dto.description !== undefined) {
        add('description', normalizeDescription(dto.description));
      }
      if (dto.daysCount !== undefined) {
        add('days_count', normalizeDaysCount(dto.daysCount));
      }
      if (dto.pace !== undefined) add('pace', normalizePace(dto.pace));
      if (dto.season !== undefined) add('season', normalizeSeason(dto.season));
      if (dto.hasTents !== undefined) add('has_tents', dto.hasTents === true);

      if (dto.movementTypes !== undefined) {
        const movementTypes = normalizeMovementTypes(dto.movementTypes);
        await manager.query(
          'DELETE FROM route_movement_types WHERE route_id = $1',
          [id],
        );
        await manager.query(
          `INSERT INTO route_movement_types (route_id, movement_type)
           SELECT $1, unnest($2::varchar[])`,
          [id, movementTypes],
        );
      }

      if (sets.length > 0) {
        values.push(id);
        sets.push('updated_at = now()');
        await manager.query(
          `UPDATE routes SET ${sets.join(', ')} WHERE id = $${values.length}`,
          values,
        );
      } else if (dto.movementTypes !== undefined) {
        await manager.query(
          'UPDATE routes SET updated_at = now() WHERE id = $1',
          [id],
        );
      }
    });

    this.events.emit(id, 'route', userId);

    return this.getRoute(userId, id);
  }

  /**
   * Удалить маршрут — только автор.
   *
   * Строки треков уходят каскадом, но файлы GPX лежат на диске — их
   * собираем до удаления и убираем после коммита. Ошибка уборки не
   * отменяет удаление: маршрута уже нет, а мусорный файл доберёт уборка.
   * Походы с `trips.route_id` остаются: внешний ключ обнуляет ссылку.
   */
  async remove(userId: string, routeId: string | number): Promise<void> {
    const id = String(routeId);

    const trackIds = await this.dataSource.transaction(async (manager) => {
      await this.assertAuthor(manager, id, userId);

      const deleted = returningRows<{ id: string }>(
        await manager.query(
          'DELETE FROM route_tracks WHERE route_id = $1 RETURNING id',
          [id],
        ),
      );
      await manager.query('DELETE FROM routes WHERE id = $1', [id]);

      return deleted.map((row) => String(row.id));
    });

    await Promise.all(
      trackIds.map((trackId) =>
        this.storage.deleteRouteTrackGpx(id, trackId).catch(() => undefined),
      ),
    );

    this.events.emit(id, 'route', userId);
  }

  // ─── рейтинг ───

  /** Поставить или сменить голос. Повтор с тем же голосом идемпотентен. */
  async setVote(
    userId: string,
    routeId: string | number,
    dto: SetRouteVoteDto,
  ): Promise<RouteRatingDto> {
    const id = String(routeId);
    const authorId = await this.assertRouteExists(id);

    if (![1, -1].includes(dto.vote)) {
      throw new BadRequestException('Голос — 1 (лайк) или -1 (дизлайк)');
    }

    // Автор не оценивает собственное описание (21.12.2026): «Автор не может
    // выставлять себе рейтинг». Проверка на сервере, а не только скрытием
    // кнопок: прямой запрос не должен накручивать рейтинг.
    if (authorId === userId) {
      throw new ForbiddenException('Автор не может оценивать свой маршрут');
    }

    await this.dataSource.query(
      `INSERT INTO route_votes (route_id, user_id, vote, updated_at)
       VALUES ($1, $2, $3, now())
       ON CONFLICT (route_id, user_id) DO UPDATE
         SET vote = EXCLUDED.vote,
             updated_at = now()`,
      [id, userId, dto.vote],
    );

    this.events.emit(id, 'rating', userId);

    return this.ratingFor(id, userId);
  }

  /** Снять свой голос. Повтор — не ошибка, рейтинг не меняется. */
  async clearVote(
    userId: string,
    routeId: string | number,
  ): Promise<RouteRatingDto> {
    const id = String(routeId);
    await this.assertRouteExists(id);

    await this.dataSource.query(
      'DELETE FROM route_votes WHERE route_id = $1 AND user_id = $2',
      [id, userId],
    );

    this.events.emit(id, 'rating', userId);

    return this.ratingFor(id, userId);
  }

  private async ratingFor(
    routeId: string,
    userId: string,
  ): Promise<RouteRatingDto> {
    const rows = (await this.dataSource.query(
      `SELECT (SELECT COALESCE(sum(vote), 0)::int
                 FROM route_votes
                WHERE route_id = $1) AS rating,
              (SELECT count(*)::int
                 FROM route_votes
                WHERE route_id = $1 AND vote = 1) AS likes,
              (SELECT count(*)::int
                 FROM route_votes
                WHERE route_id = $1 AND vote = -1) AS dislikes,
              (SELECT vote
                 FROM route_votes
                WHERE route_id = $1 AND user_id = $2) AS "myVote",
              r.author_user_id AS "authorUserId"
         FROM routes r
        WHERE r.id = $1`,
      [routeId, userId],
    )) as {
      rating: number;
      likes: number;
      dislikes: number;
      myVote: number | null;
      authorUserId: string;
    }[];

    const row = rows[0];

    return {
      rating: Number(row?.rating ?? 0),
      likes: Number(row?.likes ?? 0),
      dislikes: Number(row?.dislikes ?? 0),
      myVote:
        row?.myVote === null || row?.myVote === undefined
          ? null
          : (Number(row.myVote) as 1 | -1),
      canVote: row !== undefined && row.authorUserId !== userId,
    };
  }

  // ─── прохождения ───

  /**
   * Отметить «Я ходил этот маршрут» (ручное прошлое).
   *
   * Отметка одна на пару «маршрут + человек», дат нет, повтор
   * идемпотентен. Если человек уже прошёл маршрут походом, отметка не
   * нужна: ручную строку снимаем и отвечаем 409 — кнопки нет уже на
   * экране, но прямой запрос должен вести себя так же (как у объектов).
   */
  async markVisit(
    userId: string,
    routeId: string | number,
  ): Promise<void> {
    const id = String(routeId);
    await this.assertRouteExists(id);

    if (await this.hasProjectVisit(id, userId)) {
      await this.dataSource.query(
        'DELETE FROM route_visits WHERE route_id = $1 AND user_id = $2',
        [id, userId],
      );
      this.events.emit(id, 'visits', userId);
      throw new ConflictException(
        'Вы уже прошли этот маршрут в походе — отметка не нужна',
      );
    }

    await this.dataSource.query(
      `INSERT INTO route_visits (route_id, user_id)
       VALUES ($1, $2)
       ON CONFLICT (route_id, user_id) DO NOTHING`,
      [id, userId],
    );

    this.events.emit(id, 'visits', userId);
  }

  /**
   * Снять свою ручную отметку. Идемпотентно.
   *
   * Проектное прохождение снять нельзя: оно считается из походов и
   * остаётся фактом. Запрос трогает только `route_visits`.
   */
  async cancelVisit(
    userId: string,
    routeId: string | number,
  ): Promise<void> {
    const id = String(routeId);
    await this.assertRouteExists(id);

    await this.dataSource.query(
      'DELETE FROM route_visits WHERE route_id = $1 AND user_id = $2',
      [id, userId],
    );

    this.events.emit(id, 'visits', userId);
  }

  /** Люди, прошедшие маршрут, и счётчики. */
  async getVisits(
    viewerId: string,
    routeId: string | number,
  ): Promise<RouteVisitsDto> {
    const id = String(routeId);
    const route = await this.getRoute(viewerId, id);
    const items = (await this.dataSource.query(
      `WITH project_hits AS (
         SELECT person.user_id,
                count(*)::int AS "visitsCount"
           FROM trips t
           JOIN trip_participants person
             ON person.trip_id = t.id
            AND person.status = 'going'
          WHERE t.route_id = $2
            AND t.completed_at IS NOT NULL
            AND t.cancelled_at IS NULL
            AND ${tripVisibleToViewerSql('t')}
          GROUP BY person.user_id
       ),
       manual_hits AS (
         SELECT visit.user_id,
                1::int AS "visitsCount"
           FROM route_visits visit
          WHERE visit.route_id = $2
            AND NOT EXISTS (
              SELECT 1 FROM project_hits hit
               WHERE hit.user_id = visit.user_id
            )
       ),
       combined AS (
         SELECT user_id, "visitsCount", 'project'::text AS source
           FROM project_hits
         UNION ALL
         SELECT user_id, "visitsCount", 'manual'::text AS source
           FROM manual_hits
       )
       SELECT combined.user_id AS id,
              u.display_name AS "displayName",
              u.avatar_url AS "avatarUrl",
              combined."visitsCount",
              combined.source,
              (combined.source = 'manual' AND combined.user_id = $1) AS "canCancel"
         FROM combined
         JOIN users u ON u.id = combined.user_id
        WHERE u.deleted_at IS NULL
          AND u.is_virtual = false
        ORDER BY combined."visitsCount" DESC, u.display_name ASC
        LIMIT ${VISITORS_LIMIT}`,
      [viewerId, id],
    )) as RouteVisitorRow[];

    return {
      items: items.map((row) => ({
        id: row.id,
        displayName: row.displayName,
        avatarUrl: row.avatarUrl,
        visitsCount: Number(row.visitsCount),
        source: row.source,
        canCancel: row.canCancel === true,
      })),
      visitsTotal: route.visitsCount,
      visitorsTotal: route.visitorsCount,
      viewerVisited: route.viewerVisited,
      viewerManual: route.viewerManual,
      canMarkVisited: route.canMarkVisited,
    };
  }

  private async hasProjectVisit(
    routeId: string,
    userId: string,
  ): Promise<boolean> {
    const rows = (await this.dataSource.query(
      `SELECT 1
         FROM trips t
         JOIN trip_participants person
           ON person.trip_id = t.id
          AND person.status = 'going'
        WHERE t.route_id = $1
          AND t.completed_at IS NOT NULL
          AND t.cancelled_at IS NULL
          AND person.user_id = $2
        LIMIT 1`,
      [routeId, userId],
    )) as unknown[];

    return rows.length > 0;
  }

  // ─── private ───

  /** Маршрут есть; возвращает id его автора. */
  private async assertRouteExists(routeId: string): Promise<string> {
    const rows = (await this.dataSource.query(
      'SELECT author_user_id AS "authorUserId" FROM routes WHERE id = $1',
      [routeId],
    )) as { authorUserId: string }[];

    if (rows.length === 0) {
      throw new NotFoundException('Маршрут не найден');
    }

    return rows[0]!.authorUserId;
  }

  /**
   * Автор маршрута — тот, кто может править и удалять.
   *
   * Читает через переданный менеджер: вызов идёт внутри транзакции
   * правки/удаления, и строка должна быть заперта `FOR UPDATE`, чтобы
   * два параллельных удаления не прошли оба.
   */
  private async assertAuthor(
    manager: EntityManager,
    routeId: string,
    userId: string,
  ): Promise<void> {
    const rows = (await manager.query(
      `SELECT author_user_id AS "authorUserId"
         FROM routes
        WHERE id = $1
        FOR UPDATE`,
      [routeId],
    )) as { authorUserId: string }[];

    if (rows.length === 0) {
      throw new NotFoundException('Маршрут не найден');
    }

    if (rows[0]!.authorUserId !== userId) {
      throw new ForbiddenException('Править и удалять маршрут может только его автор');
    }
  }

  /**
   * Условия списка и их параметры. `$1` — всегда смотрящий: он нужен
   * правилу видимости похода в фильтре `visitedBy`.
   */
  private buildListFilter(
    viewerId: string,
    query: RouteListQueryDto,
  ): { conditions: string[]; params: unknown[] } {
    const params: unknown[] = [viewerId];
    const conditions: string[] = [];

    if (query.daysMin !== undefined && query.daysMax !== undefined) {
      if (query.daysMin > query.daysMax) {
        throw new BadRequestException(
          'Минимум ходовых дней не может быть больше максимума',
        );
      }
    }

    if (query.movementType && query.movementType.length > 0) {
      params.push(query.movementType);
      conditions.push(
        `EXISTS (
           SELECT 1 FROM route_movement_types mt
            WHERE mt.route_id = r.id
              AND mt.movement_type = ANY($${params.length}::varchar[])
         )`,
      );
    }

    if (query.daysMin !== undefined) {
      params.push(query.daysMin);
      conditions.push(`r.days_count >= $${params.length}`);
    }

    if (query.daysMax !== undefined) {
      params.push(query.daysMax);
      conditions.push(`r.days_count <= $${params.length}`);
    }

    if (query.pace && query.pace.length > 0) {
      params.push(query.pace);
      conditions.push(`r.pace = ANY($${params.length}::varchar[])`);
    }

    if (query.season && query.season.length > 0) {
      params.push(query.season);
      conditions.push(`r.season = ANY($${params.length}::varchar[])`);
    }

    if (query.visitedBy && query.visitedBy.length > 0) {
      params.push(query.visitedBy);
      const index = params.length;
      conditions.push(
        `EXISTS (
           SELECT 1 FROM (
             SELECT person.user_id
               FROM trips t
               JOIN trip_participants person
                 ON person.trip_id = t.id
                AND person.status = 'going'
              WHERE t.route_id = r.id
                AND t.completed_at IS NOT NULL
                AND t.cancelled_at IS NULL
                AND ${tripVisibleToViewerSql('t')}
                AND person.user_id = ANY($${index}::uuid[])
             UNION ALL
             SELECT visit.user_id
               FROM route_visits visit
              WHERE visit.route_id = r.id
                AND visit.user_id = ANY($${index}::uuid[])
           ) visitor
         )`,
      );
    }

    return { conditions, params };
  }

  private toDto(row: RouteRow, viewerId: string): RouteDto {
    const viewerManual = row.viewerManual === true;
    const viewerVisited = row.viewerProjectVisited === true || viewerManual;

    return {
      id: String(row.id),
      name: row.name,
      description: row.description ?? '',
      daysCount: Number(row.daysCount),
      pace: row.pace,
      season: row.season,
      hasTents: row.hasTents === true,
      movementTypes: row.movementTypes ?? [],
      author: {
        id: row.authorUserId,
        displayName: row.displayName,
        avatarUrl: row.avatarUrl,
      },
      rating: Number(row.rating ?? 0),
      myVote:
        row.myVote === null || row.myVote === undefined
          ? null
          : (Number(row.myVote) as 1 | -1),
      likes: Number(row.likes ?? 0),
      dislikes: Number(row.dislikes ?? 0),
      canVote: row.authorUserId !== viewerId,
      visitsCount: Number(row.visitsCount ?? 0),
      visitorsCount: Number(row.visitorsCount ?? 0),
      tracksCount: Number(row.tracksCount ?? 0),
      createdAt: toIso(row.createdAt),
      updatedAt: toIso(row.updatedAt),
      canEdit: row.authorUserId === viewerId,
      viewerVisited,
      viewerManual,
      canMarkVisited: !viewerVisited,
    };
  }
}

/**
 * Общая выборка маршрута: поля, автор, рейтинг, голос смотрящего, типы,
 * счётчики прохождений и флаги смотрящего.
 *
 * `$1` — смотрящий. Счётчики `visitsCount`/`visitorsCount` считают все
 * прохождения (включая участников приватных походов): это агрегаты, а
 * не раскрытие людей. Тот же маршрут в списке прошедших фильтрует людей
 * по видимости похода.
 *
 * Ручная отметка не считается, если у человека есть проектное
 * прохождение: поход — факт, отметка — воспоминание (как у объектов).
 */
const ROUTE_SELECT_SQL = `
  SELECT r.id,
         r.name,
         r.description,
         r.days_count AS "daysCount",
         r.pace,
         r.season,
         r.has_tents AS "hasTents",
         r.author_user_id AS "authorUserId",
         u.display_name AS "displayName",
         u.avatar_url AS "avatarUrl",
         r.created_at AS "createdAt",
         r.updated_at AS "updatedAt",
         (SELECT COALESCE(sum(vote), 0)::int
            FROM route_votes vote
           WHERE vote.route_id = r.id) AS rating,
         (SELECT count(*)::int
            FROM route_votes vote
           WHERE vote.route_id = r.id AND vote.vote = 1) AS likes,
         (SELECT count(*)::int
            FROM route_votes vote
           WHERE vote.route_id = r.id AND vote.vote = -1) AS dislikes,
         (SELECT vote.vote
            FROM route_votes vote
           WHERE vote.route_id = r.id AND vote.user_id = $1) AS "myVote",
         COALESCE(
           (SELECT array_agg(mt.movement_type ORDER BY mt.movement_type)
              FROM route_movement_types mt
             WHERE mt.route_id = r.id),
           ARRAY[]::varchar[]
         ) AS "movementTypes",
         stats."visitsCount",
         stats."visitorsCount",
         (SELECT count(*)::int
            FROM route_tracks track
           WHERE track.route_id = r.id) AS "tracksCount",
         (EXISTS (
           SELECT 1
             FROM trips t
             JOIN trip_participants person
               ON person.trip_id = t.id
              AND person.status = 'going'
            WHERE t.route_id = r.id
              AND t.completed_at IS NOT NULL
              AND t.cancelled_at IS NULL
              AND person.user_id = $1
         )) AS "viewerProjectVisited",
         (EXISTS (
           SELECT 1 FROM route_visits visit
            WHERE visit.route_id = r.id AND visit.user_id = $1
         )) AS "viewerManual"
    FROM routes r
    JOIN users u ON u.id = r.author_user_id
    CROSS JOIN LATERAL (
      WITH project AS (
        SELECT person.user_id
          FROM trips t
          JOIN trip_participants person
            ON person.trip_id = t.id
           AND person.status = 'going'
         WHERE t.route_id = r.id
           AND t.completed_at IS NOT NULL
           AND t.cancelled_at IS NULL
      ),
      all_visits AS (
        SELECT user_id FROM project
        UNION ALL
        SELECT visit.user_id
          FROM route_visits visit
         WHERE visit.route_id = r.id
           AND NOT EXISTS (
             SELECT 1 FROM project p WHERE p.user_id = visit.user_id
           )
      )
      SELECT count(*)::int AS "visitsCount",
             count(DISTINCT user_id)::int AS "visitorsCount"
        FROM all_visits
    ) stats
`;

interface RouteRow {
  id: string;
  name: string;
  description: string | null;
  daysCount: number;
  pace: RoutePace;
  season: RouteSeason;
  hasTents: boolean;
  authorUserId: string;
  displayName: string;
  avatarUrl: string | null;
  createdAt: Date | string;
  updatedAt: Date | string;
  rating: number;
  likes: number;
  dislikes: number;
  myVote: number | null;
  movementTypes: TrackMovementType[] | null;
  visitsCount: number;
  visitorsCount: number;
  tracksCount: number;
  viewerProjectVisited: boolean;
  viewerManual: boolean;
}

interface RouteVisitorRow {
  id: string;
  displayName: string;
  avatarUrl: string | null;
  visitsCount: number;
  source: 'project' | 'manual';
  canCancel: boolean;
}

function normalizeRouteName(raw: string | null | undefined): string {
  const name = (raw ?? '').trim();

  if (name === '') {
    throw new BadRequestException('Название маршрута не может быть пустым');
  }
  if (name.length > ROUTE_NAME_MAX) {
    throw new BadRequestException(
      `Название маршрута — не длиннее ${ROUTE_NAME_MAX} символов`,
    );
  }

  return name;
}

function normalizeDescription(raw: string | null | undefined): string {
  if (raw === null || raw === undefined) {
    throw new BadRequestException('Описание маршрута — строка');
  }
  if (raw.length > ROUTE_DESCRIPTION_MAX) {
    throw new BadRequestException(
      `Описание маршрута — не длиннее ${ROUTE_DESCRIPTION_MAX} символов`,
    );
  }

  return raw;
}

function normalizeMovementTypes(
  raw: readonly string[] | null | undefined,
): TrackMovementType[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new BadRequestException('Укажите хотя бы один тип движения');
  }

  const unique: TrackMovementType[] = [];
  for (const value of raw) {
    if (!(TRACK_MOVEMENT_TYPES as readonly string[]).includes(value)) {
      throw new BadRequestException(
        'Тип движения — пешком, сплав, велосипед, лыжи, внедорожник или другое',
      );
    }
    if (!unique.includes(value as TrackMovementType)) {
      unique.push(value as TrackMovementType);
    }
  }

  return unique;
}

function normalizeDaysCount(raw: number | null | undefined): number {
  if (
    raw === null ||
    raw === undefined ||
    !Number.isInteger(raw) ||
    raw < 1 ||
    raw > ROUTE_DAYS_MAX
  ) {
    throw new BadRequestException(
      `Число ходовых дней — целое от 1 до ${ROUTE_DAYS_MAX}`,
    );
  }

  return raw;
}

function normalizePace(raw: RoutePace | null | undefined): RoutePace {
  if (raw === null || raw === undefined || !ROUTE_PACES.includes(raw)) {
    throw new BadRequestException(
      'Темп — ниже среднего, средний или выше среднего',
    );
  }

  return raw;
}

function normalizeSeason(raw: RouteSeason | null | undefined): RouteSeason {
  if (raw === null || raw === undefined || !ROUTE_SEASONS.includes(raw)) {
    throw new BadRequestException('Сезон — лето, зима или круглогодично');
  }

  return raw;
}

function toIso(value: string | Date): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';

import {
  PublicActivityTripDto,
  PublicTripCardDto,
  PublicTripMateDto,
  UserPublicSectionsDto,
} from './dto/user-public-sections.dto';
import { SportExperienceResponseDto } from './dto/sport-experience-response.dto';
import { SportExperience } from './entities/sport-experience.entity';
import { TracesService } from './traces.service';
import { UsersService } from './users.service';
import type { TripStatus } from '../trips/trip.types';
import { tripVisibleToViewerSql } from '../trips/trip-visibility';

/** Сколько походов человека показываем в публичном разделе. */
const TRIPS_LIMIT = 50;

/** Сколько одногруппников показываем: список людей, а не справочник. */
const MATES_LIMIT = 100;

/**
 * Сколько завершённых походов показывает «активность».
 *
 * Столько же, сколько походов в профиле: это история, а не бесконечная
 * лента, и три десятка лет походов в один экран всё равно не влезут.
 */
const ACTIVITY_TRIPS_LIMIT = 50;

/**
 * Строка запроса похода. Даты приходят из `pg` как `Date`, id `bigint` —
 * строкой; приведение к ISO делает `toTripCard`.
 */
interface TripRow {
  id: string;
  goalObjectId: string;
  goalName: string | null;
  goalType: string | null;
  startsAt: Date | null;
  endsAt: Date | null;
  status: TripStatus;
  completedAt: Date | null;
  isOrganizer: boolean;
  isCommercial: boolean;
}

interface TripMateRow {
  userId: string;
  displayName: string;
  avatarUrl: string | null;
  tripsCount: number;
  lastTripAt: Date;
}

/**
 * Завершённый поход для «активности» в «Достижениях».
 *
 * `goalName` приходит `null` не только из-за отсутствия объекта в
 * справочнике (цель обязательна по внешнему ключу), а потому что запрос
 * сам прячет имя закрытого похода от постороннего. `canOpen` — тот же
 * признак для интерфейса: ссылка на поход есть, только когда он виден.
 */
interface ActivityTripRow {
  id: string;
  goalName: string | null;
  startsAt: Date | null;
  endsAt: Date | null;
  completedAt: Date;
  canOpen: boolean;
  activityTypes: string[] | null;
}

/**
 * Колонки карточки публичного похода.
 *
 * Общие для трёх запросов, чтобы «Походы» и «Общие походы» не разошлись
 * составом полей: это одни и те же карточки, просто с разными условиями
 * отбора. `$2` — человек, чей профиль открыт (см. `isOrganizer`).
 */
const TRIP_COLUMNS = `
  t.id,
  t.goal_object_id AS "goalObjectId",
  o.name AS "goalName",
  o.type AS "goalType",
  t.starts_at AS "startsAt",
  t.ends_at AS "endsAt",
  t.status,
  t.completed_at AS "completedAt",
  (t.organizer_user_id = $2) AS "isOrganizer",
  t.is_commercial AS "isCommercial"
`;

/**
 * Порядок карточек: сначала то, что впереди или идёт сейчас (по ближайшей
 * дате), затем прошедшее и завершённое (свежее сверху). Один список без
 * разделителей читался бы как «всё в куче»: будущий поход выше летнего.
 */
const TRIP_ORDER = `
  ORDER BY
    (t.completed_at IS NOT NULL
      OR (t.ends_at IS NOT NULL AND t.ends_at < now())) ASC,
    CASE
      WHEN t.completed_at IS NULL AND (t.ends_at IS NULL OR t.ends_at >= now())
      THEN t.starts_at
    END ASC NULLS LAST,
    t.starts_at DESC NULLS LAST,
    t.id DESC
`;

/**
 * Публичные разделы чужого профиля (02.12.2026).
 *
 * Заказчик: на `/people/:id` показывать «Походы», «Общие походы» и
 * «Одногруппники» — по образцу одноимённой секции «Контактов».
 *
 * С 02.12.2026 сюда же входит раздел **«Достижения»**: спортивный опыт
 * человека (разряды, категории, инструкторские допущения, ссылка на
 * лицензию и особые достижения). Заказчик попросил показывать его гостю:
 * человек заполняет, гость видит только заполненное, а пустые секции
 * прячутся интерфейсом. Это осознанное расширение публичного: раньше опыт
 * был личным, теперь он — витрина достижений, и пищевые ограничения,
 * аллергии и телефон сюда по-прежнему не попадают.
 *
 * ## Видимость похода остаётся правилом похода
 *
 * Раздел не открывает чужой поход шире, чем он открыт в приложении:
 * публичный виден всем, личный — только участникам и организатору. Поэтому
 * один и тот же профиль для разных людей показывает разное, и это честно:
 * мы не рассказываем смотрящему о походах, в которых его нет.
 *
 * ## Личные настройки владельца профиля не применяются
 *
 * Исключения из «Одногруппников» (`contact_exclusions`) — личный фильтр
 * списка, а не блокировка человека. Применять его в публичном разделе
 * значило бы показывать разным людям разные «факты» о том, с кем человек
 * ходил, и зависеть от чужих настроек. Считаем по походам, без исключений.
 *
 * ## Почему отдельная ручка, а не `GET /trips`
 *
 * У ленты другое условие: «мои походы» — организатор **или** участник
 * в любом статусе, а здесь человек должен хотя бы идти. Плюс все публичные
 * разделы нужны одним ответом, чтобы профиль не собирал несколько
 * состояний загрузки. Хранение походов не меняется: всё считается по
 * существующим таблицам, а спортивный опыт читается своей строкой.
 */
@Injectable()
export class PublicSectionsService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly traces: TracesService,
    private readonly users: UsersService,
  ) {}

  /**
   * Публичные разделы человека.
   *
   * `isSelf` — профиль открыт его владельцем: «Общие походы» тогда пусты
   * (с самим собой общих походов не бывает), а остальные разделы остаются
   * прежними — это публичный вид своего профиля, а не личный кабинет.
   */
  async list(
    viewerUserId: string,
    personUserId: string,
    isSelf: boolean,
  ): Promise<UserPublicSectionsDto> {
    const params = [viewerUserId, personUserId];

    const [
      trips,
      sharedTrips,
      tripMates,
      sportExperience,
      activityTrips,
      traces,
      publishedDishesCount,
    ] = await Promise.all([
      this.tripsOf(params),
      isSelf ? Promise.resolve([] as TripRow[]) : this.sharedTripsOf(params),
      this.tripMatesOf(params),
      this.sportExperienceOf(personUserId),
      this.activityTripsOf(params),
      this.traces.tracesOf(viewerUserId, personUserId),
      this.users.countPublishedDishes(personUserId),
    ]);

    return {
      trips: trips.map((row) => this.toTripCard(row)),
      sharedTrips: sharedTrips.map((row) => this.toTripCard(row)),
      tripMates: tripMates.map((row) => this.toTripMate(row)),
      sportExperience: SportExperienceResponseDto.from(sportExperience),
      activityTrips: activityTrips.map((row) => this.toActivityTrip(row)),
      traces,
      dishes: { publishedCount: publishedDishesCount },
    };
  }

  /**
   * Спортивный опыт человека для раздела «Достижения».
   *
   * Читается строкой `user_sport_experience` — той же, что отдаёт свой
   * профиль. Наружу уходит через общий `SportExperienceResponseDto`: форма
   * у гостя и у владельца одна, разница только в том, что гость не может
   * её менять и пустые значения не показывает интерфейс. `null` — человек
   * опыт не заполнял.
   */
  private async sportExperienceOf(
    personUserId: string,
  ): Promise<SportExperience | null> {
    return this.dataSource
      .getRepository(SportExperience)
      .findOne({ where: { userId: personUserId } });
  }

  /**
   * Завершённые походы человека для раздела «Достижения» (03.12.2026).
   *
   * **Участие — публичный факт, цель закрытого похода — нет.** Заказчик:
   * «даже если поход скрыт от общественности, активность участника
   * публикуется — на диване не лежал, а где был не ваше дело». Поэтому
   * фильтра видимости здесь нет: берутся все завершённые походы, где
   * человек именно **шёл** (`going`), а имя цели подставляется только
   * тогда, когда поход виден смотрящему. Организатор, который «помогает,
   * но не идёт», в активности не появляется: это не его поход.
   *
   * Отменённые исключены — они не состоялись. Порядок — от свежих к
   * старым по отметке завершения: «активность» читается как послужной
   * список, а не как календарь.
   *
   * Типы похода собираются тем же `array_agg`, что и подписи: без них
   * карточка отвечала бы только «куда», хотя заказчик просил «тип, даты,
   * цель». Отдельный запрос за словарём на каждую строку был бы N+1.
   */
  private async activityTripsOf(params: string[]): Promise<ActivityTripRow[]> {
    return (await this.dataSource.query(
      `SELECT
         t.id,
         CASE WHEN ${this.visibleToViewer()} THEN o.name ELSE NULL END AS "goalName",
         t.starts_at AS "startsAt",
         t.ends_at AS "endsAt",
         t.completed_at AS "completedAt",
         (${this.visibleToViewer()}) AS "canOpen",
         COALESCE(
           array_agg(DISTINCT at.label) FILTER (WHERE at.label IS NOT NULL),
           '{}'::text[]
         ) AS "activityTypes"
        FROM trips t
        JOIN trip_participants person
          ON person.trip_id = t.id
         AND person.user_id = $2
         AND person.status = 'going'
        LEFT JOIN objects o ON o.id = t.goal_object_id
        LEFT JOIN trip_types tt ON tt.trip_id = t.id
        LEFT JOIN calendar_activity_types at ON at.id = tt.activity_type_id
       WHERE t.completed_at IS NOT NULL
         AND t.cancelled_at IS NULL
       GROUP BY t.id, o.name, t.starts_at, t.ends_at, t.completed_at
       ORDER BY t.completed_at DESC, t.id DESC
       LIMIT ${ACTIVITY_TRIPS_LIMIT}`,
      params,
    )) as ActivityTripRow[];
  }

  /**
   * Походы человека: он организатор или идёт (`going`), поход не отменён.
   *
   * «Планирую», «мечта», завершённые — попадают: профиль рассказывает
   * историю и планы. Приглашённый и отказавшийся — нет: приглашение не
   * решение человека, а отказ значит «меня там нет».
   */
  private async tripsOf(params: string[]): Promise<TripRow[]> {
    return (await this.dataSource.query(
      `SELECT ${TRIP_COLUMNS}
         FROM trips t
         LEFT JOIN objects o ON o.id = t.goal_object_id
        WHERE t.cancelled_at IS NULL
          AND (t.organizer_user_id = $2
               OR EXISTS (
                 SELECT 1 FROM trip_participants person
                  WHERE person.trip_id = t.id
                    AND person.user_id = $2
                    AND person.status = 'going'
               ))
          AND ${this.visibleToViewer()}
        ${TRIP_ORDER}
        LIMIT ${TRIPS_LIMIT}`,
      params,
    )) as TripRow[];
  }

  /**
   * Общие походы: и смотрящий, и человек идут в одном походе.
   *
   * Завершённые тоже здесь: «общие походы» — это совместная история, а не
   * только планы. Личный поход попадает, когда смотрящий в нём участник —
   * правило видимости то же, что у ленты.
   */
  private async sharedTripsOf(params: string[]): Promise<TripRow[]> {
    return (await this.dataSource.query(
      `SELECT ${TRIP_COLUMNS}
         FROM trips t
         LEFT JOIN objects o ON o.id = t.goal_object_id
         JOIN trip_participants mine
           ON mine.trip_id = t.id
          AND mine.user_id = $1
          AND mine.status = 'going'
         JOIN trip_participants theirs
           ON theirs.trip_id = t.id
          AND theirs.user_id = $2
          AND theirs.status = 'going'
        WHERE t.cancelled_at IS NULL
        ${TRIP_ORDER}
        LIMIT ${TRIPS_LIMIT}`,
      params,
    )) as TripRow[];
  }

  /**
   * Одногруппники: с кем человек сходил в завершённый поход.
   *
   * Оба `going`, поход завершён и не отменён — то же правило, что у
   * «Одногруппников» в «Контактах» (`ContactsService.listTripMates`).
   * Виртуальные люди не попадают: у них нет аккаунта и профиля, открыть
   * их некуда. Отменённый поход не считается: в него не попали.
   */
  private async tripMatesOf(params: string[]): Promise<TripMateRow[]> {
    return (await this.dataSource.query(
      `WITH pairs AS (
         SELECT other.user_id AS user_id,
                count(DISTINCT t.id)::int AS trips_count,
                max(t.completed_at) AS last_trip_at
           FROM trip_participants person
           JOIN trips t ON t.id = person.trip_id
           JOIN trip_participants other
             ON other.trip_id = t.id
            AND other.user_id <> person.user_id
            AND other.status = 'going'
          WHERE person.user_id = $2
            AND person.status = 'going'
            AND t.completed_at IS NOT NULL
            AND t.cancelled_at IS NULL
            AND ${this.visibleToViewer()}
          GROUP BY other.user_id
       )
       SELECT p.user_id AS "userId",
              u.display_name AS "displayName",
              u.avatar_url AS "avatarUrl",
              p.trips_count AS "tripsCount",
              p.last_trip_at AS "lastTripAt"
         FROM pairs p
         JOIN users u ON u.id = p.user_id
        WHERE u.deleted_at IS NULL
          AND u.is_virtual = false
        ORDER BY p.last_trip_at DESC, u.display_name ASC
        LIMIT ${MATES_LIMIT}`,
      params,
    )) as TripMateRow[];
  }

  /**
   * Поход виден смотрящему: публичный, свой или тот, где он участник.
   *
   * Тот же набор условий, что у ленты (`TripsService.list`): личный поход
   * постороннему не показывается ни при каком фильтре, и здесь он тоже
   * не должен всплыть через чужой профиль. Условие общее для профиля,
   * объекта и «Следов» — `trips/trip-visibility.ts`: три копии разошлись
   * бы на первой правке.
   */
  private visibleToViewer(): string {
    return tripVisibleToViewerSql();
  }

  private toTripCard(row: TripRow): PublicTripCardDto {
    return {
      id: row.id,
      goalObjectId: row.goalObjectId,
      goalName: row.goalName,
      goalType: row.goalType,
      startsAt: this.toIso(row.startsAt),
      endsAt: this.toIso(row.endsAt),
      status: row.status,
      completedAt: this.toIso(row.completedAt),
      isOrganizer: row.isOrganizer,
      isCommercial: row.isCommercial,
    };
  }

  private toTripMate(row: TripMateRow): PublicTripMateDto {
    return {
      userId: row.userId,
      displayName: row.displayName,
      avatarUrl: row.avatarUrl,
      tripsCount: row.tripsCount,
      lastTripAt: new Date(row.lastTripAt).toISOString(),
    };
  }

  /** Завершённый поход активности — только публичная выжимка. */
  private toActivityTrip(row: ActivityTripRow): PublicActivityTripDto {
    return {
      id: row.id,
      goalName: row.goalName,
      startsAt: this.toIso(row.startsAt),
      endsAt: this.toIso(row.endsAt),
      completedAt: new Date(row.completedAt).toISOString(),
      canOpen: row.canOpen,
      activityTypes: row.activityTypes ?? [],
    };
  }

  private toIso(value: Date | null): string | null {
    return value === null ? null : new Date(value).toISOString();
  }
}

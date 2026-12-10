import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DataSource } from 'typeorm';

import { TripParticipant } from './entities/trip-participant.entity';
import { returningRows } from './query-rows';
import { TripEventsService } from './trip-events.service';
import type {
  CreateTripTrackDto,
  TripTrackDto,
  TripTracksDto,
  UpdateTripTrackDto,
} from './dto/trip-tracks.dto';
import type { Trip } from './entities/trip.entity';
import {
  buildTracksMapUrl,
  normalizeTrackUrl,
} from './trip-tracks.link';
import { TRACK_NAME_MAX } from './trip-tracks.types';
import { TripsService } from './trips.service';

/**
 * Треки похода (12.12.2026).
 *
 * Заказчик 07.12.2026: у похода может быть **несколько** треков, добавляет
 * любой участник формой «имя + ссылка nakarte.me», а автор похода удаляет
 * трек или оставляет его. Оставленный — одобренный.
 *
 * Права повторяют «Фото похода» там, где решение то же самое:
 *
 * - **добавляет** участник, кроме отказавшегося и приглашённого гостя
 *   (автор похода — всегда, и его трек принимается сразу);
 * - **принимает, удаляет и ставит способ перемещения** только автор похода
 *   (`organizer_user_id`); соорганизатору — `403`;
 * - **объекты на треке** с 12.12.2026 указывает и автор трека, и автор
 *   похода: тот, кто прошёл часть маршрута, знает её объекты;
 * - **видимость:** гость — только принятые; участник — принятые и **свои**,
 *   пока они на рассмотрении (ответ заказчика 12.12.2026); автор похода —
 *   все.
 *
 * Ссылку проверяем на сервере, а не только в форме: домен и схему можно
 * прислать мимо экрана. Имя трека и описание не пустые — иначе строка
 * в списке выглядит поломкой.
 *
 * Живое обновление — `scope = 'tracks'` (по образцу «Трансфера» §1.7
 * и «Фото похода»): событие несёт только сигнал, а экран перечитывает
 * секцию своим `GET /tracks`. Своё действие не перечитывается — ответ
 * ручки уже вернул свежий список.
 */
@Injectable()
export class TripTracksService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly trips: TripsService,
    private readonly events: TripEventsService,
  ) {}

  /** Секция «Треки» для смотрящего: права, карта и видимые строки. */
  async getTracks(userId: string, tripId: number): Promise<TripTracksDto> {
    const trip = await this.trips.getVisibleTrip(userId, tripId);

    return this.build(userId, trip);
  }

  /**
   * Добавить трек.
   *
   * Повтор с теми же полями — вторая строка: у похода законно бывает два
   * трека с одинаковым именем (две части одного маршрута), и угадывать,
   * что человек имел в виду, сервер не должен. Поэтому идемпотентности
   * здесь нет, в отличие от фото с клиентским UUID.
   */
  async addTrack(
    userId: string,
    tripId: number,
    dto: CreateTripTrackDto,
  ): Promise<TripTracksDto> {
    const trip = await this.trips.getVisibleTrip(userId, tripId);

    await this.assertCanAdd(trip, userId);

    const name = normalizeName(dto.name);
    const nakarteUrl = normalizeTrackUrl(dto.nakarteUrl);

    /**
     * Трек автора похода принимается сразу (12.12.2026): он и есть тот,
     * кто решает, — «на рассмотрении» у собственной строки выглядело бы
     * издевательством. Заодно карта появляется сразу после добавления.
     */
    const autoApprove = trip.organizerUserId === userId;

    await this.dataSource.query(
      `INSERT INTO trip_tracks
         (trip_id, author_user_id, name, nakarte_url, approved_at, approved_by)
       VALUES ($1, $2, $3, $4,
               CASE WHEN $5::boolean THEN now() END,
               CASE WHEN $5::boolean THEN $2::uuid END)`,
      [trip.id, userId, name, nakarteUrl, autoApprove],
    );

    this.events.emitTracks(String(trip.id), userId);

    return this.build(userId, trip);
  }

  /**
   * Принять трек — одобрить. Право автора похода, повтор идемпотентен:
   * `approved_at` не сдвигается второй раз, `approved_by` остаётся первым.
   */
  async approve(
    userId: string,
    tripId: number,
    trackId: number,
  ): Promise<TripTracksDto> {
    const trip = await this.trips.getVisibleTrip(userId, tripId);

    this.assertOrganizer(trip, userId);

    const updated = returningRows<{ id: string }>(
      await this.dataSource.query(
        `UPDATE trip_tracks
            SET approved_at = COALESCE(approved_at, now()),
                approved_by = COALESCE(approved_by, $3)
          WHERE id = $1 AND trip_id = $2
          RETURNING id`,
        [trackId, trip.id, userId],
      ),
    );

    if (updated.length === 0) {
      throw new NotFoundException('Трек не найден');
    }

    this.events.emitTracks(String(trip.id), userId);

    return this.build(userId, trip);
  }

  /**
   * Правка трека: объекты на треке и способ перемещения.
   *
   * С 12.12.2026 объекты указывает **и автор трека**, и автор похода:
   * человек, который прошёл часть маршрута, знает её объекты лучше.
   * Способ перемещения остаётся за автором похода — это итоговая
   * характеристика похода, а не рассказ участника.
   *
   * Имя и ссылку не правим: ссылку человек может заменить, удалив трек
   * и добавив новый, а «тихо переписать чужую ссылку» — не то, что просили.
   * `null` в поле — осознанное «убрать описание» / «способ не выбран»,
   * поэтому смотрим на наличие ключа, а не на значение.
   */
  async updateTrack(
    userId: string,
    tripId: number,
    trackId: number,
    dto: UpdateTripTrackDto,
  ): Promise<TripTracksDto> {
    const trip = await this.trips.getVisibleTrip(userId, tripId);

    const track = await this.findTrack(trip.id, trackId);

    const isOrganizer = trip.organizerUserId === userId;
    const isAuthor = track.authorUserId === userId;

    if (!isOrganizer && !isAuthor) {
      throw new ForbiddenException(
        'Объекты трека указывает его автор или автор похода',
      );
    }

    /**
     * `undefined` — поле не прислали, `null` — осознанно очистить.
     * Проверка через `in` здесь не работает: DTO — класс, и объявленные
     * поля есть в объекте даже без значения.
     */
    if (dto.movementType !== undefined && !isOrganizer) {
      throw new ForbiddenException(
        'Способ перемещения ставит автор похода',
      );
    }

    const sets: string[] = [];
    const values: unknown[] = [trackId, trip.id];

    if (dto.description !== undefined) {
      values.push(normalizeDescription(dto.description));
      sets.push(`description = $${values.length}`);
    }

    if (dto.movementType !== undefined) {
      values.push(dto.movementType);
      sets.push(`movement_type = $${values.length}`);
    }

    if (sets.length === 0) return this.build(userId, trip);

    await this.dataSource.query(
      `UPDATE trip_tracks
          SET ${sets.join(', ')}
        WHERE id = $1 AND trip_id = $2`,
      values,
    );

    this.events.emitTracks(String(trip.id), userId);

    return this.build(userId, trip);
  }

  /**
   * Удалить трек — право автора похода, `204` и на повтор.
   *
   * Участник своё предложение убрать не может: решение «принять или
   * удалить» принадлежит автору похода, а не тому, кто принёс ссылку.
   */
  async remove(
    userId: string,
    tripId: number,
    trackId: number,
  ): Promise<void> {
    const trip = await this.trips.getVisibleTrip(userId, tripId);

    this.assertOrganizer(trip, userId);

    const removed = returningRows<{ id: string }>(
      await this.dataSource.query(
        `DELETE FROM trip_tracks
          WHERE id = $1 AND trip_id = $2
          RETURNING id`,
        [trackId, trip.id],
      ),
    );

    if (removed.length > 0) {
      this.events.emitTracks(String(trip.id), userId);
    }
  }

  // ─── private ───

  private async build(userId: string, trip: Trip): Promise<TripTracksDto> {
    const participant = await this.dataSource.manager.findOne(TripParticipant, {
      where: { tripId: trip.id, userId },
    });

    const isOrganizer = trip.organizerUserId === userId;
    const isParticipant =
      participant !== null &&
      participant.status !== 'declined' &&
      participant.status !== 'invited';

    const canAdd = isOrganizer || isParticipant;

    const rows = await this.loadRows(trip.id);

    const visible = rows.filter((row) => {
      if (row.approvedAt !== null) return true;
      if (isOrganizer) return true;

      return isParticipant && row.authorUserId === userId;
    });

    const approved = rows.filter((row) => row.approvedAt !== null);

    return {
      tripId: String(trip.id),
      canAdd,
      canManage: isOrganizer,
      mapUrl: buildTracksMapUrl(approved.map((row) => row.nakarteUrl)),
      tracks: visible.map((row) => this.toDto(row, isOrganizer, userId)),
    };
  }

  private toDto(
    row: TrackRow,
    canManage: boolean,
    viewerId: string,
  ): TripTrackDto {
    return {
      id: String(row.id),
      name: row.name,
      nakarteUrl: row.nakarteUrl,
      movementType: row.movementType,
      description: row.description,
      author: {
        userId: row.authorUserId,
        displayName: row.displayName ?? 'Неизвестный',
        avatarUrl: row.avatarUrl ?? null,
      },
      createdAt: toIso(row.createdAt),
      approvedAt: row.approvedAt === null ? null : toIso(row.approvedAt),
      approvedBy: row.approvedBy ?? null,
      canManage,
      // Объекты на треке указывает и его автор (12.12.2026): он знает
      // часть маршрута лучше, чем кто-либо. Способ перемещения — отдельно.
      canEdit: canManage || row.authorUserId === viewerId,
    };
  }

  private async loadRows(tripId: string): Promise<TrackRow[]> {
    return (await this.dataSource.query(
      `SELECT t.id,
              t.name,
              t.nakarte_url   AS "nakarteUrl",
              t.movement_type AS "movementType",
              t.description,
              t.created_at    AS "createdAt",
              t.approved_at   AS "approvedAt",
              t.approved_by   AS "approvedBy",
              t.author_user_id AS "authorUserId",
              u.display_name   AS "displayName",
              u.avatar_url     AS "avatarUrl"
         FROM trip_tracks t
         JOIN users u ON u.id = t.author_user_id
        WHERE t.trip_id = $1
        ORDER BY t.approved_at ASC NULLS LAST, t.created_at ASC, t.id ASC`,
      [tripId],
    )) as TrackRow[];
  }

  private async findTrack(
    tripId: string,
    trackId: number,
  ): Promise<{ id: string; authorUserId: string }> {
    const rows = returningRows<{ id: string; authorUserId: string }>(
      await this.dataSource.query(
        `SELECT id, author_user_id AS "authorUserId"
           FROM trip_tracks
          WHERE id = $1 AND trip_id = $2`,
        [trackId, tripId],
      ),
    );

    if (rows.length === 0) {
      throw new NotFoundException('Трек не найден');
    }

    return rows[0]!;
  }

  /** Добавляет любой участник, кроме отказавшегося и приглашённого гостя. */
  private async assertCanAdd(trip: Trip, userId: string): Promise<void> {
    if (trip.organizerUserId === userId) return;

    const participant = await this.dataSource.manager.findOne(TripParticipant, {
      where: { tripId: trip.id, userId },
    });

    if (
      !participant ||
      participant.status === 'declined' ||
      participant.status === 'invited'
    ) {
      throw new ForbiddenException(
        'Добавить трек может участник похода, кроме приглашённого и отказавшегося',
      );
    }
  }

  /** Одобряет, ставит способ перемещения и удаляет только автор похода. */
  private assertOrganizer(trip: Trip, userId: string): void {
    if (trip.organizerUserId === userId) return;

    throw new ForbiddenException(
      'Принимать, ставить способ и удалять треки может только автор похода',
    );
  }
}

/** Строка из `loadRows`: поля в camelCase после алиасов SQL. */
interface TrackRow {
  id: string;
  name: string;
  nakarteUrl: string;
  movementType: TripTrackDto['movementType'];
  description: string | null;
  createdAt: string | Date;
  approvedAt: string | Date | null;
  approvedBy: string | null;
  authorUserId: string;
  displayName: string | null;
  avatarUrl: string | null;
}

function normalizeName(raw: string): string {
  const name = raw.trim();

  if (name === '') {
    throw new BadRequestException('Имя трека не может быть пустым');
  }

  if (name.length > TRACK_NAME_MAX) {
    throw new BadRequestException(
      `Имя трека — не длиннее ${TRACK_NAME_MAX} символов`,
    );
  }

  return name;
}

function normalizeDescription(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;

  const text = raw.trim();

  return text === '' ? null : text;
}

function toIso(value: string | Date): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

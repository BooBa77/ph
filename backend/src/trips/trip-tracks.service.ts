import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DataSource } from 'typeorm';

import { StorageService } from '../storage/storage.service';
import { TripParticipant } from './entities/trip-participant.entity';
import { NakarteTrackService } from './nakarte-track';
import type { NakartePoint } from './nakarte-track';
import { returningRows } from './query-rows';
import { TripEventsService } from './trip-events.service';
import type {
  CreateTripTrackDto,
  TripTrackDto,
  TripTracksDto,
  UpdateTripTrackDto,
} from './dto/trip-tracks.dto';
import type { Trip } from './entities/trip.entity';
import { parseTrackGpx, renderTrackGpx } from './trip-tracks.gpx';
import {
  segmentsFromGeoJson,
  segmentsToGeoJson,
} from './trip-track-geometry';
import { parseTrackFile } from './track-file';
import {
  buildTracksMapUrl,
  buildTracksMapUrlFromGeometry,
  extractTrackKeys,
  movementColor,
  normalizeTrackUrl,
} from './trip-tracks.link';
import { TRACK_NAME_MAX, type TrackPhase } from './trip-tracks.types';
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
    private readonly storage: StorageService,
    private readonly nakarteTracks: NakarteTrackService,
  ) {}

  /**
   * Секция «Треки» для смотрящего: права, карта и видимые строки.
   *
   * С 14.12.2026 фазу задаёт сам поход: незавершённый показывает
   * планируемые треки, завершённый — итоговые. Отменённому треки не
   * нужны (409), как и раньше.
   */
  async getTracks(userId: string, tripId: number): Promise<TripTracksDto> {
    const trip = await this.trips.getVisibleTrip(userId, tripId);
    const phase = this.assertTracksAvailable(trip);

    return this.build(userId, trip, phase);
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
    const phase = this.assertTracksAvailable(trip);

    if (phase === 'planned') {
      this.assertOrganizer(
        trip,
        userId,
        'Публиковать треки планируемого похода может только организатор',
      );
    } else {
      await this.assertCanAdd(trip, userId);
    }

    const name = normalizeName(dto.name);
    const nakarteUrl = normalizeTrackUrl(dto.nakarteUrl);

    /**
     * Геометрию забираем сразу и сохраняем своим GPX (12.12.2026).
     *
     * Заказчик: «через файл надёжнее — храним трек у себя, а не надеемся
     * на вечную жизнь nakarte.me; уходит проблема с именами». Ключ
     * `nktl` отдаёт весь трек (проверено: 464 точки), поэтому один раз
     * читаем его и пишем `<uploads>/tracks/<tripId>/<trackId>.gpx`.
     *
     * Если в ссылке несколько треков — это не «два трека в одном», а
     * старые треки, оставшиеся в nakarte при копировании. Такие ссылки
     * не принимаем: иначе на карте появятся чужие линии, а имя слоя
     * будет одно на всех.
     */
    const key = extractTrackKeys(nakarteUrl)[0] ?? null;

    if (key === null) {
      throw new BadRequestException(
        'В ссылке нет трека: в nakarte нажмите «Copy link for visible track» и вставьте ссылку целиком',
      );
    }

    const tracks = await this.nakarteTracks.resolveGeometry(key);

    if (tracks !== null && tracks.length > 1) {
      const names = tracks
        .map((track) => track.trackName ?? track.pointName ?? 'без имени')
        .join(', ');

      throw new BadRequestException(
        `В ссылке несколько треков: ${names}. Удалите лишние в nakarte и скопируйте ссылку на один трек.`,
      );
    }

    const geometry = tracks?.[0] ?? null;

    /**
     * Трек автора похода принимается сразу (12.12.2026): он и есть тот,
     * кто решает, — «на рассмотрении» у собственной строки выглядело бы
     * издевательством. Заодно карта появляется сразу после добавления.
     */
    const autoApprove = phase === 'planned' || trip.organizerUserId === userId;

    const inserted = returningRows<{ id: string }>(
      await this.dataSource.query(
        `INSERT INTO trip_tracks
           (trip_id, author_user_id, name, nakarte_url, phase,
            approved_at, approved_by)
         VALUES ($1, $2, $3, $4, $5,
                 CASE WHEN $6::boolean THEN now() END,
                 CASE WHEN $6::boolean THEN $2::uuid END)
         RETURNING id`,
        [trip.id, userId, name, nakarteUrl, phase, autoApprove],
      ),
    );

    const trackId = inserted[0]?.id;

    if (
      trackId !== undefined &&
      geometry !== null &&
      geometry.segments.length > 0
    ) {
      try {
        await this.storage.saveTrackGpx(
          String(trip.id),
          trackId,
          Buffer.from(renderTrackGpx(name, geometry.segments)),
        );
      } catch {
        // Файл не записался — строка всё равно полезна: карта соберётся
        // по запасному пути (`nktl`), а имя останется в списке и подписи.
      }
      // И в PostGIS (18.12.2026): «Гостевая» и «Тропы» читают геометрию
      // отсюда. Сбой записи не отменяет трек — останется запасной путь.
      await this.saveGeometry(trackId, geometry.segments).catch(
        () => undefined,
      );
    }

    this.events.emitTracks(String(trip.id), userId);

    return this.build(userId, trip, phase);
  }

  /**
   * Добавить трек файлом GPX (12.12.2026).
   *
   * Заказчик: «Добавить GPX файл — идея хорошая». Тогда источником может
   * быть не только ссылка nakarte: человек приносит файл, мы разбираем
   * `<trkpt>`, сохраняем свой GPX и строим карту по нему. Ссылки
   * `nakarte_url` у такого трека нет (пустая строка), поэтому имя в списке
   * не ссылка.
   *
   * Права те же, что у добавления ссылкой; трек автора похода принимается
   * сразу. Файл проверяем по содержимому (`<gpx>` и хотя бы две точки),
   * а не по расширению: расширение присылает клиент.
   */
  async addGpxTrack(
    userId: string,
    tripId: number,
    rawName: string,
    file: Buffer,
  ): Promise<TripTracksDto> {
    const trip = await this.trips.getVisibleTrip(userId, tripId);
    const phase = this.assertTracksAvailable(trip);

    if (phase === 'planned') {
      this.assertOrganizer(
        trip,
        userId,
        'Публиковать треки планируемого похода может только организатор',
      );
    } else {
      await this.assertCanAdd(trip, userId);
    }

    const name = normalizeName(rawName ?? '');

    // 16.12.2026: файл трека читаем не только из GPX, но и из KML/KMZ.
    // Из KMZ берём только геометрию: фото в походах не используются.
    let parsed;
    try {
      parsed = parseTrackFile(file, rawName ?? '');
    } catch (error) {
      throw new BadRequestException(
        error instanceof Error ? error.message : 'Не удалось прочитать файл трека',
      );
    }
    const segments = parsed.segments;
    const points = segments.reduce((sum, segment) => sum + segment.length, 0);

    if (points < 2) {
      throw new BadRequestException(
        'В треке не нашлось линии: нужны хотя бы две точки',
      );
    }

    const autoApprove = phase === 'planned' || trip.organizerUserId === userId;

    const inserted = returningRows<{ id: string }>(
      await this.dataSource.query(
        `INSERT INTO trip_tracks
           (trip_id, author_user_id, name, nakarte_url, phase,
            approved_at, approved_by)
         VALUES ($1, $2, $3, $4, $5,
                 CASE WHEN $6::boolean THEN now() END,
                 CASE WHEN $6::boolean THEN $2::uuid END)
         RETURNING id`,
        [trip.id, userId, name, '', phase, autoApprove],
      ),
    );

    const trackId = inserted[0]?.id;

    if (trackId !== undefined) {
      try {
        await this.storage.saveTrackGpx(
          String(trip.id),
          trackId,
          Buffer.from(renderTrackGpx(name, segments)),
        );
        // Обе копии геометрии — файл и PostGIS: без файла трек не
        // скачать, без `geom` его не увидят «Гостевая» и «Тропы».
        await this.saveGeometry(trackId, segments);
      } catch (problem) {
        // Строка без файла и без ссылки бесполезна: убираем её, чтобы
        // человек мог повторить, а не искать «трек-призрак» в списке.
        await this.dataSource.query(
          'DELETE FROM trip_tracks WHERE id = $1 AND trip_id = $2',
          [trackId, trip.id],
        );
        throw problem;
      }
    }

    this.events.emitTracks(String(trip.id), userId);

    return this.build(userId, trip, phase);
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
    const phase = this.assertTracksAvailable(trip);

    // Планируемые треки публикует сам организатор: принимать в них
    // нечего, они уже видны гостям и участникам.
    if (phase === 'planned') {
      throw new ConflictException(
        'Планируемый трек публикует организатор — принимать его не нужно',
      );
    }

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

    // Принятый трек должен быть на карте. Если при добавлении nakarte
    // не ответил и GPX не сохранился — пробуем ещё раз сейчас.
    await this.ensureGpx(String(trip.id), String(trackId), phase);

    this.events.emitTracks(String(trip.id), userId);

    return this.build(userId, trip, phase);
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
    const phase = this.assertTracksAvailable(trip);

    if (phase === 'planned') {
      this.assertOrganizer(
        trip,
        userId,
        'Править треки планируемого похода может только организатор',
      );
    }

    const track = await this.findTrack(trip.id, trackId, phase);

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

    if (sets.length === 0) return this.build(userId, trip, phase);

    await this.dataSource.query(
      `UPDATE trip_tracks
          SET ${sets.join(', ')}
        WHERE id = $1 AND trip_id = $2`,
      values,
    );

    this.events.emitTracks(String(trip.id), userId);

    return this.build(userId, trip, phase);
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
    const phase = this.assertTracksAvailable(trip);

    this.assertOrganizer(trip, userId);

    const removed = returningRows<{ id: string }>(
      await this.dataSource.query(
        `DELETE FROM trip_tracks
          WHERE id = $1 AND trip_id = $2 AND phase = $3
          RETURNING id`,
        [trackId, trip.id, phase],
      ),
    );

    if (removed.length > 0) {
      // Файл больше не нужен. Ошибка уборки не должна отменять удаление
      // строки: карта и список уже без трека, а мусорный GPX доберёт уборка.
      try {
        await this.storage.deleteTrackGpx(String(trip.id), String(trackId));
      } catch {
        // см. комментарий выше
      }

      this.events.emitTracks(String(trip.id), userId);
    }
  }

  // ─── private ───

  /**
   * Скачать сохранённый GPX трека (12.12.2026).
   *
   * Видимость — та же, что у секции: принятый трек видит и гость, свой
   * непринятый — его автор и автор похода. Имя файла латиницей: кириллица
   * в `Content-Disposition` требует RFC 5987, а настоящее имя трека и так
   * подставит клиент при сохранении.
   */
  async readGpx(
    userId: string,
    tripId: number,
    trackId: number,
  ): Promise<{ buffer: Buffer; fileName: string }> {
    const trip = await this.trips.getVisibleTrip(userId, tripId);
    const phase = this.assertTracksAvailable(trip);
    const track = await this.findTrack(trip.id, trackId, phase);

    const isOrganizer = trip.organizerUserId === userId;
    const isAuthor = track.authorUserId === userId;

    if (track.approvedAt === null && !isOrganizer && !isAuthor) {
      throw new NotFoundException('Трек не найден');
    }

    const buffer = await this.storage.readTrackGpx(
      String(trip.id),
      String(trackId),
    );

    if (buffer === null) {
      throw new NotFoundException('GPX трека не сохранён');
    }

    return { buffer, fileName: `track-${trackId}.gpx` };
  }


  private async build(
    userId: string,
    trip: Trip,
    phase: TrackPhase,
  ): Promise<TripTracksDto> {
    const participant = await this.dataSource.manager.findOne(TripParticipant, {
      where: { tripId: trip.id, userId },
    });

    const isOrganizer = trip.organizerUserId === userId;
    const isParticipant =
      participant !== null &&
      participant.status !== 'declined' &&
      participant.status !== 'invited';

    /**
     * Планируемые треки публикует только организатор (14.12.2026):
     * участники их видят и скачивают, но не добавляют. Итоговые — как
     * раньше: добавляет любой активный участник.
     */
    const canAdd =
      phase === 'planned' ? isOrganizer : isOrganizer || isParticipant;

    const rows = await this.loadRows(trip.id, phase);

    const visible = rows.filter((row) => {
      // Планируемые треки публичные: их видят все, кому виден поход.
      if (phase === 'planned') return true;
      if (row.approvedAt !== null) return true;
      if (isOrganizer) return true;

      return isParticipant && row.authorUserId === userId;
    });

    const approved = rows.filter((row) => row.approvedAt !== null);

    /**
     * Геометрия — из PostGIS (18.12.2026, шаг 7). Файл GPX остаётся для
     * скачивания и для старых треков: если `geom` нет, берём её из файла
     * и записываем в базу; файла нет — догоняем из nakarte по ключу.
     * Карта «Гостевой» собирается из `geom`, а не из чтения GPX на показ.
     */
    const geometry = new Map<string, NakartePoint[][]>();
    const hasGpx = new Set<string>();

    await Promise.all(
      rows.map(async (row) => {
        let segments = segmentsFromGeoJson(row.geometry);
        if (segments.length > 0) geometry.set(row.id, segments);

        try {
          const buffer = await this.storage.readTrackGpx(
            String(trip.id),
            row.id,
          );
          if (buffer === null) return;
          hasGpx.add(row.id);

          // Старый трек с файлом, но без `geom`: однажды дозаполняем.
          if (segments.length === 0) {
            const parsed = parseTrackGpx(buffer.toString('utf8'));
            if (parsed.length > 0) {
              segments = parsed;
              geometry.set(row.id, parsed);
              await this.saveGeometry(row.id, parsed).catch(() => undefined);
            }
          }
        } catch {
          // Битый или недоступный файл — тот же запасной путь, что и ниже.
        }
      }),
    );

    /**
     * У старых треков GPX ещё нет (появился 12.12.2026). Догоняем лениво:
     * при первом показе секции читаем ключ и сохраняем файл и `geom`.
     * Ошибка сети не мешает показу — карта просто соберётся по ключам.
     */
    await this.backfillMissingGpx(String(trip.id), approved, geometry);

    /**
     * Если геометрии нет хотя бы у одного принятого трека — собираем
     * прежнюю ссылку по ключам: пусть лучше слой называется «New track»,
     * чем на карте не будет части маршрута.
     */
    const allApprovedHaveGeometry =
      approved.length > 0 &&
      approved.every((row) => geometry.has(row.id));

    const mapUrl = allApprovedHaveGeometry
      ? buildTracksMapUrlFromGeometry(
          approved.map((row) => ({
            name: row.name,
            segments: geometry.get(row.id)!,
            color: movementColor(row.movementType),
          })),
        )
      : buildTracksMapUrl(approved.map((row) => row.nakarteUrl));

    return {
      tripId: String(trip.id),
      phase,
      canAdd,
      canManage: isOrganizer,
      showDownloadHint:
        phase === 'planned' && (isOrganizer || isParticipant),
      mapUrl,
      tracks: visible.map((row) =>
        this.toDto(row, isOrganizer, userId, hasGpx.has(row.id), phase),
      ),
    };
  }

  private toDto(
    row: TrackRow,
    canManage: boolean,
    viewerId: string,
    hasGpx: boolean,
    phase: TrackPhase,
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
      // часть маршрута лучше, чем кто-либо. У планируемого трека автор —
      // организатор, и правит его только он (14.12.2026).
      canEdit:
        canManage || (phase === 'result' && row.authorUserId === viewerId),
      // Геометрия сохранена у нас: можно скачать GPX и рисовать карту.
      hasGpx,
    };
  }

  private async loadRows(
    tripId: string,
    phase: TrackPhase,
  ): Promise<TrackRow[]> {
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
              u.avatar_url     AS "avatarUrl",
              ST_AsGeoJSON(t.geom) AS "geometry"
         FROM trip_tracks t
         JOIN users u ON u.id = t.author_user_id
        WHERE t.trip_id = $1
          AND t.phase = $2
        ORDER BY t.approved_at ASC NULLS LAST, t.created_at ASC, t.id ASC`,
      [tripId, phase],
    )) as TrackRow[];
  }

  private async findTrack(
    tripId: string,
    trackId: number,
    phase: TrackPhase,
  ): Promise<{
    id: string;
    name: string;
    nakarteUrl: string;
    authorUserId: string;
    approvedAt: string | Date | null;
  }> {
    const rows = returningRows<{
      id: string;
      name: string;
      nakarteUrl: string;
      authorUserId: string;
      approvedAt: string | Date | null;
    }>(
      await this.dataSource.query(
        `SELECT id,
                name,
                nakarte_url     AS "nakarteUrl",
                approved_at     AS "approvedAt",
                author_user_id  AS "authorUserId"
           FROM trip_tracks
          WHERE id = $1 AND trip_id = $2 AND phase = $3`,
        [trackId, tripId, phase],
      ),
    );

    if (rows.length === 0) {
      throw new NotFoundException('Трек не найден');
    }

    return rows[0]!;
  }

  /**
   * Дописать GPX трекам, добавленным до 12.12.2026 (или без сети).
   *
   * Читаем ключ один раз при первом показе секции и сохраняем файл. Это
   * делает имена слоёв нашими и для старых треков — без миграции и без
   * ручного переналивания. Ошибка сети не мешает: карта соберётся
   * по ключам, а следующий показ попробует снова.
   */
  private async backfillMissingGpx(
    tripId: string,
    rows: readonly TrackRow[],
    geometry: Map<string, NakartePoint[][]>,
  ): Promise<void> {
    await Promise.all(
      rows.map(async (row) => {
        if (geometry.has(row.id)) return;

        const key = extractTrackKeys(row.nakarteUrl)[0];
        if (key === undefined) return;

        try {
          if ((await this.storage.readTrackGpx(tripId, row.id)) !== null) {
            return;
          }

          const tracks = await this.nakarteTracks.resolveGeometry(key);
          if (tracks === null || tracks.length !== 1) return;

          const parsed = tracks[0]!;
          if (parsed.segments.length === 0) return;

          await this.storage.saveTrackGpx(
            tripId,
            row.id,
            Buffer.from(renderTrackGpx(row.name, parsed.segments)),
          );
          await this.saveGeometry(row.id, parsed.segments);
          geometry.set(row.id, parsed.segments);
        } catch {
          // см. комментарий выше
        }
      }),
    );
  }

  /**
   * Дозаписать GPX, если при добавлении его не было (12.12.2026).
   *
   * Сеть могла не ответить, или трек добавили до появления сохранения.
   * При принятии пробуем ещё раз: принятый трек должен попасть на карту.
   * Повторяемость важнее скорости — файл пишется один раз.
   */
  private async ensureGpx(
    tripId: string,
    trackId: string,
    phase: TrackPhase,
  ): Promise<void> {
    try {
      let buffer = await this.storage.readTrackGpx(tripId, trackId);

      if (buffer === null) {
        const track = await this.findTrack(tripId, Number(trackId), phase);
        const key = extractTrackKeys(track.nakarteUrl)[0];
        if (key === undefined) return;

        const tracks = await this.nakarteTracks.resolveGeometry(key);
        if (tracks === null || tracks.length !== 1) return;

        const parsed = tracks[0]!;
        if (parsed.segments.length === 0) return;

        const gpx = Buffer.from(renderTrackGpx(track.name, parsed.segments));
        await this.storage.saveTrackGpx(tripId, trackId, gpx);
        buffer = gpx;
      }

      // Принятый трек должен быть и в PostGIS: по ней строит карту
      // «Гостевая» и его видит «Поход» в «Тропах».
      const segments = parseTrackGpx(buffer.toString('utf8'));
      if (segments.length > 0) {
        await this.saveGeometry(trackId, segments);
      }
    } catch {
      // Нет сети или файл не записался: трек останется на запасном пути,
      // а имя — в списке и подписи под картой.
    }
  }

  /** Записать сегменты трека в `trip_tracks.geom` (WGS 84, PostGIS). */
  private async saveGeometry(
    trackId: string,
    segments: readonly NakartePoint[][],
  ): Promise<void> {
    const geoJson = segmentsToGeoJson(segments);
    if (geoJson === null) return;

    await this.dataSource.query(
      `UPDATE trip_tracks
          SET geom = ST_SetSRID(ST_GeomFromGeoJSON($2), 4326)
        WHERE id = $1`,
      [trackId, JSON.stringify(geoJson)],
    );
  }

  /**
   * Фаза треков по состоянию похода (14.12.2026).
   *
   * Незавершённый поход показывает планируемые треки, завершённый —
   * итоговые. Отменённому треки не нужны: заказчик 12.12.2026 сказал,
   * что у отменённого похода «альманахи, обложек и треков не нужны,
   * даже по кнопке», поэтому API отвечает 409.
   */
  private assertTracksAvailable(trip: Trip): TrackPhase {
    if (trip.cancelledAt != null) {
      throw new ConflictException(
        'Поход отменён: треки в нём не ведутся',
      );
    }

    return trip.completedAt != null ? 'result' : 'planned';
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
  private assertOrganizer(
    trip: Trip,
    userId: string,
    message = 'Принимать, ставить способ и удалять треки может только автор похода',
  ): void {
    if (trip.organizerUserId === userId) return;

    throw new ForbiddenException(message);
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
  /** `ST_AsGeoJSON(t.geom)`; `null` или `undefined` — геометрии ещё нет. */
  geometry: string | null;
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

import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DataSource } from 'typeorm';

import { StorageService } from '../storage/storage.service';
import { NakarteTrackService } from '../trips/nakarte-track';
import type { NakartePoint } from '../trips/nakarte-track';
import { returningRows } from '../trips/query-rows';
import { parseTrackFile } from '../trips/track-file';
import {
  segmentsFromGeoJson,
  segmentsToGeoJson,
} from '../trips/trip-track-geometry';
import { parseTrackGpx, renderTrackGpx } from '../trips/trip-tracks.gpx';
import {
  buildTracksMapUrl,
  buildTracksMapUrlFromGeometry,
  extractTrackKeys,
  movementColor,
  normalizeTrackUrl,
} from '../trips/trip-tracks.link';
import {
  TRACK_DESCRIPTION_MAX,
  TRACK_MOVEMENT_TYPES,
  TRACK_NAME_MAX,
  type TrackMovementType,
} from '../trips/trip-tracks.types';
import {
  CreateRouteTrackDto,
  RouteTrackDto,
  RouteTracksDto,
  UpdateRouteTrackDto,
} from './dto/route-track.dto';
import { RouteEventsService } from './route-events.service';

/**
 * GPS-треки маршрута (21.12.2026).
 *
 * Механика повторяет треки похода (`TripTracksService`): ссылка nakarte
 * и/или файл GPX/KML/KMZ, геометрия в PostGIS (`route_tracks.geom`),
 * своя копия GPX в хранилище, несколько треков на маршрут, карта
 * собирается из сохранённой геометрии, а ссылка nakarte остаётся
 * запасным путём. Отличия — из решения «статуса у маршрута нет»:
 * трек сразу публичен, фаз и приёмки нет, а менять секцию может только
 * автор маршрута. Смотрящий — любой зарегистрированный пользователь.
 *
 * «Несколько треков в одной ссылке» не принимаем: это старые треки,
 * оставшиеся в nakarte при копировании, и на карте появятся чужие линии.
 * Как и у похода, имя трека и описание не пустые (описание — только
 * токены объектов `[[object:N]]`, `null` — пусто).
 */
@Injectable()
export class RouteTracksService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly storage: StorageService,
    private readonly nakarteTracks: NakarteTrackService,
    private readonly events: RouteEventsService,
  ) {}

  /** Секция «Треки маршрута» для смотрящего: права, карта и список. */
  async getTracks(
    viewerId: string,
    routeId: string | number,
  ): Promise<RouteTracksDto> {
    const id = String(routeId);
    const route = await this.loadRoute(id);

    return this.buildSection(viewerId, id, route.authorUserId);
  }

  /**
   * Добавить трек ссылкой nakarte.
   *
   * Геометрию забираем сразу и сохраняем своим GPX и в PostGIS — как у
   * похода. Если nakarte не ответил, строка всё равно полезна: карта
   * соберётся по ключу из ссылки, а следующий показ секции догонит
   * геометрию.
   */
  async addTrack(
    userId: string,
    routeId: string | number,
    dto: CreateRouteTrackDto,
  ): Promise<RouteTracksDto> {
    const id = String(routeId);
    await this.assertAuthor(id, userId);

    const name = normalizeTrackName(dto.name);
    const nakarteUrl = normalizeTrackUrl(dto.nakarteUrl);
    const movementType = normalizeMovementType(dto.movementType);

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
    const inserted = returningRows<{ id: string }>(
      await this.dataSource.query(
        `INSERT INTO route_tracks
           (route_id, author_user_id, name, nakarte_url, movement_type)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING id`,
        [id, userId, name, nakarteUrl, movementType],
      ),
    );

    const trackId = inserted[0]?.id;
    if (
      trackId !== undefined &&
      geometry !== null &&
      geometry.segments.length > 0
    ) {
      try {
        await this.storage.saveRouteTrackGpx(
          id,
          String(trackId),
          Buffer.from(renderTrackGpx(name, geometry.segments)),
        );
      } catch {
        // Файл не записался — строка всё равно полезна: карта соберётся
        // по запасному пути (`nktl`), а имя останется в списке.
      }
      await this.saveGeometry(String(trackId), geometry.segments).catch(
        () => undefined,
      );
    }

    this.events.emit(id, 'tracks', userId);

    return this.buildSection(userId, id, userId);
  }

  /**
   * Добавить трек файлом GPX/KML/KMZ.
   *
   * Файл проверяем по содержимому, а не по расширению. Нужны хотя бы две
   * точки линии. Строка, файл и геометрия создаются вместе: если файл
   * или геометрия не записались, строку убираем, чтобы не оставить
   * «трек-призрак» без скачивания и карты.
   */
  async addGpxTrack(
    userId: string,
    routeId: string | number,
    rawName: string,
    rawMovementType: string | undefined,
    file: Buffer,
  ): Promise<RouteTracksDto> {
    const id = String(routeId);
    await this.assertAuthor(id, userId);

    const name = normalizeTrackName(rawName);
    const movementType = normalizeMovementType(rawMovementType);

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

    const inserted = returningRows<{ id: string }>(
      await this.dataSource.query(
        `INSERT INTO route_tracks
           (route_id, author_user_id, name, nakarte_url, movement_type)
         VALUES ($1, $2, $3, '', $4)
         RETURNING id`,
        [id, userId, name, movementType],
      ),
    );

    const trackId = inserted[0]?.id;
    if (trackId === undefined) {
      throw new BadRequestException('Трек не создался');
    }

    try {
      await this.storage.saveRouteTrackGpx(
        id,
        String(trackId),
        Buffer.from(renderTrackGpx(name, segments)),
      );
      await this.saveGeometry(String(trackId), segments);
    } catch (problem) {
      await this.dataSource.query(
        'DELETE FROM route_tracks WHERE id = $1 AND route_id = $2',
        [trackId, id],
      );
      await this.storage
        .deleteRouteTrackGpx(id, String(trackId))
        .catch(() => undefined);
      throw problem;
    }

    this.events.emit(id, 'tracks', userId);

    return this.buildSection(userId, id, userId);
  }

  /** Правка трека: имя, способ перемещения и объекты на треке. */
  async updateTrack(
    userId: string,
    routeId: string | number,
    trackId: string | number,
    dto: UpdateRouteTrackDto,
  ): Promise<RouteTracksDto> {
    const id = String(routeId);
    await this.assertAuthor(id, userId);

    const sets: string[] = [];
    const values: unknown[] = [];
    const add = (column: string, value: unknown) => {
      values.push(value);
      sets.push(`${column} = $${values.length}`);
    };

    if (dto.name !== undefined) add('name', normalizeTrackName(dto.name));
    if (dto.movementType !== undefined) {
      add('movement_type', normalizeMovementType(dto.movementType));
    }
    if (dto.description !== undefined) {
      add('description', normalizeTrackDescription(dto.description));
    }

    if (sets.length > 0) {
      const updated = returningRows<{ id: string }>(
        await this.dataSource.query(
          `UPDATE route_tracks
              SET ${sets.join(', ')}
            WHERE id = $${values.length + 1}
              AND route_id = $${values.length + 2}
            RETURNING id`,
          [...values, String(trackId), id],
        ),
      );
      if (updated.length === 0) {
        throw new NotFoundException('Трек не найден');
      }
    } else {
      const rows = (await this.dataSource.query(
        'SELECT 1 FROM route_tracks WHERE id = $1 AND route_id = $2',
        [String(trackId), id],
      )) as unknown[];
      if (rows.length === 0) {
        throw new NotFoundException('Трек не найден');
      }
    }

    this.events.emit(id, 'tracks', userId);

    return this.buildSection(userId, id, userId);
  }

  /**
   * Удалить трек — только автор маршрута, 204 и на повтор.
   *
   * Файл GPX убирается после удаления строки: ошибка файла не отменяет
   * результат, а мусорный файл доберёт уборка.
   */
  async remove(
    userId: string,
    routeId: string | number,
    trackId: string | number,
  ): Promise<void> {
    const id = String(routeId);
    await this.assertAuthor(id, userId);

    const removed = returningRows<{ id: string }>(
      await this.dataSource.query(
        `DELETE FROM route_tracks
          WHERE id = $1 AND route_id = $2
          RETURNING id`,
        [String(trackId), id],
      ),
    );

    if (removed.length > 0) {
      await this.storage
        .deleteRouteTrackGpx(id, String(trackId))
        .catch(() => undefined);
      this.events.emit(id, 'tracks', userId);
    }
  }

  /** Скачать сохранённый GPX трека. Виден всем зарегистрированным. */
  async readGpx(
    routeId: string | number,
    trackId: string | number,
  ): Promise<{ buffer: Buffer; fileName: string }> {
    const id = String(routeId);
    await this.loadRoute(id);

    const buffer = await this.storage.readRouteTrackGpx(id, String(trackId));
    if (buffer === null) {
      throw new NotFoundException('GPX трека не сохранён');
    }

    return { buffer, fileName: `route-${id}-track-${trackId}.gpx` };
  }

  // ─── private ───

  private async loadRoute(routeId: string): Promise<{ authorUserId: string }> {
    const rows = (await this.dataSource.query(
      `SELECT author_user_id AS "authorUserId"
         FROM routes
        WHERE id = $1 AND deleted_at IS NULL`,
      [routeId],
    )) as { authorUserId: string }[];

    if (rows.length === 0) {
      throw new NotFoundException('Маршрут не найден');
    }

    return rows[0]!;
  }

  private async assertAuthor(routeId: string, userId: string): Promise<void> {
    const route = await this.loadRoute(routeId);
    if (route.authorUserId !== userId) {
      throw new ForbiddenException('Треки маршрута меняет только его автор');
    }
  }

  private async buildSection(
    viewerId: string,
    routeId: string,
    authorUserId: string,
  ): Promise<RouteTracksDto> {
    const rows = await this.loadRows(routeId);
    const isAuthor = authorUserId === viewerId;
    const geometry = new Map<string, NakartePoint[][]>();
    const hasGpx = new Set<string>();

    await Promise.all(
      rows.map(async (row) => {
        let segments = segmentsFromGeoJson(row.geometry);
        if (segments.length > 0) geometry.set(row.id, segments);

        try {
          const buffer = await this.storage.readRouteTrackGpx(routeId, row.id);
          if (buffer === null) return;
          hasGpx.add(row.id);

          if (segments.length === 0) {
            const parsed = parseTrackGpx(buffer.toString('utf8'));
            if (parsed.length > 0) {
              segments = parsed;
              geometry.set(row.id, parsed);
              await this.saveGeometry(row.id, parsed).catch(() => undefined);
            }
          }
        } catch {
          // Битый или недоступный файл — остаётся запасной путь по ссылке.
        }
      }),
    );

    await this.backfillMissingGpx(routeId, rows, geometry);

    const allHaveGeometry =
      rows.length > 0 && rows.every((row) => geometry.has(row.id));
    const mapUrl = allHaveGeometry
      ? buildTracksMapUrlFromGeometry(
          rows.map((row) => ({
            name: row.name,
            segments: geometry.get(row.id)!,
            color: movementColor(row.movementType),
          })),
        )
      : buildTracksMapUrl(rows.map((row) => row.nakarteUrl));

    return {
      routeId,
      canAdd: isAuthor,
      canManage: isAuthor,
      mapUrl,
      tracks: rows.map((row) => this.toDto(row, isAuthor, hasGpx.has(row.id))),
    };
  }

  private toDto(
    row: RouteTrackRow,
    canManage: boolean,
    hasGpx: boolean,
  ): RouteTrackDto {
    return {
      id: String(row.id),
      name: row.name,
      nakarteUrl: row.nakarteUrl,
      movementType: row.movementType,
      description: row.description,
      author: {
        id: row.authorUserId,
        displayName: row.displayName ?? 'Неизвестный',
        avatarUrl: row.avatarUrl ?? null,
      },
      createdAt: toIso(row.createdAt),
      canManage,
      hasGpx,
    };
  }

  private async loadRows(routeId: string): Promise<RouteTrackRow[]> {
    return (await this.dataSource.query(
      `SELECT t.id,
              t.name,
              t.nakarte_url    AS "nakarteUrl",
              t.movement_type  AS "movementType",
              t.description,
              t.created_at     AS "createdAt",
              t.author_user_id AS "authorUserId",
              u.display_name   AS "displayName",
              u.avatar_url     AS "avatarUrl",
              ST_AsGeoJSON(t.geom) AS geometry
         FROM route_tracks t
         JOIN users u ON u.id = t.author_user_id
        WHERE t.route_id = $1
        ORDER BY t.created_at ASC, t.id ASC`,
      [routeId],
    )) as RouteTrackRow[];
  }

  /**
   * Догнать геометрию у треков без `geom` и без GPX: читаем ключ nakarte
   * один раз при показе секции. Ошибка сети не мешает показу — карта
   * соберётся по ключам.
   */
  private async backfillMissingGpx(
    routeId: string,
    rows: readonly RouteTrackRow[],
    geometry: Map<string, NakartePoint[][]>,
  ): Promise<void> {
    await Promise.all(
      rows.map(async (row) => {
        if (geometry.has(row.id)) return;

        const key = extractTrackKeys(row.nakarteUrl)[0];
        if (key === undefined) return;

        try {
          if ((await this.storage.readRouteTrackGpx(routeId, row.id)) !== null) {
            return;
          }

          const tracks = await this.nakarteTracks.resolveGeometry(key);
          if (tracks === null || tracks.length !== 1) return;

          const parsed = tracks[0]!;
          if (parsed.segments.length === 0) return;

          await this.storage.saveRouteTrackGpx(
            routeId,
            row.id,
            Buffer.from(renderTrackGpx(row.name, parsed.segments)),
          );
          await this.saveGeometry(row.id, parsed.segments);
          geometry.set(row.id, parsed.segments);
        } catch {
          // Нет сети или файл не записался — запасной путь по ссылке.
        }
      }),
    );
  }

  /** Записать сегменты трека в `route_tracks.geom` (WGS 84, PostGIS). */
  private async saveGeometry(
    trackId: string,
    segments: readonly NakartePoint[][],
  ): Promise<void> {
    const geoJson = segmentsToGeoJson(segments);
    if (geoJson === null) return;

    await this.dataSource.query(
      `UPDATE route_tracks
          SET geom = ST_SetSRID(ST_GeomFromGeoJSON($2), 4326)
        WHERE id = $1`,
      [trackId, JSON.stringify(geoJson)],
    );
  }
}

interface RouteTrackRow {
  id: string;
  name: string;
  nakarteUrl: string;
  movementType: TrackMovementType | null;
  description: string | null;
  createdAt: Date | string;
  authorUserId: string;
  displayName: string | null;
  avatarUrl: string | null;
  geometry: string | null;
}

function normalizeTrackName(raw: string | null | undefined): string {
  const name = (raw ?? '').trim();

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

function normalizeMovementType(
  raw: string | null | undefined,
): TrackMovementType | null {
  if (raw === undefined || raw === null || raw === '') return null;

  if (!(TRACK_MOVEMENT_TYPES as readonly string[]).includes(raw)) {
    throw new BadRequestException(
      'Способ перемещения — пешком, сплав, велосипед, лыжи, внедорожник или другое',
    );
  }

  return raw as TrackMovementType;
}

function normalizeTrackDescription(
  raw: string | null | undefined,
): string | null {
  if (raw === null || raw === undefined) return null;
  if (raw.length > TRACK_DESCRIPTION_MAX) {
    throw new BadRequestException(
      `Объекты — не длиннее ${TRACK_DESCRIPTION_MAX} символов`,
    );
  }

  const text = raw.trim();
  return text === '' ? null : text;
}

function toIso(value: string | Date): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

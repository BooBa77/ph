import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
  PayloadTooLargeException,
} from '@nestjs/common';
import { DataSource, type EntityManager } from 'typeorm';
import sharp from 'sharp';

import {
  MAX_INPUT_PIXELS,
  MAX_UPLOAD_BYTES,
} from '../config/uploads.config';
import { PhotoService } from '../storage/photo.service';
import { StorageService } from '../storage/storage.service';
import type { UserGender } from '../users/gender.types';
import { USER_GROUP, UserGroupsService } from '../users/user-groups.service';
import { ConversationEventsService } from '../trips/conversation-events.service';
import { NotificationsService } from '../trips/notifications.service';
import {
  NakarteTrackService,
  singleTrackPoint,
} from '../trips/nakarte-track';
import { ProjectHistoryEntry } from '../trips/entities/project-history.entity';
import { extractTrackKeys, normalizeTrackUrl } from '../trips/trip-tracks.link';
import { tripVisibleToViewerSql } from '../trips/trip-visibility';
import { parseNakarteLink } from '../trips/nakarte-link';
import { collapseOutAndBack } from '../trips/track-out-and-back';
import {
  isKmzBuffer,
  parseTrackFile,
  buildZip,
  buildKmz,
  type TrackFilePhoto,
} from '../trips/track-file';
import {
  buildElevationProfile,
  type ElevationProfile,
  type TrackElevation,
} from '../trips/track-elevation';
import { TopologyEventsService } from '../topology/topology-events.service';
import { TopologyService } from '../topology/topology.service';
import { adminUserIds } from '../calendar/admin';
import { GeoMessageInputDto } from './dto/geo-message.dto';
import { GeoEventsService } from './geo-events.service';
import { GeoQueryDto } from './dto/geo-query.dto';
import { GeoObjectEditDto } from './dto/geo-object-edit.dto';
import { GeoTrackForkInputDto } from './dto/geo-track-fork.dto';
import { GeoTrackInputDto } from './dto/geo-track.dto';
import {
  findDuplicateOwnLine,
  parseLineGeometry,
  type OwnLineGeometry,
} from './geo-duplicates';
import { renderGeoGpx } from './geo-gpx';
import {
  buildGeoKml,
  renderGeoKml,
  type GeoKmlObject,
} from './geo-kml';
import type { GeoTrackForkArms } from './entities/geo-track-fork.entity';
import type {
  GeoFeatureCollectionDto,
  GeoFeatureDto,
  GeoGeometry,
  GeoGeometryKind,
  GeoMessageDto,
  GeoPhotoDto,
  GeoReviewAssigneeDto,
  GeoReviewDto,
  GeoTrackForkDto,
  GeoTrackForkMapDto,
  GeoTripParticipantDto,
  GeoTypeDto,
} from './geo.types';

/** Предел объектов в одном GPX: больше — предупреждаем и просим сузить окно. */
export const MAX_EXPORT_OBJECTS = 500;

/** Сколько дней даётся топографам на решение по кругу проверки. */
const REVIEW_DAYS = 7;

/** Сколько дней даётся топографам на ответ по запросу удаления. */
const DELETE_REQUEST_DAYS = 7;

/** Порог длины одобренных треков автора, после которого он становится топографом. */
const TOPOGRAPHER_MILESTONE_METERS = 38_000;

/**
 * Порог дизлайков, после которого автору закрываются публикация геообъектов,
 * запись в их чаты и предложение фото (18.12.2026, шаг 6).
 */
const AUTHOR_DISLIKE_LIMIT = 38;

/** Как часто проверять просроченные круги и запросы удаления. */
const REVIEW_SWEEP_MS = 5 * 60 * 1000;

/** Пределы чата трека. */
const GEO_MESSAGE_LIMIT = 200;
const GEO_MESSAGE_MAX_LENGTH = 2000;

/** Код линейного типа «Лыжня»: к нему применяется сезонный фильтр. */
export const SKI_TYPE_CODE = 'ski_track';

/** Линейные типы, которые приходят из других разделов и не создаются треком. */
export const NON_CREATABLE_LINE_TYPES = ['route', 'trip'];

/** Код точки-загадки: её чат шлёт автору уведомление «разгадал». */
export const RIDDLE_TYPE_CODE = 'riddle';

/** Сколько живёт отметка «автор открыл чат» без обновления (мс). */
const CHAT_PRESENCE_MS = 30_000;

/** Сезон «Лыжни»: эта зима, прошлая или без ограничения. */
export type SkiSeason = 'current' | 'previous' | 'all';

/** Границы окна в WGS 84. */
export interface GeoBbox {
  minLon: number;
  minLat: number;
  maxLon: number;
  maxLat: number;
}

interface TypeRow {
  code: string;
  name: string;
  geometry_kind: GeoGeometryKind;
  icon: string;
  color: string;
  sort_order: number;
}

interface FeatureRow {
  id: string;
  name: string;
  description: string | null;
  created_at: Date | string;
  updated_at: Date | string;
  author_user_id: string;
  author_name: string;
  author_avatar_url: string | null;
  type_code: string;
  type_name: string;
  geometry_kind: GeoGeometryKind;
  icon: string;
  color: string;
  sort_order: number;
  geometry: string;
  length_m: string | number | null;
  photo_id: string | null;
  photo_url: string | null;
  approved_at: Date | string | null;
  approved_by_user_id: string | null;
  approved_by_name: string | null;
  approved_by_avatar_url: string | null;
  review_round: number;
  review_due_at: Date | string | null;
}

interface AssignmentRow {
  geo_object_id: string;
  round: number;
  user_id: string;
  display_name: string;
  avatar_url: string | null;
}

/** Строка выборки «Походов» для «Троп» (итоговый трек завершённого похода). */
interface TripFeatureRow {
  track_id: string;
  trip_id: string;
  goal_object_id: string;
  trip_name: string;
  announcement: string | null;
  photo_url: string | null;
  starts_at: Date | string | null;
  ends_at: Date | string | null;
  trip_created_at: Date | string;
  trip_updated_at: Date | string;
  organizer_id: string;
  organizer_name: string;
  organizer_avatar_url: string | null;
  geometry: string;
  length_m: string | number | null;
  type_code: string;
  type_name: string;
  geometry_kind: GeoGeometryKind;
  icon: string;
  color: string;
  sort_order: number;
}

interface TripParticipantRow {
  trip_id: string;
  user_id: string;
  display_name: string;
  avatar_url: string | null;
  is_organizer: boolean;
  is_virtual: boolean;
}

interface Assignee {
  id: string;
  displayName: string;
}

/** Строка выборки развилок для карты (25.12.2026, `GET /geo/forks`). */
interface ForkMapRow {
  id: string;
  trackId: string;
  arms: GeoTrackForkArms;
  lng: number;
  lat: number;
  description: string | null;
  photoUrl: string | null;
  createdAt: Date | string;
}

interface MessageRow {
  id: string;
  body: string;
  kind: 'user' | 'system';
  created_at: Date | string;
  author_id: string;
  author_name: string;
  author_avatar_url: string | null;
  /** Предложение фото, если сообщение его завело (шаг 6). */
  proposal_id?: string | null;
  proposal_photo_url?: string | null;
}

/**
 * Разобрать `bbox=minLon,minLat,maxLon,maxLat`.
 *
 * Ошибки — русскими фразами: это пользовательский параметр карты, а не
 * внутренняя поломка. Антимеридиан не поддерживаем: демо-данные и сам
 * проект — Прибайкалье, где `minLon < maxLon` всегда.
 */
export function parseBbox(raw: string | undefined): GeoBbox {
  if (raw === undefined || raw.trim() === '') {
    throw new BadRequestException(
      'Укажите bbox: minLon,minLat,maxLon,maxLat',
    );
  }

  const parts = raw.split(',').map((part) => Number(part.trim()));
  if (parts.length !== 4 || parts.some((value) => !Number.isFinite(value))) {
    throw new BadRequestException(
      'bbox должен состоять из четырёх чисел: minLon,minLat,maxLon,maxLat',
    );
  }

  const [minLon, minLat, maxLon, maxLat] = parts as [
    number,
    number,
    number,
    number,
  ];

  if (
    minLat < -90 ||
    maxLat > 90 ||
    minLon < -180 ||
    maxLon > 180 ||
    minLon >= maxLon ||
    minLat >= maxLat
  ) {
    throw new BadRequestException('bbox вне допустимых границ или пуст');
  }

  return { minLon, minLat, maxLon, maxLat };
}

/**
 * Разобрать коды типов через запятую (17.12.2026).
 *
 * `undefined` — фильтра нет (все типы). Параметр передан, но пуст
 * (`types=` или только запятые) — выбран ноль типов, то есть не
 * показывать ничего. Раньше пустая строка означала «все»; теперь фронт
 * всегда передаёт `types=`, в том числе пустой, и API обязан различать
 * «фильтр не задан» и «выбрано ноль типов».
 */
export function parseTypeCodes(raw: string | undefined): string[] | null {
  if (raw === undefined) return null;
  const codes = raw
    .split(',')
    .map((code) => code.trim())
    .filter((code) => code.length > 0);
  return [...new Set(codes)];
}

/** Разобрать сезонный фильтр «Лыжни»; без параметра — без ограничения. */
export function parseSkiSeason(raw: string | undefined): SkiSeason {
  const value = (raw ?? '').trim();
  if (value === '') return 'all';
  if (value === 'current' || value === 'previous' || value === 'all') {
    return value;
  }
  throw new BadRequestException('Неизвестный сезон «Лыжни»');
}

/** Дата в Иркутске: Иркутская область живёт в UTC+8 без перевода часов. */
function irkutskYmd(date: Date): { year: number; month: number; day: number } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Irkutsk',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const value = (type: Intl.DateTimeFormatPartTypes): number => {
    const part = parts.find((item) => item.type === type)?.value ?? '0';
    return Number(part);
  };
  return {
    year: value('year'),
    month: value('month'),
    day: value('day'),
  };
}

/**
 * Границы зимнего сезона «Лыжни» (Asia/Irkutsk).
 *
 * Зима — с 8 ноября по 31 мая включительно. «Эта зима» — последняя
 * начавшаяся: в межсезонье 1 июня — 7 ноября это прошедшая зима.
 * Возвращает `null` для «все» — возраст не ограничивается.
 */
export function skiSeasonRange(
  season: SkiSeason,
  now: Date = new Date(),
): { start: Date; end: Date } | null {
  if (season === 'all') return null;
  const { year, month, day } = irkutskYmd(now);
  const currentStartYear =
    month > 11 || (month === 11 && day >= 8) ? year : year - 1;
  const startYear = season === 'current' ? currentStartYear : currentStartYear - 1;
  const start = new Date(`${startYear}-11-08T00:00:00+08:00`);
  const end = new Date(`${startYear + 1}-06-01T00:00:00+08:00`);
  return { start, end };
}

/** Метка `YYYYMMDDHHmm` в Иркутске для автоназвания геообъекта. */
export function formatIrkutskStamp(value: Date | string): string {
  const date = value instanceof Date ? value : new Date(value);
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Irkutsk',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const pick = (type: Intl.DateTimeFormatPartTypes): string =>
    parts.find((item) => item.type === type)?.value ?? '00';
  return (
    `${pick('year')}${pick('month')}${pick('day')}` +
    `${pick('hour')}${pick('minute')}`
  );
}

/** Автоназвание: «<название типа> YYYYMMDDHHmm» по времени создания. */
export function buildAutoName(typeName: string, createdAt: Date | string): string {
  const base = typeName.trim() || 'Трек';
  return `${base} ${formatIrkutskStamp(createdAt)}`.slice(0, 200).trimEnd();
}

/**
 * Разобрать id авторов через запятую (16.12.2026).
 *
 * Пустой список — фильтра нет (все авторы). Не-uuid — понятная ошибка:
 * параметр приходит из URL, а не из формы, и молча терять фильтр нельзя.
 */
export function parseAuthorIds(raw: string | undefined): string[] | null {
  if (raw === undefined) return null;
  const ids = raw
    .split(',')
    .map((id) => id.trim())
    .filter((id) => id.length > 0);
  if (ids.length === 0) return null;
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (ids.some((id) => !uuid.test(id))) {
    throw new BadRequestException('Некорректный id автора в фильтре');
  }
  return [...new Set(ids.map((id) => id.toLowerCase()))];
}

const toIso = (value: Date | string): string =>
  value instanceof Date ? value.toISOString() : new Date(value).toISOString();

/** Метка времени для имён послойного экспорта: `YYYYMMDDHHmm`, одна на пакет. */
function exportStamp(now: Date): string {
  const pad = (value: number): string => String(value).padStart(2, '0');
  return (
    `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}` +
    `${pad(now.getHours())}${pad(now.getMinutes())}`
  );
}

/**
 * Чтение и приёмка гео-слоя «Треки и маршруты» (15.12.2026).
 *
 * Публичное чтение — GeoJSON по bbox и GPX. Трек может создать любой
 * авторизованный человек и до утверждения правит свой трек; проверяют и
 * утверждают его топографы (группа `topographers`). При публикации случайно
 * выбираются до трёх топографов, кроме автора; через неделю без решения круг
 * меняется. Утверждённый трек сразу удалить нельзя: топограф отправляет
 * запрос топографу, который его утвердил, и тот отвечает в течение недели.
 */
@Injectable()
export class GeoService implements OnModuleInit, OnModuleDestroy {
  private sweepTimer: NodeJS.Timeout | null = null;

  /**
   * Кто сейчас держит открытым чат объекта: `objectId -> userId -> до какого
   * времени`. Нужно, чтобы первое сообщение в загадке не показывалось автору,
   * который и так смотрит её чат. Память процесса — как у SSE-каналов;
   * отметка живёт `CHAT_PRESENCE_MS` и продлевается клиентом.
   */
  private readonly chatViewers = new Map<string, Map<string, number>>();

  constructor(
    private readonly dataSource: DataSource,
    private readonly storage: StorageService,
    private readonly photoService: PhotoService,
    private readonly groups: UserGroupsService,
    private readonly notifications: NotificationsService,
    private readonly events: ConversationEventsService,
    private readonly nakarteTracks: NakarteTrackService,
    private readonly geoEvents: GeoEventsService,
    private readonly topology: TopologyService,
    private readonly topologyEvents: TopologyEventsService,
  ) {}

  onModuleInit(): void {
    this.sweepTimer = setInterval(() => {
      void this.sweep().catch(() => undefined);
    }, REVIEW_SWEEP_MS);
    this.sweepTimer.unref?.();
  }

  /** Просроченные круги проверки и запросы удаления — одним проходом таймера. */
  private async sweep(): Promise<void> {
    await this.expireDueReviews().catch(() => 0);
    await this.expireDueDeletionRequests().catch(() => 0);
  }

  onModuleDestroy(): void {
    if (this.sweepTimer !== null) clearInterval(this.sweepTimer);
    this.sweepTimer = null;
  }

  /**
   * Ограничения смотрящего в гео-слое (18.12.2026, шаг 6).
   *
   * Нужны интерфейсу, чтобы закрыть публикацию, запись в чаты и предложение
   * фото после 38 дизлайков. Счётчик накопительный; порог проверяет сервер.
   */
  async getMyStatus(userId: string): Promise<{
    banned: boolean;
    dislikes: number;
  }> {
    const rows = await this.dataSource.query(
      `SELECT count(*)::int AS count
         FROM geo_author_dislikes
        WHERE author_user_id = $1`,
      [userId],
    );
    const dislikes = Number(
      (rows[0] as { count: number | string } | undefined)?.count ?? 0,
    );
    return { banned: dislikes >= AUTHOR_DISLIKE_LIMIT, dislikes };
  }

  /** Справочник типов в порядке показа. */
  async listTypes(): Promise<GeoTypeDto[]> {
    const rows = await this.dataSource.query<TypeRow[]>(`
      SELECT "code", "name", "geometry_kind", "icon", "color", "sort_order"
        FROM "geo_types"
       ORDER BY "sort_order", "code"
    `);

    return rows.map((row) => ({
      code: row.code,
      name: row.name,
      geometryKind: row.geometry_kind,
      icon: row.icon,
      color: row.color,
      sortOrder: row.sort_order,
    }));
  }

  /**
   * Объекты, пересекающие окно, с учётом фильтров типов и авторов.
   *
   * `viewerId` нужен типу «Поход» (18.12.2026, шаг 7): его треки —
   * итоговые треки завершённых походов, и приватный поход показывается
   * только тем, кому виден по правилу `tripVisibleToViewerSql`.
   */
  async listObjects(
    viewerId: string,
    query: GeoQueryDto,
  ): Promise<GeoFeatureCollectionDto> {
    const bbox = parseBbox(query.bbox);
    const typeCodes = parseTypeCodes(query.types);
    const authorIds = parseAuthorIds(query.authors);
    const skiSeason = parseSkiSeason(query.skiSeason);
    const features = await this.selectFeatures(
      bbox,
      typeCodes,
      authorIds,
      skiSeason,
      viewerId,
    );

    return { type: 'FeatureCollection', features };
  }

  /**
   * Развилки треков в окне карты (25.12.2026, `GET /geo/forks`).
   *
   * Развилка — не `geo_objects`, поэтому в GeoJSON объектов её нет, и для
   * карты нужна отдельная выборка. Берём все развилки, чья точка попадает
   * в окно (`ST_Intersects` с `ST_MakeEnvelope`, SRID 4326), без фильтра по
   * утверждению: развилки видны всем ещё до привязки к узлам топологии.
   * Фото — из общего склада `photos` по `photo_id` (тот же приём, что у
   * `geo_objects`); если фото нет или он удалён, `photoUrl` — `null`.
   * Порядок — по `id`, чтобы ответ был стабильным.
   */
  async listForks(query: GeoQueryDto): Promise<GeoTrackForkMapDto[]> {
    const bbox = parseBbox(query.bbox);
    const rows = (await this.dataSource.query(
      `SELECT f.id::text AS id,
              f.track_id::text AS "trackId",
              f.arms,
              ST_X(f.geom)::float8 AS lng,
              ST_Y(f.geom)::float8 AS lat,
              f.description,
              p.url AS "photoUrl",
              f.created_at AS "createdAt"
         FROM geo_track_forks f
         LEFT JOIN photos p ON p.id = f.photo_id
        WHERE ST_Intersects(
                f.geom,
                ST_MakeEnvelope($1, $2, $3, $4, 4326)
              )
        ORDER BY f.id`,
      [bbox.minLon, bbox.minLat, bbox.maxLon, bbox.maxLat],
    )) as ForkMapRow[];

    return rows.map((row) => ({
      id: row.id,
      trackId: row.trackId,
      arms: row.arms,
      lng: Number(row.lng),
      lat: Number(row.lat),
      description: row.description,
      photoUrl: row.photoUrl,
      createdAt: new Date(row.createdAt).toISOString(),
    }));
  }

  /** Один объект по id — для перехода из уведомления на трек. */
  async getObject(id: string): Promise<GeoFeatureDto> {
    if (!/^\d{1,18}$/.test(id)) {
      throw new BadRequestException('Некорректный id трека');
    }

    const features = await this.featuresByWhere(`"g"."id" = $1`, [id]);
    const feature = features[0];
    if (!feature) throw new NotFoundException('Трек не найден');
    return feature;
  }

  /**
   * Один GPX по объектам окна и фильтров.
   *
   * Если объектов больше `MAX_EXPORT_OBJECTS`, отвечаем 413 с понятным
   * текстом: лучше попросить сузить окно, чем отдать файл, который не
   * откроется на телефоне или в навигаторе.
   */
  async exportGpx(viewerId: string, query: GeoQueryDto): Promise<string> {
    const features = await this.selectForExport(viewerId, query);
    return renderGeoGpx(
      features.map((feature) => ({
        name: feature.properties.name,
        description: feature.properties.description,
        typeName: feature.properties.type.name,
        geometry: feature.geometry,
      })),
    );
  }

  /**
   * Один KML по объектам окна и фильтров (16.12.2026).
   *
   * При `withPhotos` в description точек встраиваются их фото data-URI;
   * фото треков (линий) не выгружаются — решение заказчика.
   */
  async exportKml(
    viewerId: string,
    query: GeoQueryDto,
    withPhotos: boolean,
  ): Promise<string> {
    const features = await this.selectForExport(viewerId, query);
    return renderGeoKml(await this.toKmlObjects(features, withPhotos));
  }

  /**
   * Настоящий KMZ по объектам окна (18.12.2026): ZIP с `doc.kml` и
   * отдельными файлами фото точек. Раньше фронт получал KML с data-URI и
   * просто называл его KMZ — теперь архив собирается по-настоящему.
   */
  async exportKmz(
    viewerId: string,
    query: GeoQueryDto,
    withPhotos: boolean,
  ): Promise<Buffer> {
    const features = await this.selectForExport(viewerId, query);
    const objects = await this.toKmlObjects(features, withPhotos);
    const { kml, files } = buildGeoKml(objects, 'files');
    return buildKmz(kml, files);
  }

  /**
   * Послойный экспорт: отдельный файл на каждый непустой тип в одном ZIP.
   *
   * Имя пакета — `ph_YYYYMMDDHHmm.zip`, файлы внутри — с тем же временем:
   * `ph_YYYYMMDDHHmm_<тип>.<gpx|kml|kmz>`. Пустые типы файлов не создают.
   * `kml` оставлен для совместимости; интерфейс с 18.12.2026 просит `kmz`,
   * и каждый файл типа — настоящий KMZ (внутри `doc.kml` и `files/...`).
   * Возвращается ZIP, а не несколько загрузок подряд: браузеры блокируют
   * пачку скачиваний, а один архив — предсказуемо.
   */
  async exportLayered(
    viewerId: string,
    query: GeoQueryDto,
    format: 'gpx' | 'kml' | 'kmz',
    withPhotos: boolean,
  ): Promise<{ filename: string; data: Buffer }> {
    const features = await this.selectForExport(viewerId, query);
    const stamp = exportStamp(new Date());
    const byType = new Map<
      string,
      { sortOrder: number; typeName: string; features: typeof features }
    >();
    for (const feature of features) {
      const type = feature.properties.type;
      const group = byType.get(type.code) ?? {
        sortOrder: type.sortOrder,
        typeName: type.name,
        features: [],
      };
      group.features.push(feature);
      byType.set(type.code, group);
    }

    const files: Array<{ name: string; data: Buffer }> = [];
    for (const [code, group] of [...byType.entries()].sort(
      (left, right) => left[1].sortOrder - right[1].sortOrder,
    )) {
      if (group.features.length === 0) continue;
      let data: Buffer;
      if (format === 'gpx') {
        const content = renderGeoGpx(
          group.features.map((feature) => ({
            name: feature.properties.name,
            description: feature.properties.description,
            typeName: feature.properties.type.name,
            geometry: feature.geometry,
          })),
        );
        data = Buffer.from(content, 'utf8');
      } else {
        const objects = await this.toKmlObjects(group.features, withPhotos);
        if (format === 'kmz') {
          const { kml, files: innerFiles } = buildGeoKml(objects, 'files');
          data = buildKmz(kml, innerFiles);
        } else {
          data = Buffer.from(
            renderGeoKml(objects, 'data-uri'),
            'utf8',
          );
        }
      }
      files.push({
        name: `ph_${stamp}_${code}.${format}`,
        data,
      });
    }

    return { filename: `ph_${stamp}.zip`, data: buildZip(files) };
  }

  /** Выборка для экспорта с общим пределом 500 объектов. */
  private async selectForExport(
    viewerId: string,
    query: GeoQueryDto,
  ): Promise<GeoFeatureDto[]> {
    const bbox = parseBbox(query.bbox);
    const typeCodes = parseTypeCodes(query.types);
    const authorIds = parseAuthorIds(query.authors);
    const skiSeason = parseSkiSeason(query.skiSeason);
    const features = await this.selectFeatures(
      bbox,
      typeCodes,
      authorIds,
      skiSeason,
      viewerId,
    );

    if (features.length > MAX_EXPORT_OBJECTS) {
      throw new PayloadTooLargeException(
        `В видимой области ${features.length} объектов — больше предела ` +
          `${MAX_EXPORT_OBJECTS} для одного экспорта. Приблизьте карту или ` +
          'снимите часть фильтров.',
      );
    }
    return features;
  }

  /** Объекты для KML: фото читаем только у точек и только по просьбе. */
  private async toKmlObjects(
    features: readonly GeoFeatureDto[],
    withPhotos: boolean,
  ): Promise<GeoKmlObject[]> {
    const result: GeoKmlObject[] = [];
    for (const feature of features) {
      const photos: Array<{ mime: string; data: Buffer }> = [];
      if (withPhotos && feature.geometry.type === 'Point') {
        for (const photo of feature.properties.photoItems) {
          const data = await this.storage.readGeoPhoto(photo.url);
          if (data !== null) photos.push({ mime: 'image/webp', data });
        }
      }
      result.push({
        name: feature.properties.name,
        description: feature.properties.description,
        typeName: feature.properties.type.name,
        geometry: feature.geometry,
        photos,
      });
    }
    return result;
  }

  /** Создать трек и сразу опубликовать его. */
  async createTrack(
    userId: string,
    dto: GeoTrackInputDto,
    files: {
      file?: Express.Multer.File[];
      photos?: Express.Multer.File[];
    },
  ): Promise<GeoFeatureDto> {
    await this.assertGeoPublishAllowed(userId);
    const type = await this.assertLineType(dto.typeCode);
    const description = this.normalizeDescriptionForCreate(dto.description);
    const resolved = await this.resolveTrackSource(
      dto.nakarteUrl,
      files.file?.[0],
      dto.sourceFormat,
    );
    const geometry = resolved.geometry;
    const photoFiles = files.photos ?? [];
    const kmzPhoto =
      resolved.source === 'kmz'
        ? this.pickKmzPhoto(resolved.photos, dto.kmzPhoto)
        : null;
    // У объекта ровно одно фото: форма показывает несколько кандидатов,
    // но присылает только выбранное. Несколько файлов сразу — ошибка
    // клиента, иначе было бы неясно, какое из них сохранять.
    if (photoFiles.length + (kmzPhoto ? 1 : 0) > 1) {
      throw new BadRequestException('У объекта может быть только одно фото');
    }
    const photoBuffer = photoFiles[0]
      ? await this.photoService.processFile(photoFiles[0])
      : kmzPhoto
        ? await this.photoService.processFile(this.kmzPhotoFile(kmzPhoto))
        : null;

    const authorName = await this.userName(this.dataSource.manager, userId);
    const savedPhotoUrls: string[] = [];
    let createdId: string | null = null;
    let createdName = '';
    let notified: string[] = [];

    try {
      await this.dataSource.transaction(async (manager) => {
        await this.assertNoDuplicateOwnLine(manager, userId, geometry);

        // Новое фото сохраняем в той же транзакции: при откате строка
        // склада уйдёт вместе с объектом, а файл уберёт catch ниже.
        const savedPhoto = photoBuffer
          ? await this.photoService.saveProcessed(photoBuffer, {
              uploadedBy: userId,
              manager,
            })
          : null;
        if (savedPhoto) savedPhotoUrls.push(savedPhoto.url);

        // Имя формирует сервер по типу и времени создания в Иркутске.
        // Временную пустую строку сразу заменяем после RETURNING created_at,
        // чтобы не зависеть от часов приложения.
        const inserted = await manager.query(
          `INSERT INTO geo_objects
             (type_id, name, geom, description, author_user_id, photo_id,
              elevation_profile, review_round, review_due_at)
           VALUES ($1, '', ST_SetSRID(ST_GeomFromGeoJSON($2), 4326), $3, $4,
                   $5, $6::jsonb, 1, now() + interval '7 days')
           RETURNING id, created_at`,
          [
            type.id,
            JSON.stringify(geometry),
            description,
            userId,
            savedPhoto?.id ?? null,
            resolved.elevationProfile === null
              ? null
              : JSON.stringify(resolved.elevationProfile),
          ],
        );
        createdId = String(inserted[0].id);
        createdName = buildAutoName(type.name, inserted[0].created_at);
        await manager.query(
          `UPDATE geo_objects SET name = $2, name_is_auto = true WHERE id = $1`,
          [createdId, createdName],
        );

        const assignees = await this.pickAssignees(manager, userId);
        for (const assignee of assignees) {
          await manager.query(
            `INSERT INTO geo_review_assignments (geo_object_id, round, user_id)
             VALUES ($1, 1, $2)`,
            [createdId, assignee.id],
          );
        }

        await this.writeHistory(manager, {
          event: 'geo_track_created',
          actorUserId: userId,
          actorName: authorName,
          geoObjectId: createdId,
          geoObjectName: createdName,
          details: {
            typeCode: type.code,
            source: resolved.source,
          },
        });
        await this.writeReviewAssigned(
          manager,
          createdId,
          createdName,
          userId,
          authorName,
          1,
          assignees,
        );

        if (assignees.length > 0) {
          notified = await this.notifications.notifyGeoReview(manager, {
            geoObjectId: createdId,
            round: 1,
            trackName: createdName,
            authorUserId: userId,
            authorName,
            recipientIds: assignees.map((assignee) => assignee.id),
          });
        }
      });
    } catch (error) {
      for (const url of savedPhotoUrls) {
        await this.photoService.deleteByUrl(url).catch(() => undefined);
      }
      throw error;
    }

    if (notified.length > 0) this.events.emitNotifications(notified);
    return this.getObject(createdId!);
  }

  /**
   * Создать точку (18.12.2026): только из KMZ/KML или ссылки nakarte.
   *
   * Клик по карте точку не ставит — заказчик просил импорт. Геометрию,
   * название и описание точки из файла переносит клиент (на сервер едет
   * сгенерированный KML с одной точкой и описание), а тело запроса проверяет
   * сервер: ровно одна точка, тип точечный, координаты не совпадают полностью
   * ни с одной существующей точкой. Проверка, чат и фото — как у линий.
   */
  async createPoint(
    userId: string,
    dto: GeoTrackInputDto,
    files: {
      file?: Express.Multer.File[];
      photos?: Express.Multer.File[];
    },
  ): Promise<GeoFeatureDto> {
    await this.assertGeoPublishAllowed(userId);
    const type = await this.assertPointType(dto.typeCode);
    const description = this.normalizeDescriptionForCreate(dto.description);
    const resolved = await this.resolvePointSource(
      dto.nakarteUrl,
      files.file?.[0],
      dto.sourceFormat,
    );
    const geometry = resolved.geometry;
    const photoFiles = files.photos ?? [];
    const kmzPhoto =
      resolved.source === 'kmz'
        ? this.pickKmzPhoto(resolved.photos, dto.kmzPhoto)
        : null;
    if (photoFiles.length + (kmzPhoto ? 1 : 0) > 1) {
      throw new BadRequestException('У объекта может быть только одно фото');
    }
    const photoBuffer = photoFiles[0]
      ? await this.photoService.processFile(photoFiles[0])
      : kmzPhoto
        ? await this.photoService.processFile(this.kmzPhotoFile(kmzPhoto))
        : null;

    const authorName = await this.userName(this.dataSource.manager, userId);
    const savedPhotoUrls: string[] = [];
    let createdId: string | null = null;
    let createdName = '';
    let notified: string[] = [];
    const trackId = (dto.trackId ?? '').trim();

    try {
      await this.dataSource.transaction(async (manager) => {
        await this.assertNoDuplicatePoint(manager, geometry.coordinates);
        if (trackId !== '') {
          await this.assertOwnLineTrack(manager, userId, trackId);
        }

        const savedPhoto = photoBuffer
          ? await this.photoService.saveProcessed(photoBuffer, {
              uploadedBy: userId,
              manager,
            })
          : null;
        if (savedPhoto) savedPhotoUrls.push(savedPhoto.url);

        const inserted = await manager.query(
          `INSERT INTO geo_objects
             (type_id, name, geom, description, author_user_id, photo_id,
              elevation_profile, track_id, review_round, review_due_at)
           VALUES ($1, '', ST_SetSRID(ST_GeomFromGeoJSON($2), 4326), $3, $4,
                   $5, $6::jsonb, $7, 1, now() + interval '7 days')
           RETURNING id, created_at`,
          [
            type.id,
            JSON.stringify(geometry),
            description,
            userId,
            savedPhoto?.id ?? null,
            resolved.elevationProfile === null
              ? null
              : JSON.stringify(resolved.elevationProfile),
            trackId === '' ? null : trackId,
          ],
        );
        createdId = String(inserted[0].id);
        createdName = buildAutoName(type.name, inserted[0].created_at);
        await manager.query(
          `UPDATE geo_objects SET name = $2, name_is_auto = true WHERE id = $1`,
          [createdId, createdName],
        );

        const assignees = await this.pickAssignees(manager, userId);
        for (const assignee of assignees) {
          await manager.query(
            `INSERT INTO geo_review_assignments (geo_object_id, round, user_id)
             VALUES ($1, 1, $2)`,
            [createdId, assignee.id],
          );
        }

        await this.writeHistory(manager, {
          event: 'geo_point_created',
          actorUserId: userId,
          actorName: authorName,
          geoObjectId: createdId,
          geoObjectName: createdName,
          details: {
            typeCode: type.code,
            source: resolved.source,
          },
        });
        await this.writeReviewAssigned(
          manager,
          createdId,
          createdName,
          userId,
          authorName,
          1,
          assignees,
        );

        if (assignees.length > 0) {
          notified = await this.notifications.notifyGeoReview(manager, {
            geoObjectId: createdId,
            round: 1,
            trackName: createdName,
            authorUserId: userId,
            authorName,
            recipientIds: assignees.map((assignee) => assignee.id),
          });
        }
      });
    } catch (error) {
      for (const url of savedPhotoUrls) {
        await this.photoService.deleteByUrl(url).catch(() => undefined);
      }
      throw error;
    }

    if (notified.length > 0) this.events.emitNotifications(notified);
    return this.getObject(createdId!);
  }

  /**
   * Создать развилку на линейном треке (25.12.2026, миграция 153).
   *
   * Развилка — не `geo_objects`, а запись `geo_track_forks`: её публикует
   * форма «Новый трек» вместе с треком. Геометрию точки клиент присылает
   * сгенерированным KML (как для точки), описание и одно фото — из точки
   * трека; свои фото для развилки не загружаются. Добавлять развилку может
   * только автор трека, трек должен быть линейным.
   */
  async createFork(
    userId: string,
    trackId: string,
    dto: GeoTrackForkInputDto,
    files: {
      file?: Express.Multer.File[];
      photos?: Express.Multer.File[];
    },
  ): Promise<GeoTrackForkDto> {
    await this.assertGeoPublishAllowed(userId);
    const description = this.normalizeDescriptionForCreate(dto.description);
    const resolved = await this.resolvePointSource(
      dto.nakarteUrl,
      files.file?.[0],
      dto.sourceFormat,
    );
    const geometry = resolved.geometry;
    const photoFiles = files.photos ?? [];
    if (photoFiles.length > 1) {
      throw new BadRequestException('У развилки может быть только одно фото');
    }
    const photoBuffer = photoFiles[0]
      ? await this.photoService.processFile(photoFiles[0])
      : null;

    const savedPhotoUrls: string[] = [];
    let created: GeoTrackForkDto | null = null;
    let topologyChanged = false;
    try {
      await this.dataSource.transaction(async (manager) => {
        const track = await this.assertOwnLineTrack(manager, userId, trackId);

        const savedPhoto = photoBuffer
          ? await this.photoService.saveProcessed(photoBuffer, {
              uploadedBy: userId,
              manager,
            })
          : null;
        if (savedPhoto) savedPhotoUrls.push(savedPhoto.url);

        const rows = (await manager.query(
          `INSERT INTO geo_track_forks
             (track_id, geom, arms, altitude_m, description, photo_id)
           VALUES ($1, ST_SetSRID(ST_GeomFromGeoJSON($2), 4326), $3, $4, $5, $6)
           RETURNING id::text AS id, track_id::text AS "trackId", arms,
                     description, created_at AS "createdAt"`,
          [
            trackId,
            JSON.stringify(geometry),
            dto.arms,
            null,
            description,
            savedPhoto?.id ?? null,
          ],
        )) as Array<{
          id: string;
          trackId: string;
          arms: 3 | 4 | 5 | 6;
          description: string | null;
          createdAt: string | Date;
        }>;
        const row = rows[0]!;
        created = {
          id: row.id,
          trackId: row.trackId,
          arms: row.arms,
          description: row.description,
          photoUrl: savedPhoto?.url ?? null,
          createdAt: new Date(row.createdAt).toISOString(),
        };
        // Развилка на уже принятом треке должна сразу попасть в граф:
        // пересобираем его в той же транзакции, чтобы узел получил fork_id,
        // а развилка — высоту по профилю трека (25.12.2026).
        if (track.approvedAt !== null) {
          await this.topology.rebuild(manager);
          topologyChanged = true;
        }
      });
    } catch (error) {
      for (const url of savedPhotoUrls) {
        await this.photoService.deleteByUrl(url).catch(() => undefined);
      }
      throw error;
    }

    if (topologyChanged) this.topologyEvents.emitGraphChanged(userId);
    return created!;
  }

  /**
   * Правка объекта (16.12.2026; точки — 19.12.2026).
   *
   * Автор правит свой трек или точку только до утверждения и может менять
   * всё, включая геометрию. Топограф может править утверждённый объект —
   * только семантику: название, тип, описание и фото. Геометрия
   * утверждённого неизменна, GPX/KML/nakarte не принимаются. Автор после
   * утверждения по-прежнему не редактирует. Каждая правка топографом
   * пишется в project_history и системным сообщением в чат — по одному на
   * поле.
   */
  async updateTrack(
    userId: string,
    id: string,
    dto: GeoTrackInputDto,
    files: {
      file?: Express.Multer.File[];
      photos?: Express.Multer.File[];
    },
  ): Promise<GeoFeatureDto> {
    if (!/^\d{1,18}$/.test(id)) {
      throw new BadRequestException('Некорректный id трека');
    }

    const currentRows = await this.dataSource.query<
      Array<{
        id: string;
        name: string;
        description: string | null;
        author_user_id: string;
        approved_at: Date | null;
        review_round: number;
        type_id: string;
        geometry_kind: GeoGeometryKind;
        type_name: string;
        created_at: Date | string;
        name_is_auto: boolean;
        photo_id: string | null;
        photo_url: string | null;
      }>
    >(
      `SELECT g.id, g.name, g.description, g.author_user_id, g.approved_at,
              g.review_round, g.type_id, t.geometry_kind, t.name AS type_name,
              g.created_at, g.name_is_auto,
              g.photo_id::text AS photo_id, p.url AS photo_url
         FROM geo_objects g
         JOIN geo_types t ON t.id = g.type_id
         LEFT JOIN photos p ON p.id = g.photo_id
        WHERE g.id = $1`,
      [id],
    );
    const current = currentRows[0];
    if (!current) throw new NotFoundException('Трек не найден');
    const isPoint = current.geometry_kind === 'point';

    let semanticOnly = false;
    if (current.author_user_id === userId) {
      if (current.approved_at !== null) {
        throw new ConflictException('Утверждённый трек редактировать нельзя');
      }
      if (current.review_round <= 0) {
        throw new ConflictException('Трек не находится на проверке');
      }
    } else {
      await this.assertGroup(
        userId,
        USER_GROUP.topographers,
        'Это не ваш трек',
      );
      if (current.approved_at === null) {
        throw new ForbiddenException('Это не ваш трек');
      }
      semanticOnly = true;
    }

    const hasGeometryInput =
      (dto.nakarteUrl ?? '').trim() !== '' || files.file?.[0] !== undefined;
    if (semanticOnly && hasGeometryInput) {
      throw new BadRequestException(
        'Геометрия утверждённого трека не меняется: правьте название, тип, описание и фото',
      );
    }

    const type =
      dto.typeCode !== undefined
        ? isPoint
          ? await this.assertPointType(dto.typeCode)
          : await this.assertLineType(dto.typeCode)
        : await this.typeById(String(current.type_id));
    const typeChanged = type.id !== String(current.type_id);
    // Имя вручную не вводится и не меняется. У объекта с автоименем при
    // смене типа пересобираем его с новым названием типа и тем же временем
    // исходного создания; старые ручные имена не трогаем.
    const name =
      typeChanged && current.name_is_auto
        ? buildAutoName(type.name, current.created_at)
        : current.name;
    const description =
      dto.description !== undefined
        ? this.normalizeDescriptionForCreate(dto.description)
        : current.description;

    let geometry: GeoGeometry | null = null;
    let elevationProfile: ElevationProfile | null = null;
    if (!semanticOnly && hasGeometryInput) {
      const resolved = isPoint
        ? await this.resolvePointSource(
            dto.nakarteUrl,
            files.file?.[0],
            dto.sourceFormat,
          )
        : await this.resolveTrackSource(
            dto.nakarteUrl,
            files.file?.[0],
            dto.sourceFormat,
          );
      geometry = resolved.geometry;
      elevationProfile = resolved.elevationProfile;
    }

    const removePhotoIds = this.parsePhotoIds(dto.removePhotoIds);
    const newPhotoFiles = files.photos ?? [];
    if (newPhotoFiles.length > 1) {
      throw new BadRequestException('У объекта может быть только одно фото');
    }
    const newPhotoBuffer = newPhotoFiles[0]
      ? await this.photoService.processFile(newPhotoFiles[0])
      : null;
    const removeExisting =
      newPhotoBuffer === null &&
      removePhotoIds.length > 0 &&
      current.photo_id !== null &&
      removePhotoIds.includes(current.photo_id);
    if (
      newPhotoBuffer === null &&
      removePhotoIds.length > 0 &&
      !removeExisting
    ) {
      throw new BadRequestException('Фото не найдено у трека');
    }

    const actorName = await this.userName(this.dataSource.manager, userId);
    const actorGender = await this.userGender(this.dataSource.manager, userId);
    const editVerb = actorGender === 'f' ? 'изменила' : 'изменил';
    const removedPhotoUrls: string[] = [];
    const savedPhotoUrls: string[] = [];
    let notified: string[] = [];
    let chatChanged = false;
    let topologyChanged = false;

    try {
      await this.dataSource.transaction(async (manager) => {
        const locked = await manager.query(
          `SELECT id, approved_at, author_user_id FROM geo_objects WHERE id = $1 FOR UPDATE`,
          [id],
        );
        if (locked.length === 0) throw new NotFoundException('Трек не найден');
        if (locked[0].approved_at !== null && !semanticOnly) {
          throw new ConflictException('Утверждённый трек редактировать нельзя');
        }
        if (locked[0].author_user_id !== userId && !semanticOnly) {
          throw new ForbiddenException('Это не ваш трек');
        }

        if (geometry !== null) {
          if (geometry.type === 'Point') {
            await this.assertNoDuplicatePoint(manager, geometry.coordinates, id);
          } else {
            await this.assertNoDuplicateOwnLine(manager, userId, geometry, id);
          }
        }

        // Фото одно: новое заменяет старое, снятие убирает его, а без
        // входа поле не меняется. Старую строку склада и файл удаляем
        // уже после коммита, чтобы откат не оставил объект без фото.
        const oldPhotoUrl = current.photo_url;
        let nextPhotoId: string | null | undefined = undefined;
        if (newPhotoBuffer !== null) {
          const saved = await this.photoService.saveProcessed(newPhotoBuffer, {
            uploadedBy: userId,
            manager,
          });
          savedPhotoUrls.push(saved.url);
          nextPhotoId = saved.id;
          if (oldPhotoUrl) removedPhotoUrls.push(oldPhotoUrl);
        } else if (removeExisting) {
          nextPhotoId = null;
          if (oldPhotoUrl) removedPhotoUrls.push(oldPhotoUrl);
        }

        const fields: string[] = [
          `"name" = $2`,
          `"type_id" = $3`,
          `"description" = $4`,
          `"updated_at" = now()`,
        ];
        const params: unknown[] = [id, name, type.id, description];
        if (geometry !== null) {
          params.push(JSON.stringify(geometry));
          fields.push(`"geom" = ST_SetSRID(ST_GeomFromGeoJSON($${params.length}), 4326)`);
          // Профиль меняется вместе с геометрией: новая геометрия без высот
          // обнуляет старый профиль в SQL NULL, а не оставляет его от старой.
          params.push(
            elevationProfile === null ? null : JSON.stringify(elevationProfile),
          );
          fields.push(`"elevation_profile" = $${params.length}::jsonb`);
        }
        if (nextPhotoId !== undefined) {
          params.push(nextPhotoId);
          fields.push(`"photo_id" = $${params.length}`);
        }
        await manager.query(
          `UPDATE geo_objects SET ${fields.join(', ')} WHERE id = $1`,
          params,
        );

        // У утверждённого линейного объекта геометрия не меняется, но
        // топограф может сменить тип — это меняет сеть/тип рёбер графа.
        if (!isPoint && locked[0].approved_at !== null && typeChanged) {
          await this.topology.rebuild(manager);
          topologyChanged = true;
        }

        const changedFields: string[] = [];
        if (name !== current.name) changedFields.push('name');
        if (type.id !== String(current.type_id)) changedFields.push('type');
        if ((description ?? null) !== (current.description ?? null)) {
          changedFields.push('description');
        }
        if (removeExisting) changedFields.push('photosRemoved');
        if (newPhotoBuffer !== null) changedFields.push('photosAdded');

        if (name !== current.name) {
          notified = await this.notifications.renameGeoNotifications(
            manager,
            id,
            current.name,
            name,
          );
        }

        if (semanticOnly) {
          const lines: string[] = [];
          if (changedFields.includes('type')) {
            lines.push(`${editVerb} тип на '${type.name}'`);
          } else if (changedFields.includes('name')) {
            lines.push(`${editVerb} название на '${name}'`);
          }
          if (changedFields.includes('description')) {
            lines.push(`${editVerb} описание на '${description ?? ''}'`);
          }
          if (
            changedFields.includes('photosRemoved') ||
            changedFields.includes('photosAdded')
          ) {
            lines.push(`${editVerb} фото`);
          }
          for (const body of lines) {
            await manager.query(
              `INSERT INTO geo_object_messages
                 (geo_object_id, author_user_id, body, kind)
               VALUES ($1, $2, $3, 'system')`,
              [id, userId, body],
            );
            chatChanged = true;
          }
        }

        await this.writeHistory(manager, {
          event: 'geo_track_updated',
          actorUserId: userId,
          actorName,
          geoObjectId: id,
          geoObjectName: name,
          details: {
            geometryChanged: geometry !== null,
            photosAdded: newPhotoBuffer !== null ? 1 : 0,
            photosRemoved:
              oldPhotoUrl !== null && (newPhotoBuffer !== null || removeExisting)
                ? 1
                : 0,
            changedFields,
            editedBy: semanticOnly ? 'topographer' : 'author',
          },
        });
      });
    } catch (error) {
      for (const url of savedPhotoUrls) {
        await this.photoService.deleteByUrl(url).catch(() => undefined);
      }
      throw error;
    }

    for (const url of removedPhotoUrls) {
      await this.photoService.deleteByUrl(url).catch(() => undefined);
    }

    if (notified.length > 0) this.events.emitNotifications(notified);
    this.geoEvents.emitObjectChanged(id, userId);
    if (chatChanged) this.geoEvents.emitChatChanged(id, userId);
    // Граф пересобирался внутри транзакции; сигнал уходит только после
    // коммита, чтобы клиент не перечитал старые узлы и рёбра.
    if (topologyChanged) this.topologyEvents.emitGraphChanged(userId);
    return this.getObject(id);
  }


  /** Утвердить трек: любой один назначенный топограф. */
  async approveTrack(userId: string, id: string): Promise<GeoFeatureDto> {
    await this.assertGroup(
      userId,
      USER_GROUP.topographers,
      'Утверждать треки может только топограф',
    );

    if (!/^\d{1,18}$/.test(id)) {
      throw new BadRequestException('Некорректный id трека');
    }

    const actorName = await this.userName(this.dataSource.manager, userId);
    let notified: string[] = [];
    let approved = false;
    let topologyChanged = false;

    await this.dataSource.transaction(async (manager) => {
      const rows = await manager.query(
        `SELECT g.id, g.name, g.author_user_id, g.approved_at,
                g.review_round, t.geometry_kind
           FROM geo_objects g
           JOIN geo_types t ON t.id = g.type_id
          WHERE g.id = $1
          FOR UPDATE OF g`,
        [id],
      );
      const row = rows[0] as
        | {
            id: string;
            name: string;
            author_user_id: string;
            approved_at: Date | null;
            review_round: number;
            geometry_kind: GeoGeometryKind;
          }
        | undefined;
      if (!row) throw new NotFoundException('Трек не найден');
      if (row.review_round <= 0) {
        throw new ConflictException('Трек не находится на проверке');
      }
      if (row.approved_at !== null) return;

      await manager.query(
        `UPDATE geo_objects
            SET approved_at = now(),
                approved_by_user_id = $2,
                review_due_at = NULL
          WHERE id = $1`,
        [id, userId],
      );
      approved = true;
      // Принятый линейный трек сразу попадает в граф «Троп»; точки в
      // топологию не входят. Пересборка в той же транзакции, что и
      // утверждение: граф не может разойтись с approved_at.
      if (row.geometry_kind === 'line') {
        await this.topology.rebuild(manager);
        topologyChanged = true;
      }

      const dropped = await this.notifications.dropGeoTopographerCards(
        manager,
        id,
      );
      const authorRecipients = await this.notifications.notifyGeoApproved(
        manager,
        {
          geoObjectId: id,
          trackName: row.name,
          authorUserId: row.author_user_id,
          actorUserId: userId,
          actorName,
        },
      );
      const promotedRecipients = await this.maybePromoteTopographer(
        manager,
        row.author_user_id,
        id,
        row.name,
      );
      await this.writeHistory(manager, {
        event: 'geo_track_approved',
        actorUserId: userId,
        actorName,
        geoObjectId: id,
        geoObjectName: row.name,
        details: {
          round: row.review_round,
          topographerId: userId,
          topographerName: actorName,
        },
      });

      notified = [
        ...new Set([...dropped, ...authorRecipients, ...promotedRecipients]),
      ];
    });

    if (notified.length > 0) this.events.emitNotifications(notified);
    // Автор с открытой карточкой должен сразу увидеть утверждение:
    // по этому кадру пропадает «Редактировать» и закрывается открытая
    // форма правки (19.12.2026).
    if (approved) this.geoEvents.emitObjectChanged(id, userId);
    if (topologyChanged) this.topologyEvents.emitGraphChanged(userId);
    return this.getObject(id);
  }

  /**
   * Отклонить трек на проверке и удалить его везде.
   *
   * Это путь только для ещё не утверждённого трека: утверждённый удаляется
   * по запросу трём случайным топографам (`requestDeletion`). Автор получает
   * уведомление; история проекта остаётся с названием трека.
   */
  async rejectTrack(
    userId: string,
    id: string,
    verdict: 'adequate' | 'scoundrel',
  ): Promise<void> {
    await this.assertGroup(
      userId,
      USER_GROUP.topographers,
      'Отклонять треки может только топограф',
    );

    if (!/^\d{1,18}$/.test(id)) {
      throw new BadRequestException('Некорректный id трека');
    }

    const actorName = await this.userName(this.dataSource.manager, userId);
    const photoUrls: string[] = [];
    let notified: string[] = [];
    // Сюда попадают id всех удалённых объектов: сам трек и, при 38-м
    // дизлайке, остальные неподтверждённые объекты автора (20.12.2026).
    const removedIds: string[] = [];

    await this.dataSource.transaction(async (manager) => {
      const rows = await manager.query(
        `SELECT g.id, g.name, g.author_user_id, g.review_round, g.approved_at,
                t.geometry_kind
           FROM geo_objects g
           JOIN geo_types t ON t.id = g.type_id
          WHERE g.id = $1
          FOR UPDATE OF g`,
        [id],
      );
      const row = rows[0] as
        | {
            id: string;
            name: string;
            author_user_id: string;
            review_round: number;
            approved_at: Date | null;
            geometry_kind: GeoGeometryKind;
          }
        | undefined;
      if (!row) throw new NotFoundException('Трек не найден');
      if (row.approved_at !== null) {
        throw new ConflictException(
          'Утверждённый объект удаляется только запросом топографа',
        );
      }

      const photos = await manager.query(
        `SELECT p.url
           FROM geo_objects g
           JOIN photos p ON p.id = g.photo_id
          WHERE g.id = $1`,
        [id],
      );
      photoUrls.push(...(photos as Array<{ url: string }>).map((p) => p.url));
      // Предложенные фото этого объекта тоже уйдут вместе с ним.
      photoUrls.push(...(await this.proposalPhotoUrls(manager, [id])));
      photoUrls.push(...(await this.forkPhotoUrls(manager, [id])));

      const dropped = await this.notifications.dropGeoTopographerCards(
        manager,
        id,
      );
      const authorRecipients = await this.notifications.notifyGeoRejected(
        manager,
        {
          geoObjectId: id,
          trackName: row.name,
          authorUserId: row.author_user_id,
          actorUserId: userId,
          actorName,
        },
      );

      await this.writeHistory(manager, {
        event: 'geo_track_rejected',
        actorUserId: userId,
        actorName,
        geoObjectId: id,
        geoObjectName: row.name,
        details: {
          geoObjectId: id,
          round: row.review_round,
          approved: row.approved_at !== null,
          topographerId: userId,
          topographerName: actorName,
          verdict,
        },
      });

      notified = [...new Set([...dropped, ...authorRecipients])];

      if (verdict === 'scoundrel') {
        const inserted = await manager.query(
          `INSERT INTO geo_author_dislikes
             (author_user_id, geo_object_id, topographer_user_id)
           VALUES ($1, $2, $3)
           ON CONFLICT (geo_object_id) DO NOTHING
           RETURNING id`,
          [row.author_user_id, id, userId],
        );
        if (inserted.length > 0) {
          const totals = await manager.query(
            `SELECT count(*)::int AS count
               FROM geo_author_dislikes
              WHERE author_user_id = $1`,
            [row.author_user_id],
          );
          const dislikes = Number(
            (totals[0] as { count: number | string } | undefined)?.count ?? 0,
          );
          await this.writeHistory(manager, {
            event: 'geo_author_disliked',
            actorUserId: userId,
            actorName,
            geoObjectId: id,
            geoObjectName: row.name,
            details: {
              authorUserId: row.author_user_id,
              dislikes,
              verdict,
            },
          });
          if (dislikes === AUTHOR_DISLIKE_LIMIT) {
            notified = [
              ...new Set([
                ...notified,
                ...(await this.applyGeoAuthorBan(
                  manager,
                  row.author_user_id,
                  id,
                  userId,
                  actorName,
                  photoUrls,
                  removedIds,
                )),
              ]),
            ];
          }
        }
      }

      await manager.query('DELETE FROM geo_objects WHERE id = $1', [id]);
      removedIds.unshift(id);
    });

    for (const url of photoUrls) {
      await this.photoService.deleteByUrl(url).catch(() => undefined);
    }
    if (notified.length > 0) this.events.emitNotifications(notified);
    // Удалённый трек должен исчезнуть у всех, кто держит его карточку
    // открытой, в том числе у отвергнувшего топографа (20.12.2026).
    for (const removedId of removedIds) {
      this.geoEvents.emitObjectRemoved(removedId, userId);
    }
  }

  /**
   * Запросить удаление утверждённого объекта (трек или точка).
   *
   * С 18.12.2026 запрос уходит не одному утвердившему, а трём случайным
   * топографам: подтверждения любого одного достаточно. Через неделю без
   * решения ответственных меняют, как у приёмки. Автор получает
   * уведомление о самом запросе. Объект остаётся опубликованным до
   * подтверждения.
   */
  async requestDeletion(userId: string, id: string): Promise<void> {
    await this.assertGroup(
      userId,
      USER_GROUP.topographers,
      'Удалять объекты может только топограф',
    );
    if (!/^\d{1,18}$/.test(id)) {
      throw new BadRequestException('Некорректный id объекта');
    }

    const actorName = await this.userName(this.dataSource.manager, userId);
    let notified: string[] = [];

    await this.dataSource.transaction(async (manager) => {
      const rows = await manager.query(
        `SELECT g.id, g.name, g.author_user_id, g.approved_at
           FROM geo_objects g
          WHERE g.id = $1
          FOR UPDATE OF g`,
        [id],
      );
      const row = rows[0] as
        | {
            id: string;
            name: string;
            author_user_id: string;
            approved_at: Date | null;
          }
        | undefined;
      if (!row) throw new NotFoundException('Объект не найден');
      if (row.approved_at === null) {
        throw new BadRequestException(
          'Объект ещё не утверждён — отклоните его при проверке',
        );
      }

      const pending = await manager.query(
        `SELECT id FROM geo_delete_requests
          WHERE geo_object_id = $1 AND status = 'pending'`,
        [id],
      );
      if (pending.length > 0) {
        throw new ConflictException('Запрос на удаление уже отправлен');
      }

      const assignees = await this.pickTopographers(manager, [
        userId,
        row.author_user_id,
      ]);
      const inserted = await manager.query(
        `INSERT INTO geo_delete_requests
           (geo_object_id, requested_by_user_id, due_at, round)
         VALUES ($1, $2, now() + make_interval(days => $3), 1)
         RETURNING id`,
        [id, userId, DELETE_REQUEST_DAYS],
      );
      const requestId = String(inserted[0].id);
      for (const assignee of assignees) {
        await manager.query(
          `INSERT INTO geo_delete_request_assignments
             (request_id, round, user_id)
           VALUES ($1, 1, $2)`,
          [requestId, assignee.id],
        );
      }

      const dropped = await this.notifications.dropGeoDeleteCards(manager, id);
      const assigneeCards = await this.notifications.notifyGeoDeleteRequest(
        manager,
        {
          geoObjectId: id,
          trackName: row.name,
          requesterUserId: userId,
          requestId,
          recipientIds: assignees.map((assignee) => assignee.id),
        },
      );
      const authorCards = await this.notifications.notifyGeoDeleteRequested(
        manager,
        {
          geoObjectId: id,
          trackName: row.name,
          requesterUserId: userId,
          authorUserId: row.author_user_id,
          requestId,
        },
      );
      await this.writeHistory(manager, {
        event: 'geo_track_delete_requested',
        actorUserId: userId,
        actorName,
        geoObjectId: id,
        geoObjectName: row.name,
        details: {
          geoObjectId: id,
          requestId,
          requesterId: userId,
          requesterName: actorName,
          topographerIds: assignees.map((assignee) => assignee.id),
          topographerNames: assignees.map(
            (assignee) => assignee.displayName,
          ),
          authorId: row.author_user_id,
          dueAt: new Date(
            Date.now() + DELETE_REQUEST_DAYS * 24 * 60 * 60 * 1000,
          ).toISOString(),
        },
      });

      notified = [...new Set([...dropped, ...assigneeCards, ...authorCards])];
    });

    if (notified.length > 0) this.events.emitNotifications(notified);
  }

  /** Подтвердить удаление: отвечает любой топограф текущего круга. */
  async approveDeletion(userId: string, id: string): Promise<void> {
    await this.assertGroup(
      userId,
      USER_GROUP.topographers,
      'Удалять объекты может только топограф',
    );
    if (!/^\d{1,18}$/.test(id)) {
      throw new BadRequestException('Некорректный id объекта');
    }

    const actorName = await this.userName(this.dataSource.manager, userId);
    const photoUrls: string[] = [];
    let notified: string[] = [];
    let topologyChanged = false;

    await this.dataSource.transaction(async (manager) => {
      const rows = await manager.query(
        `SELECT g.id, g.name, g.author_user_id
           FROM geo_objects g
          WHERE g.id = $1
          FOR UPDATE OF g`,
        [id],
      );
      const row = rows[0] as
        | {
            id: string;
            name: string;
            author_user_id: string;
          }
        | undefined;
      if (!row) throw new NotFoundException('Объект не найден');

      const requests = await manager.query(
        `SELECT id, requested_by_user_id, round
           FROM geo_delete_requests
          WHERE geo_object_id = $1 AND status = 'pending'
          FOR UPDATE`,
        [id],
      );
      const request = requests[0] as
        | {
            id: string;
            requested_by_user_id: string;
            round: number;
          }
        | undefined;
      if (!request) {
        throw new NotFoundException('Запрос на удаление не найден');
      }
      const assigned = await manager.query(
        `SELECT 1 FROM geo_delete_request_assignments
          WHERE request_id = $1 AND round = $2 AND user_id = $3`,
        [request.id, request.round, userId],
      );
      if (assigned.length === 0) {
        throw new ForbiddenException(
          'Подтвердить удаление может только назначенный топограф',
        );
      }

      await manager.query(
        `UPDATE geo_delete_requests
            SET status = 'approved', resolved_at = now()
          WHERE id = $1`,
        [request.id],
      );

      const deleted = await this.deleteTrackAndNotify(manager, {
        id,
        name: row.name,
        authorUserId: row.author_user_id,
        actorUserId: userId,
        actorName,
        photoUrls,
        eventDetails: {
          reason: 'request',
          requestId: request.id,
          requesterId: request.requested_by_user_id,
        },
      });
      notified = deleted.recipients;
      topologyChanged = deleted.topologyChanged;
    });

    for (const url of photoUrls) {
      await this.photoService.deleteByUrl(url).catch(() => undefined);
    }
    if (notified.length > 0) this.events.emitNotifications(notified);
    this.geoEvents.emitObjectRemoved(id, userId);
    if (topologyChanged) this.topologyEvents.emitGraphChanged(userId);
  }

  /** Отклонить запрос на удаление: объект остаётся, автор и заявитель знают. */
  async declineDeletion(userId: string, id: string): Promise<void> {
    await this.assertGroup(
      userId,
      USER_GROUP.topographers,
      'Отвечать на запрос может только топограф',
    );
    if (!/^\d{1,18}$/.test(id)) {
      throw new BadRequestException('Некорректный id объекта');
    }

    const actorName = await this.userName(this.dataSource.manager, userId);
    let notified: string[] = [];

    await this.dataSource.transaction(async (manager) => {
      const rows = await manager.query(
        `SELECT g.id, g.name, g.author_user_id
           FROM geo_objects g
          WHERE g.id = $1
          FOR UPDATE OF g`,
        [id],
      );
      const row = rows[0] as
        | { id: string; name: string; author_user_id: string }
        | undefined;
      if (!row) throw new NotFoundException('Объект не найден');

      const requests = await manager.query(
        `SELECT id, requested_by_user_id, round
           FROM geo_delete_requests
          WHERE geo_object_id = $1 AND status = 'pending'
          FOR UPDATE`,
        [id],
      );
      const request = requests[0] as
        | {
            id: string;
            requested_by_user_id: string;
            round: number;
          }
        | undefined;
      if (!request) {
        throw new NotFoundException('Запрос на удаление не найден');
      }
      const assigned = await manager.query(
        `SELECT 1 FROM geo_delete_request_assignments
          WHERE request_id = $1 AND round = $2 AND user_id = $3`,
        [request.id, request.round, userId],
      );
      if (assigned.length === 0) {
        throw new ForbiddenException(
          'Ответить на запрос может только назначенный топограф',
        );
      }

      await manager.query(
        `UPDATE geo_delete_requests
            SET status = 'declined', resolved_at = now()
          WHERE id = $1`,
        [request.id],
      );

      const dropped = await this.notifications.dropGeoDeleteCards(manager, id);
      const cards = await this.notifications.notifyGeoDeleteDeclined(manager, {
        geoObjectId: id,
        trackName: row.name,
        authorUserId: row.author_user_id,
        requesterUserId: request.requested_by_user_id,
        actorUserId: userId,
        requestId: request.id,
      });
      await this.writeHistory(manager, {
        event: 'geo_track_delete_declined',
        actorUserId: userId,
        actorName,
        geoObjectId: id,
        geoObjectName: row.name,
        details: {
          geoObjectId: id,
          requestId: request.id,
          requesterId: request.requested_by_user_id,
          approverId: userId,
          approverName: actorName,
        },
      });

      notified = [...new Set([...dropped, ...cards])];
    });

    if (notified.length > 0) this.events.emitNotifications(notified);
  }

  /**
   * Неделя на ответ прошла — назначаем новый круг ответственных.
   *
   * С 18.12.2026 это как у приёмки: молчание топографов не согласие,
   * запрос остаётся pending, ответственных заменяют трое новых случайных
   * топографов, старые карточки снимаются. Автору и заявителю при замене
   * ничего не отправляем — решение ещё не принято.
   */
  async expireDueDeletionRequests(now = new Date()): Promise<number> {
    const dueRows = await this.dataSource.query<Array<{ id: string }>>(
      `SELECT id
         FROM geo_delete_requests
        WHERE status = 'pending'
          AND due_at <= $1
        ORDER BY id
        LIMIT 100`,
      [now],
    );

    let processed = 0;
    for (const due of dueRows) {
      const notified = await this.dataSource.transaction(async (manager) => {
        const rows = await manager.query(
          `SELECT r.id, r.geo_object_id, r.requested_by_user_id, r.round,
                  g.name, g.author_user_id
             FROM geo_delete_requests r
             JOIN geo_objects g ON g.id = r.geo_object_id
            WHERE r.id = $1
              AND r.status = 'pending'
              AND r.due_at <= $2
            FOR UPDATE OF r`,
          [due.id, now],
        );
        const row = rows[0] as
          | {
              id: string;
              geo_object_id: string;
              requested_by_user_id: string;
              round: number;
              name: string;
              author_user_id: string;
            }
          | undefined;
        if (!row) return [];

        const oldRound = row.round;
        const newRound = oldRound + 1;
        await manager.query(
          `UPDATE geo_delete_requests
              SET round = $2,
                  due_at = now() + make_interval(days => $3)
            WHERE id = $1`,
          [row.id, newRound, DELETE_REQUEST_DAYS],
        );

        const dropped = await this.notifications.dropGeoDeleteCards(
          manager,
          row.geo_object_id,
        );
        const assignees = await this.pickTopographers(manager, [
          row.requested_by_user_id,
          row.author_user_id,
        ]);
        for (const assignee of assignees) {
          await manager.query(
            `INSERT INTO geo_delete_request_assignments
               (request_id, round, user_id)
             VALUES ($1, $2, $3)`,
            [row.id, newRound, assignee.id],
          );
        }

        await this.writeHistory(manager, {
          event: 'geo_track_delete_expired',
          actorUserId: null,
          actorName: 'Система',
          geoObjectId: row.geo_object_id,
          geoObjectName: row.name,
          details: {
            geoObjectId: row.geo_object_id,
            requestId: row.id,
            requesterId: row.requested_by_user_id,
            round: oldRound,
          },
        });
        await this.writeHistory(manager, {
          event: 'geo_delete_assigned',
          actorUserId: null,
          actorName: 'Система',
          geoObjectId: row.geo_object_id,
          geoObjectName: row.name,
          details: {
            geoObjectId: row.geo_object_id,
            requestId: row.id,
            round: newRound,
            topographerIds: assignees.map((assignee) => assignee.id),
            topographerNames: assignees.map(
              (assignee) => assignee.displayName,
            ),
          },
        });

        if (assignees.length === 0) return dropped;
        const fresh = await this.notifications.notifyGeoDeleteRequest(
          manager,
          {
            geoObjectId: row.geo_object_id,
            trackName: row.name,
            requesterUserId: row.requested_by_user_id,
            requestId: row.id,
            recipientIds: assignees.map((assignee) => assignee.id),
          },
        );

        return [...new Set([...dropped, ...fresh])];
      });

      if (notified.length > 0) this.events.emitNotifications(notified);
      processed += 1;
    }

    return processed;
  }

  /**
   * Удалить трек, сообщить автору и убрать карточки проверки/запроса.
   *
   * Используется и подтверждением запроса, и немедленным удалением тем же
   * топографом, который утверждал трек. Возвращает получателей уведомлений
   * и признак пересборки графа: сигнал SSE уходит после коммита снаружи.
   */
  private async deleteTrackAndNotify(
    manager: EntityManager,
    params: {
      id: string;
      name: string;
      authorUserId: string;
      actorUserId: string;
      actorName: string;
      photoUrls: string[];
      eventDetails: Record<string, unknown>;
    },
  ): Promise<{ recipients: string[]; topologyChanged: boolean }> {
    const affected = (await manager.query(
      `SELECT g.approved_at, t.geometry_kind
         FROM geo_objects g
         JOIN geo_types t ON t.id = g.type_id
        WHERE g.id = $1`,
      [params.id],
    )) as Array<{
      approved_at: Date | string | null;
      geometry_kind: GeoGeometryKind;
    }>;
    const photos = await manager.query(
      `SELECT p.url
         FROM geo_objects g
         JOIN photos p ON p.id = g.photo_id
        WHERE g.id = $1`,
      [params.id],
    );
    params.photoUrls.push(
      ...(photos as Array<{ url: string }>).map((photo) => photo.url),
    );
    params.photoUrls.push(...(await this.proposalPhotoUrls(manager, [params.id])));
    params.photoUrls.push(...(await this.forkPhotoUrls(manager, [params.id])));

    const droppedReview = await this.notifications.dropGeoTopographerCards(
      manager,
      params.id,
    );
    const droppedDelete = await this.notifications.dropGeoDeleteCards(
      manager,
      params.id,
    );
    const authorCards = await this.notifications.notifyGeoDeleted(manager, {
      geoObjectId: params.id,
      trackName: params.name,
      authorUserId: params.authorUserId,
      actorUserId: params.actorUserId,
    });
    await this.writeHistory(manager, {
      event: 'geo_track_deleted',
      actorUserId: params.actorUserId,
      actorName: params.actorName,
      geoObjectId: params.id,
      geoObjectName: params.name,
      details: {
        geoObjectId: params.id,
        ...params.eventDetails,
      },
    });
    await manager.query('DELETE FROM geo_objects WHERE id = $1', [params.id]);

    // Утверждённый линейный трек уходит из графа вместе с рёбрами; оставшиеся
    // узлы и степени пересчитываются той же пересборкой.
    const deleted = affected[0];
    const topologyChanged =
      deleted !== undefined &&
      deleted.approved_at !== null &&
      deleted.geometry_kind === 'line';
    if (topologyChanged) {
      await this.topology.rebuild(manager);
    }

    return {
      recipients: [
        ...new Set([...droppedReview, ...droppedDelete, ...authorCards]),
      ],
      topologyChanged,
    };
  }

  /**
   * «Просит обратить внимание» (16.12.2026).
   *
   * Доступно любому авторизованному, кто видит чат. Получатели:
   * - неутверждённый трек — назначенные топографы текущего круга;
   * - утверждённый — новый случайный круг до трёх топографов, кроме автора,
   *   утвердившего и самого просящего; по возможности не из прежних кругов.
   * Повторное нажатие обновляет карточку получателя (dedupKey), а не
   * плодит дубли. Событие пишется в project_history.
   */
  async requestAttention(
    userId: string,
    id: string,
  ): Promise<{ recipients: number }> {
    if (!/^\d{1,18}$/.test(id)) {
      throw new BadRequestException('Некорректный id трека');
    }

    const rows = await this.dataSource.query<
      Array<{
        id: string;
        name: string;
        author_user_id: string;
        approved_at: Date | null;
        approved_by_user_id: string | null;
        review_round: number;
        geometry_kind: GeoGeometryKind;
      }>
    >(
      `SELECT g.id, g.name, g.author_user_id, g.approved_at,
              g.approved_by_user_id, g.review_round, t.geometry_kind
         FROM geo_objects g
         JOIN geo_types t ON t.id = g.type_id
        WHERE g.id = $1`,
      [id],
    );
    const track = rows[0];
    if (!track) throw new NotFoundException('Трек не найден');

    let recipientRows: Array<{ id: string }>;
    if (track.approved_at === null) {
      recipientRows = await this.dataSource.query<Array<{ id: string }>>(
        `SELECT DISTINCT r.user_id::text AS id
           FROM geo_review_assignments r
           JOIN users u ON u.id = r.user_id
          WHERE r.geo_object_id = $1
            AND r.round = $2
            AND u.deleted_at IS NULL
            AND u.id <> $3`,
        [id, track.review_round, userId],
      );
    } else {
      const excluded = [userId, track.author_user_id];
      if (track.approved_by_user_id !== null) {
        excluded.push(track.approved_by_user_id);
      }
      recipientRows = await this.dataSource.query<Array<{ id: string }>>(
        `SELECT u.id::text AS id
           FROM user_group_members m
           JOIN users u ON u.id = m.user_id
          WHERE m.group_code = $1
            AND u.deleted_at IS NULL
            AND u.is_virtual = false
            AND NOT (u.id = ANY($2::uuid[]))
          ORDER BY (u.id IN (
            SELECT r.user_id FROM geo_review_assignments r
             WHERE r.geo_object_id = $3
          )) ASC, random()
          LIMIT 3`,
        [USER_GROUP.topographers, excluded, id],
      );
    }

    const recipientIds = [...new Set(recipientRows.map((row) => row.id))];
    if (recipientIds.length === 0) {
      throw new ConflictException(
        track.approved_at === null
          ? 'У трека нет назначенных топографов — обратить внимание некому'
          : 'Нет топографов, которым можно отправить запрос',
      );
    }

    const actorName = await this.userName(this.dataSource.manager, userId);
    let notified: string[] = [];
    await this.dataSource.transaction(async (manager) => {
      notified = await this.notifications.notifyGeoAttention(manager, {
        geoObjectId: id,
        trackName: track.name,
        requesterUserId: userId,
        requesterName: actorName,
        recipientIds,
      });
      await this.writeHistory(manager, {
        event: 'geo_track_attention',
        actorUserId: userId,
        actorName,
        geoObjectId: id,
        geoObjectName: track.name,
        details: {
          geoObjectId: id,
          approved: track.approved_at !== null,
          round: track.review_round,
          recipientIds,
        },
      });
    });

    if (notified.length > 0) this.events.emitNotifications(notified);
    return { recipients: notified.length };
  }

  /**
   * Закрыть загадку (18.12.2026): «Загадка разгадана» в карточке автора.
   *
   * Автор закрывает загадку в любой момент — согласование Топографов не
   * нужно. Удаляется всё: точка (каскадом чат, назначения и запросы
   * удаления), фото, уведомления по объекту. История проекта остаётся с
   * названием загадки.
   */
  async closeRiddle(userId: string, id: string): Promise<void> {
    if (!/^\d{1,18}$/.test(id)) {
      throw new BadRequestException('Некорректный id загадки');
    }

    const actorName = await this.userName(this.dataSource.manager, userId);
    const photoUrls: string[] = [];
    let notified: string[] = [];

    await this.dataSource.transaction(async (manager) => {
      const rows = await manager.query(
        `SELECT g.id, g.name, g.author_user_id, g.review_round,
                g.approved_at, p.url AS photo_url, t.code AS type_code
           FROM geo_objects g
           JOIN geo_types t ON t.id = g.type_id
           LEFT JOIN photos p ON p.id = g.photo_id
          WHERE g.id = $1
          FOR UPDATE OF g`,
        [id],
      );
      const row = rows[0] as
        | {
            id: string;
            name: string;
            author_user_id: string;
            review_round: number;
            approved_at: Date | null;
            photo_url: string | null;
            type_code: string;
          }
        | undefined;
      if (!row) throw new NotFoundException('Загадка не найдена');
      if (row.type_code !== RIDDLE_TYPE_CODE) {
        throw new BadRequestException('Закрыть можно только загадку');
      }
      if (row.author_user_id !== userId) {
        throw new ForbiddenException('Закрыть загадку может только её автор');
      }

      if (row.photo_url !== null) photoUrls.push(row.photo_url);
      photoUrls.push(...(await this.proposalPhotoUrls(manager, [id])));
      notified = await this.notifications.dropGeoObjectCards(manager, id);
      await this.writeHistory(manager, {
        event: 'geo_riddle_solved',
        actorUserId: userId,
        actorName,
        geoObjectId: id,
        geoObjectName: row.name,
        details: {
          geoObjectId: id,
          round: row.review_round,
          approved: row.approved_at !== null,
        },
      });
      await manager.query('DELETE FROM geo_objects WHERE id = $1', [id]);
      this.chatViewers.delete(id);
    });

    for (const url of photoUrls) {
      await this.deletePhotoWithRetries(url);
    }
    if (notified.length > 0) this.events.emitNotifications(notified);
    this.geoEvents.emitObjectRemoved(id, userId);
  }

  /**
   * Удалить фото с повторами: на Windows файл, который ещё читает браузер
   * (например, карточка загадки только что открылась), может быть занят.
   * Строка склада уже удалена первым вызовом, а файл добьём следующими.
   */
  private async deletePhotoWithRetries(url: string): Promise<void> {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        await this.photoService.deleteByUrl(url);
        return;
      } catch {
        if (attempt === 2) break;
        await new Promise((resolve) =>
          setTimeout(resolve, 150 * (attempt + 1)),
        );
      }
    }

    // Файл всё ещё занят (например, статика ещё отдаёт картинку в браузер).
    // Не держим ответ пользователя: строка склада уже удалена, а файл добьём
    // в фоне — обработчик живёт столько же, сколько процесс бэкенда.
    let attempts = 0;
    const timer = setInterval(() => {
      attempts += 1;
      void this.photoService
        .deleteByUrl(url)
        .then(() => clearInterval(timer))
        .catch(() => {
          if (attempts >= 40) clearInterval(timer);
        });
    }, 500);
    timer.unref?.();
  }

  /**
   * Автор открыл чат объекта и держит его на экране (18.12.2026).
   *
   * Пока загадка открыта у автора, уведомление «разгадал» ему не создаётся,
   * а уже существующее удаляется. Отметка живёт короткое время и продлевается
   * повтором запроса; при закрытии карточки клиент её снимает. В шаге 5
   * присутствие Топографов для подавления уведомлений переедет на SSE, а этот
   * механизм останется запасным для автора загадки.
   */
  async markChatPresence(
    userId: string,
    id: string,
  ): Promise<{ active: boolean }> {
    if (!/^\d{1,18}$/.test(id)) {
      throw new BadRequestException('Некорректный id объекта');
    }
    const rows = await this.dataSource.query<
      Array<{
        author_user_id: string;
        type_code: string;
      }>
    >(
      `SELECT g.author_user_id, t.code AS type_code
         FROM geo_objects g
         JOIN geo_types t ON t.id = g.type_id
        WHERE g.id = $1`,
      [id],
    );
    const row = rows[0];
    if (!row) throw new NotFoundException('Трек не найден');

    const expiresAt = Date.now() + CHAT_PRESENCE_MS;
    const viewers = this.chatViewers.get(id) ?? new Map<string, number>();
    viewers.set(userId, expiresAt);
    this.chatViewers.set(id, viewers);

    if (row.type_code === RIDDLE_TYPE_CODE && row.author_user_id === userId) {
      let notified: string[] = [];
      await this.dataSource.transaction(async (manager) => {
        notified = await this.notifications.dropGeoRiddleCards(
          manager,
          id,
          userId,
        );
      });
      if (notified.length > 0) this.events.emitNotifications(notified);
    }

    return { active: true };
  }

  /** Автор закрыл карточку/увёл страницу — чат больше не смотрится. */
  async clearChatPresence(userId: string, id: string): Promise<void> {
    if (!/^\d{1,18}$/.test(id)) return;
    const viewers = this.chatViewers.get(id);
    if (!viewers) return;
    viewers.delete(userId);
    if (viewers.size === 0) this.chatViewers.delete(id);
  }

  /** Смотрит ли этот человек чат объекта прямо сейчас (по отметке присутствия). */
  private isChatPresent(objectId: string, userId: string): boolean {
    const viewers = this.chatViewers.get(objectId);
    if (!viewers) return false;
    const expiresAt = viewers.get(userId);
    if (expiresAt === undefined) return false;
    if (expiresAt <= Date.now()) {
      viewers.delete(userId);
      if (viewers.size === 0) this.chatViewers.delete(objectId);
      return false;
    }
    return true;
  }

  /** Открыт ли объект сейчас хотя бы у одного топографа (по SSE-потокам). */
  private async hasTopographerViewer(objectId: string): Promise<boolean> {
    const viewerIds = this.geoEvents.viewerIds(objectId);
    if (viewerIds.length === 0) return false;
    const rows = await this.dataSource.query(
      `SELECT 1
         FROM user_group_members m
         JOIN users u ON u.id = m.user_id
        WHERE m.group_code = $1
          AND m.user_id = ANY($2::uuid[])
          AND u.deleted_at IS NULL
        LIMIT 1`,
      [USER_GROUP.topographers, viewerIds],
    );
    return rows.length > 0;
  }

  /**
   * Человек открыл объект (подключился к SSE-потоку карточки).
   *
   * Вход любого топографа на утверждённый объект снимает все <!>-карточки
   * по этому объекту глобально, а на любой объект — карточки «просит
   * обратить внимание» и предложений фото: он уже видит объект и прочёл
   * замечание. Уведомления приёмки это не трогает. Факт посещения никуда
   * не пишется.
   */
  async enterObject(userId: string, id: string): Promise<void> {
    if (!/^\d{1,18}$/.test(id)) {
      throw new BadRequestException('Некорректный id объекта');
    }
    const rows = await this.dataSource.query<
      Array<{ approved_at: Date | null }>
    >(`SELECT approved_at FROM geo_objects WHERE id = $1`, [id]);
    if (!rows[0]) throw new NotFoundException('Объект не найден');
    if (!(await this.groups.isMember(userId, USER_GROUP.topographers))) {
      return;
    }

    let notified: string[] = [];
    await this.dataSource.transaction(async (manager) => {
      // <!> живёт только на утверждённых объектах; предложения фото —
      // на любых. Топограф открыл карточку и видит всё сам, поэтому его
      // присутствие снимает и то, и другое (18.12.2026, шаг 6).
      const mismatch =
        rows[0].approved_at === null
          ? []
          : await this.notifications.dropGeoMismatchCards(manager, id);
      // «Просит обратить внимание» снимается при входе любого топографа
      // на любой объект: он открыл карточку и прочёл замечание. Кнопок
      // закрытия у этой карточки нет, поэтому другого пути у неё нет.
      const attention = await this.notifications.dropGeoAttentionCards(
        manager,
        id,
      );
      const proposals = await this.notifications.dropGeoPhotoProposalCards(
        manager,
        id,
      );
      notified = [...new Set([...mismatch, ...attention, ...proposals])];
    });
    if (notified.length > 0) this.events.emitNotifications(notified);
  }

  /**
   * Автор удаляет свой ещё не утверждённый объект без согласования.
   *
   * Утверждённый объект так удалить нельзя: только топограф запросом,
   * который подтверждает любой из назначенных. Фото — общим складом,
   * уведомления по объекту снимаются, история проекта остаётся.
   */
  async deleteOwnObject(userId: string, id: string): Promise<void> {
    if (!/^\d{1,18}$/.test(id)) {
      throw new BadRequestException('Некорректный id объекта');
    }

    const actorName = await this.userName(this.dataSource.manager, userId);
    const photoUrls: string[] = [];
    let notified: string[] = [];

    await this.dataSource.transaction(async (manager) => {
      const rows = await manager.query(
        `SELECT g.id, g.name, g.author_user_id, g.approved_at,
                p.url AS photo_url
           FROM geo_objects g
           LEFT JOIN photos p ON p.id = g.photo_id
          WHERE g.id = $1
          FOR UPDATE OF g`,
        [id],
      );
      const row = rows[0] as
        | {
            id: string;
            name: string;
            author_user_id: string;
            approved_at: Date | null;
            photo_url: string | null;
          }
        | undefined;
      if (!row) throw new NotFoundException('Объект не найден');
      if (row.author_user_id !== userId) {
        throw new ForbiddenException('Удалить объект может только автор');
      }
      if (row.approved_at !== null) {
        throw new ConflictException(
          'Утверждённый объект удаляет только топограф запросом',
        );
      }

      if (row.photo_url !== null) photoUrls.push(row.photo_url);
      photoUrls.push(...(await this.proposalPhotoUrls(manager, [id])));
      photoUrls.push(...(await this.forkPhotoUrls(manager, [id])));
      notified = await this.notifications.dropGeoObjectCards(manager, id);
      await this.writeHistory(manager, {
        event: 'geo_track_deleted',
        actorUserId: userId,
        actorName,
        geoObjectId: id,
        geoObjectName: row.name,
        details: { geoObjectId: id, reason: 'author', approved: false },
      });
      await manager.query('DELETE FROM geo_objects WHERE id = $1', [id]);
      this.chatViewers.delete(id);
    });

    for (const url of photoUrls) await this.deletePhotoWithRetries(url);
    if (notified.length > 0) this.events.emitNotifications(notified);
    this.geoEvents.emitObjectRemoved(id, userId);
  }

  /**
   * Топограф правит карточку через шестерёнки (18.12.2026, шаг 6).
   *
   * Меняются описание, тип того же вида геометрии и фото — как у точки,
   * так и у линии, без дополнительных согласований. Геометрия не трогается.
   * Каждая правка пишется в историю и системной строкой в чат; открытые
   * карточки перечитывают объект и чат по SSE.
   */
  async editObject(
    userId: string,
    id: string,
    dto: GeoObjectEditDto,
    file: Express.Multer.File | undefined,
  ): Promise<GeoFeatureDto> {
    await this.assertGroup(
      userId,
      USER_GROUP.topographers,
      'Править объект может только топограф',
    );
    if (!/^\d{1,18}$/.test(id)) {
      throw new BadRequestException('Некорректный id объекта');
    }

    const currentRows = await this.dataSource.query<
      Array<{
        id: string;
        name: string;
        description: string | null;
        type_id: string;
        type_name: string;
        geometry_kind: GeoGeometryKind;
        created_at: Date | string;
        name_is_auto: boolean;
        photo_id: string | null;
        photo_url: string | null;
      }>
    >(
      `SELECT g.id, g.name, g.description, g.type_id, t.name AS type_name,
              t.geometry_kind, g.created_at, g.name_is_auto,
              g.photo_id::text AS photo_id, p.url AS photo_url
         FROM geo_objects g
         JOIN geo_types t ON t.id = g.type_id
         LEFT JOIN photos p ON p.id = g.photo_id
        WHERE g.id = $1`,
      [id],
    );
    const current = currentRows[0];
    if (!current) throw new NotFoundException('Трек не найден');

    const type =
      dto.typeCode !== undefined
        ? current.geometry_kind === 'point'
          ? await this.assertPointType(dto.typeCode)
          : await this.assertLineType(dto.typeCode)
        : await this.typeById(String(current.type_id));
    const typeChanged = type.id !== String(current.type_id);
    const name =
      typeChanged && current.name_is_auto
        ? buildAutoName(type.name, current.created_at)
        : current.name;
    const description =
      dto.description !== undefined
        ? this.normalizeDescriptionForCreate(dto.description)
        : current.description;
    const removePhoto =
      dto.removePhoto === '1' || dto.removePhoto === 'true';
    const newPhotoBuffer = file
      ? await this.photoService.processFile(file)
      : null;

    const actorName = await this.userName(this.dataSource.manager, userId);
    const actorGender = await this.userGender(this.dataSource.manager, userId);
    const editVerb = actorGender === 'f' ? 'изменила' : 'изменил';
    const removedPhotoUrls: string[] = [];
    const savedPhotoUrls: string[] = [];
    let chatChanged = false;
    let notified: string[] = [];

    try {
      await this.dataSource.transaction(async (manager) => {
        const locked = await manager.query(
          `SELECT g.id, g.photo_id::text AS photo_id, p.url AS photo_url
             FROM geo_objects g
             LEFT JOIN photos p ON p.id = g.photo_id
            WHERE g.id = $1
            FOR UPDATE OF g`,
          [id],
        );
        if (locked.length === 0) throw new NotFoundException('Трек не найден');
        const oldPhotoUrl = (locked[0] as { photo_url: string | null })
          .photo_url;

        let nextPhotoId: string | null | undefined = undefined;
        if (newPhotoBuffer !== null) {
          const saved = await this.photoService.saveProcessed(newPhotoBuffer, {
            uploadedBy: userId,
            manager,
          });
          savedPhotoUrls.push(saved.url);
          nextPhotoId = saved.id;
          if (oldPhotoUrl) removedPhotoUrls.push(oldPhotoUrl);
        } else if (removePhoto) {
          nextPhotoId = null;
          if (oldPhotoUrl) removedPhotoUrls.push(oldPhotoUrl);
        }

        const fields: string[] = [
          `"type_id" = $2`,
          `"description" = $3`,
          `"name" = $4`,
          `"updated_at" = now()`,
        ];
        const params: unknown[] = [id, type.id, description, name];
        if (nextPhotoId !== undefined) {
          params.push(nextPhotoId);
          fields.push(`"photo_id" = $${params.length}`);
        }
        await manager.query(
          `UPDATE geo_objects SET ${fields.join(', ')} WHERE id = $1`,
          params,
        );

        const changedFields: string[] = [];
        if (typeChanged) changedFields.push('type');
        if ((description ?? null) !== (current.description ?? null)) {
          changedFields.push('description');
        }
        if (newPhotoBuffer !== null) changedFields.push('photosAdded');
        if (removePhoto && newPhotoBuffer === null) {
          changedFields.push('photosRemoved');
        }

        if (name !== current.name) {
          notified = await this.notifications.renameGeoNotifications(
            manager,
            id,
            current.name,
            name,
          );
        }

        const lines: string[] = [];
        if (typeChanged) lines.push(`${editVerb} тип на '${type.name}'`);
        if (changedFields.includes('description')) {
          lines.push(`${editVerb} описание`);
        }
        if (
          changedFields.includes('photosAdded') ||
          changedFields.includes('photosRemoved')
        ) {
          lines.push(`${editVerb} фото`);
        }
        for (const body of lines) {
          await manager.query(
            `INSERT INTO geo_object_messages
               (geo_object_id, author_user_id, body, kind)
             VALUES ($1, $2, $3, 'system')`,
            [id, userId, body],
          );
          chatChanged = true;
        }

        await this.writeHistory(manager, {
          event: 'geo_track_updated',
          actorUserId: userId,
          actorName,
          geoObjectId: id,
          geoObjectName: name,
          details: {
            geometryChanged: false,
            photosAdded: newPhotoBuffer !== null ? 1 : 0,
            photosRemoved: removedPhotoUrls.length > 0 ? 1 : 0,
            changedFields,
            editedBy: 'topographer',
          },
        });
      });
    } catch (error) {
      for (const url of savedPhotoUrls) {
        await this.photoService.deleteByUrl(url).catch(() => undefined);
      }
      throw error;
    }

    for (const url of removedPhotoUrls) {
      await this.deletePhotoWithRetries(url);
    }
    if (notified.length > 0) this.events.emitNotifications(notified);
    this.geoEvents.emitObjectChanged(id, userId);
    if (chatChanged) this.geoEvents.emitChatChanged(id, userId);
    return this.getObject(id);
  }

  /**
   * Предложить новое фото объекта (18.12.2026, шаг 6).
   *
   * Любой не забаненный пользователь, включая автора, загружает одно фото.
   * В чат ложится сообщение «предложил новое фото», в `geo_photo_proposals`
   * — связь сообщения и фото. Само фото обычным пользователям не отдаётся:
   * его видит только топограф. Уведомление трём случайным топографам
   * создаётся по тем же правилам, что <!>: активный комплект по объекту и
   * присутствие топографа его подавляют.
   */
  async proposePhoto(
    userId: string,
    objectId: string,
    file: Express.Multer.File | undefined,
  ): Promise<GeoMessageDto> {
    if (!/^\d{1,18}$/.test(objectId)) {
      throw new BadRequestException('Некорректный id объекта');
    }
    await this.assertGeoProposalAllowed(userId);
    if (!file || !file.buffer) {
      throw new BadRequestException('Фото не передано');
    }

    const objectRows = await this.dataSource.query<
      Array<{
        id: string;
        name: string;
        author_user_id: string;
        approved_at: Date | null;
      }>
    >(
      `SELECT g.id, g.name, g.author_user_id, g.approved_at
         FROM geo_objects g
        WHERE g.id = $1`,
      [objectId],
    );
    const object = objectRows[0];
    if (!object) throw new NotFoundException('Трек не найден');

    const processed = await this.photoService.processFile(file);
    const userRows = await this.dataSource.query<
      Array<{ display_name: string; avatar_url: string | null }>
    >(`SELECT display_name, avatar_url FROM users WHERE id = $1`, [userId]);
    const actorName = userRows[0]?.display_name ?? 'Неизвестный';
    const actorAvatarUrl = userRows[0]?.avatar_url ?? null;
    const viewingTopographer = await this.hasTopographerViewer(objectId);

    const savedPhotoUrls: string[] = [];
    let messageId = '';
    let createdAt: Date | string = new Date();
    let proposalId = '';
    let notified: string[] = [];

    try {
      await this.dataSource.transaction(async (manager) => {
        await manager.query(
          `SELECT id FROM geo_objects WHERE id = $1 FOR UPDATE`,
          [objectId],
        );

        const saved = await this.photoService.saveProcessed(processed, {
          uploadedBy: userId,
          manager,
        });
        savedPhotoUrls.push(saved.url);

        const inserted = await manager.query(
          `INSERT INTO geo_object_messages
             (geo_object_id, author_user_id, body, kind)
           VALUES ($1, $2, $3, 'user')
           RETURNING id::text AS id, created_at`,
          [objectId, userId, 'предложил новое фото'],
        );
        messageId = inserted[0].id as string;
        createdAt = inserted[0].created_at as Date | string;

        const proposal = await manager.query(
          `INSERT INTO geo_photo_proposals
             (geo_object_id, message_id, author_user_id, photo_id)
           VALUES ($1, $2, $3, $4)
           RETURNING id::text AS id`,
          [objectId, messageId, userId, saved.id],
        );
        proposalId = proposal[0].id as string;

        if (!viewingTopographer) {
          if (
            !(await this.notifications.hasActiveGeoNotifications(
              manager,
              objectId,
            ))
          ) {
            const recipients = await this.pickTopographers(manager, [userId]);
            if (recipients.length > 0) {
              notified = await this.notifications.notifyGeoPhotoProposal(
                manager,
                {
                  geoObjectId: objectId,
                  trackName: object.name,
                  actorUserId: userId,
                  actorName,
                  recipientIds: recipients.map((recipient) => recipient.id),
                },
              );
            }
          }
        }

        await this.writeHistory(manager, {
          event: 'geo_photo_proposed',
          actorUserId: userId,
          actorName,
          geoObjectId: objectId,
          geoObjectName: object.name,
          details: {
            geoObjectId: objectId,
            proposalId,
            messageId,
            photoId: saved.id,
            recipientIds: notified,
          },
        });
      });
    } catch (error) {
      for (const url of savedPhotoUrls) {
        await this.photoService.deleteByUrl(url).catch(() => undefined);
      }
      throw error;
    }

    if (notified.length > 0) this.events.emitNotifications(notified);
    this.geoEvents.emitChatChanged(objectId, userId);

    const isTopographer = await this.groups.isMember(
      userId,
      USER_GROUP.topographers,
    );
    return {
      id: messageId,
      body: 'предложил новое фото',
      kind: 'user',
      createdAt: toIso(createdAt),
      author: {
        id: userId,
        displayName: actorName,
        avatarUrl: actorAvatarUrl,
      },
      photoProposal: {
        id: proposalId,
        photoUrl: isTopographer ? savedPhotoUrls[0] ?? null : null,
        canDecide: isTopographer,
      },
    };
  }

  /**
   * Топограф выбрал предложенное фото (18.12.2026, шаг 6).
   *
   * Фото объекта заменяется предложенным, сообщение в чате становится
   * «заменил фото», предложение удаляется. Старое фото объекта уходит из
   * склада после коммита. Карточки предложений по объекту снимаются.
   */
  async acceptPhotoProposal(
    userId: string,
    objectId: string,
    proposalId: string,
  ): Promise<GeoFeatureDto> {
    await this.assertGroup(
      userId,
      USER_GROUP.topographers,
      'Выбрать фото может только топограф',
    );
    if (!/^\d{1,18}$/.test(objectId) || !/^\d{1,18}$/.test(proposalId)) {
      throw new BadRequestException('Некорректный id предложения');
    }

    const actorName = await this.userName(this.dataSource.manager, userId);
    let removedPhotoUrl: string | null = null;
    let notified: string[] = [];

    await this.dataSource.transaction(async (manager) => {
      const rows = await manager.query(
        `SELECT pp.id, pp.message_id, pp.author_user_id, pp.photo_id::text AS photo_id,
                pp_photo.url AS proposal_photo_url,
                g.name AS object_name,
                g.photo_id::text AS object_photo_id, p.url AS object_photo_url
           FROM geo_photo_proposals pp
           JOIN photos pp_photo ON pp_photo.id = pp.photo_id
           JOIN geo_objects g ON g.id = pp.geo_object_id
           LEFT JOIN photos p ON p.id = g.photo_id
          WHERE pp.id = $1 AND pp.geo_object_id = $2
          FOR UPDATE OF pp, g`,
        [proposalId, objectId],
      );
      const row = rows[0] as
        | {
            id: string;
            message_id: string;
            author_user_id: string;
            photo_id: string;
            proposal_photo_url: string;
            object_name: string;
            object_photo_id: string | null;
            object_photo_url: string | null;
          }
        | undefined;
      if (!row) throw new NotFoundException('Предложение фото не найдено');

      await manager.query(
        `UPDATE geo_objects
            SET photo_id = $2, updated_at = now()
          WHERE id = $1`,
        [objectId, row.photo_id],
      );
      await manager.query(
        `UPDATE geo_object_messages SET body = $2 WHERE id = $1`,
        [row.message_id, 'заменил фото'],
      );
      await manager.query(`DELETE FROM geo_photo_proposals WHERE id = $1`, [
        proposalId,
      ]);

      if (
        row.object_photo_url !== null &&
        row.object_photo_id !== row.photo_id
      ) {
        removedPhotoUrl = row.object_photo_url;
      }

      notified = await this.notifications.dropGeoPhotoProposalCards(
        manager,
        objectId,
      );
      await this.writeHistory(manager, {
        event: 'geo_photo_proposal_accepted',
        actorUserId: userId,
        actorName,
        geoObjectId: objectId,
        geoObjectName: row.object_name,
        details: {
          geoObjectId: objectId,
          proposalId,
          authorUserId: row.author_user_id,
          photoId: row.photo_id,
        },
      });
    });

    if (removedPhotoUrl !== null) {
      await this.deletePhotoWithRetries(removedPhotoUrl);
    }
    if (notified.length > 0) this.events.emitNotifications(notified);
    this.geoEvents.emitChatChanged(objectId, userId);
    this.geoEvents.emitObjectChanged(objectId, userId);
    return this.getObject(objectId);
  }

  /**
   * Топограф отклонил предложение фото (18.12.2026, шаг 6).
   *
   * Удаляются предложение, его сообщение в чате и предложенное фото;
   * карточки уведомлений по объекту снимаются.
   */
  async declinePhotoProposal(
    userId: string,
    objectId: string,
    proposalId: string,
  ): Promise<void> {
    await this.assertGroup(
      userId,
      USER_GROUP.topographers,
      'Отклонить фото может только топограф',
    );
    if (!/^\d{1,18}$/.test(objectId) || !/^\d{1,18}$/.test(proposalId)) {
      throw new BadRequestException('Некорректный id предложения');
    }

    const actorName = await this.userName(this.dataSource.manager, userId);
    let photoUrl: string | null = null;
    let notified: string[] = [];

    await this.dataSource.transaction(async (manager) => {
      const rows = await manager.query(
        `SELECT pp.id, pp.message_id, pp.author_user_id,
                pp_photo.url AS proposal_photo_url, g.name AS object_name
           FROM geo_photo_proposals pp
           JOIN photos pp_photo ON pp_photo.id = pp.photo_id
           JOIN geo_objects g ON g.id = pp.geo_object_id
          WHERE pp.id = $1 AND pp.geo_object_id = $2
          FOR UPDATE OF pp`,
        [proposalId, objectId],
      );
      const row = rows[0] as
        | {
            id: string;
            message_id: string;
            author_user_id: string;
            proposal_photo_url: string;
            object_name: string;
          }
        | undefined;
      if (!row) throw new NotFoundException('Предложение фото не найдено');

      photoUrl = row.proposal_photo_url;
      notified = await this.notifications.dropGeoPhotoProposalCards(
        manager,
        objectId,
      );
      await this.writeHistory(manager, {
        event: 'geo_photo_proposal_declined',
        actorUserId: userId,
        actorName,
        geoObjectId: objectId,
        geoObjectName: row.object_name,
        details: {
          geoObjectId: objectId,
          proposalId,
          authorUserId: row.author_user_id,
        },
      });
      await manager.query(`DELETE FROM geo_photo_proposals WHERE id = $1`, [
        proposalId,
      ]);
      await manager.query(`DELETE FROM geo_object_messages WHERE id = $1`, [
        row.message_id,
      ]);
    });

    if (photoUrl !== null) await this.deletePhotoWithRetries(photoUrl);
    if (notified.length > 0) this.events.emitNotifications(notified);
    this.geoEvents.emitChatChanged(objectId, userId);
  }

  /**
   * Осмотр KMZ до загрузки (16.12.2026): какие в архиве фото и есть ли
   * линия трека. Возвращаем имена и маленькие превью (WebP data-URI),
   * чтобы форма дала выбрать одно фото; сами файлы не сохраняются.
   */
  async inspectKmz(
    file: Express.Multer.File | undefined,
  ): Promise<{
    photos: Array<{ name: string; preview: string }>;
    hasLine: boolean;
  }> {
    if (!file || !file.buffer) {
      throw new BadRequestException('Файл KMZ не передан');
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      throw new PayloadTooLargeException('Файл KMZ слишком большой');
    }
    if (!isKmzBuffer(file.buffer)) {
      throw new BadRequestException('Это не KMZ-архив');
    }

    let parsed;
    try {
      parsed = parseTrackFile(file.buffer, file.originalname ?? '');
    } catch (error) {
      throw new BadRequestException(
        error instanceof Error ? error.message : 'Не удалось прочитать KMZ',
      );
    }

    const photos: Array<{ name: string; preview: string }> = [];
    for (const photo of parsed.photos) {
      try {
        const preview = await sharp(photo.data, {
          limitInputPixels: MAX_INPUT_PIXELS,
        })
          .rotate()
          .resize({
            width: 128,
            height: 128,
            fit: 'inside',
            withoutEnlargement: true,
          })
          .webp({ quality: 70 })
          .toBuffer();
        photos.push({
          name: photo.name,
          preview: `data:image/webp;base64,${preview.toString('base64')}`,
        });
      } catch {
        // Битое вложение не показываем и не выбираем.
      }
    }

    return { photos, hasLine: parsed.segments.length > 0 };
  }

  /** Сообщения чата трека: новые сверху. */
  async listMessages(
    objectId: string,
    viewerId: string,
  ): Promise<GeoMessageDto[]> {
    if (!/^\d{1,18}$/.test(objectId)) {
      throw new BadRequestException('Некорректный id трека');
    }
    await this.assertObjectExists(this.dataSource.manager, objectId);

    const isTopographer = await this.groups.isMember(
      viewerId,
      USER_GROUP.topographers,
    );
    const rows = await this.dataSource.query<MessageRow[]>(
      `SELECT m.id::text AS id, m.body, m.kind AS kind, m.created_at,
              u.id::text AS author_id, u.display_name AS author_name,
              u.avatar_url AS author_avatar_url,
              pp.id::text AS proposal_id,
              p.url AS proposal_photo_url
         FROM geo_object_messages m
         JOIN users u ON u.id = m.author_user_id
         LEFT JOIN geo_photo_proposals pp ON pp.message_id = m.id
         LEFT JOIN photos p ON p.id = pp.photo_id
        WHERE m.geo_object_id = $1
        ORDER BY m.created_at DESC, m.id DESC
        LIMIT $2`,
      [objectId, GEO_MESSAGE_LIMIT],
    );

    return rows.map((row) => this.toMessageDto(row, isTopographer));
  }

  /** Добавить сообщение в чат трека. */
  async addMessage(
    userId: string,
    objectId: string,
    dto: GeoMessageInputDto,
  ): Promise<GeoMessageDto> {
    if (!/^\d{1,18}$/.test(objectId)) {
      throw new BadRequestException('Некорректный id трека');
    }
    await this.assertGeoChatAllowed(userId);
    const rawBody = (dto.body ?? '').trim();
    if (rawBody === '') {
      throw new BadRequestException('Сообщение не может быть пустым');
    }
    const flagged = dto.flagged === true;
    if (flagged) {
      const topographer = await this.groups.isMember(
        userId,
        USER_GROUP.topographers,
      );
      if (topographer) {
        throw new ForbiddenException('Топографам флаг <!> недоступен');
      }
    }
    // Маркер хранится в самом тексте: снять его следующим сообщением
    // нельзя, сообщения не редактируются.
    const body = flagged ? `<!> ${rawBody}` : rawBody;
    if (body.length > GEO_MESSAGE_MAX_LENGTH) {
      throw new BadRequestException(
        `Сообщение — не длиннее ${GEO_MESSAGE_MAX_LENGTH} символов`,
      );
    }

    const objectRows = await this.dataSource.query<
      Array<{
        author_user_id: string;
        name: string;
        type_code: string;
        approved_at: Date | null;
      }>
    >(
      `SELECT g.author_user_id, g.name, t.code AS type_code, g.approved_at
         FROM geo_objects g
         JOIN geo_types t ON t.id = g.type_id
        WHERE g.id = $1`,
      [objectId],
    );
    const objectRow = objectRows[0];
    if (!objectRow) throw new NotFoundException('Трек не найден');

    const inserted = await this.dataSource.query<
      Array<{ id: string; created_at: Date | string }>
    >(
      `INSERT INTO geo_object_messages (geo_object_id, author_user_id, body)
       VALUES ($1, $2, $3)
       RETURNING id::text AS id, created_at`,
      [objectId, userId, body],
    );
    const author = await this.dataSource.query<
      Array<{
        author_id: string;
        author_name: string;
        author_avatar_url: string | null;
      }>
    >(
      `SELECT id::text AS author_id, display_name AS author_name,
              avatar_url AS author_avatar_url
         FROM users WHERE id = $1`,
      [userId],
    );
    const row: MessageRow = {
      id: inserted[0]!.id,
      body,
      kind: 'user',
      created_at: inserted[0]!.created_at,
      author_id: author[0]?.author_id ?? userId,
      author_name: author[0]?.author_name ?? 'Неизвестный',
      author_avatar_url: author[0]?.author_avatar_url ?? null,
      proposal_id: null,
      proposal_photo_url: null,
    };

    let notified: string[] = [];

    // Сообщение в чужой загадке — автору одна карточка «разгадал». Себе
    // не создаём; если автор сейчас держит этот чат открытым, карточка,
    // наоборот, снимается. Дедупликация — ключом чата, поэтому карточка
    // всегда одна.
    if (
      objectRow.type_code === RIDDLE_TYPE_CODE &&
      objectRow.author_user_id !== userId
    ) {
      const watchingAuthor = this.isChatPresent(
        objectId,
        objectRow.author_user_id,
      );
      await this.dataSource.transaction(async (manager) => {
        if (watchingAuthor) {
          notified = await this.notifications.dropGeoRiddleCards(
            manager,
            objectId,
            objectRow.author_user_id,
          );
          return;
        }
        notified = await this.notifications.notifyGeoRiddleSolved(manager, {
          geoObjectId: objectId,
          authorUserId: objectRow.author_user_id,
          solverUserId: userId,
          solverName: row.author_name,
        });
      });
    }

    // Флаг <!> на утверждённом объекте зовёт топографов — но только если
    // по объекту ещё нет активного комплекта уведомлений и никто из
    // топографов не смотрит объект прямо сейчас (SSE-присутствие).
    // На непринятом объекте уже висят карточки приёмки, новых не нужно.
    if (flagged && objectRow.approved_at !== null) {
      const viewingTopographer = await this.hasTopographerViewer(objectId);
      if (!viewingTopographer) {
        await this.dataSource.transaction(async (manager) => {
          if (
            await this.notifications.hasActiveGeoNotifications(
              manager,
              objectId,
            )
          ) {
            return;
          }
          const recipients = await this.pickTopographers(manager, [
            objectRow.author_user_id,
          ]);
          if (recipients.length === 0) return;
          notified = await this.notifications.notifyGeoMismatch(manager, {
            geoObjectId: objectId,
            trackName: objectRow.name,
            actorUserId: userId,
            actorName: row.author_name,
            message: rawBody,
            recipientIds: recipients.map((recipient) => recipient.id),
          });
          await this.writeHistory(manager, {
            event: 'geo_track_mismatch',
            actorUserId: userId,
            actorName: row.author_name,
            geoObjectId: objectId,
            geoObjectName: objectRow.name,
            details: {
              geoObjectId: objectId,
              message: rawBody,
              recipientIds: recipients.map((recipient) => recipient.id),
            },
          });
        });
      }
    }

    if (notified.length > 0) this.events.emitNotifications(notified);
    const message = this.toMessageDto(row);
    this.geoEvents.emitMessage(objectId, message, userId);
    return message;
  }

  private toMessageDto(
    row: MessageRow,
    isTopographer = false,
  ): GeoMessageDto {
    return {
      id: row.id,
      body: row.body,
      kind: row.kind,
      createdAt: toIso(row.created_at),
      author: {
        id: row.author_id,
        displayName: row.author_name,
        avatarUrl: row.author_avatar_url,
      },
      photoProposal: row.proposal_id
        ? {
            id: row.proposal_id,
            photoUrl:
              isTopographer && row.proposal_photo_url
                ? row.proposal_photo_url
                : null,
            canDecide: isTopographer,
          }
        : null,
    };
  }

  /** Запрещён ли автору гео-слой: 38 дизлайков от топографов. */
  private async isGeoBanned(
    manager: EntityManager,
    userId: string,
  ): Promise<boolean> {
    const rows = await manager.query(
      `SELECT count(*)::int AS count
         FROM geo_author_dislikes
        WHERE author_user_id = $1`,
      [userId],
    );
    return (
      Number((rows[0] as { count: number | string } | undefined)?.count ?? 0) >=
      AUTHOR_DISLIKE_LIMIT
    );
  }

  private async assertGeoPublishAllowed(userId: string): Promise<void> {
    if (await this.isGeoBanned(this.dataSource.manager, userId)) {
      throw new ForbiddenException(
        'Публикация геообъектов закрыта: автор получил 38 дизлайков',
      );
    }
  }

  private async assertGeoChatAllowed(userId: string): Promise<void> {
    if (await this.isGeoBanned(this.dataSource.manager, userId)) {
      throw new ForbiddenException(
        'Запись в чаты геообъектов закрыта: автор получил 38 дизлайков',
      );
    }
  }

  private async assertGeoProposalAllowed(userId: string): Promise<void> {
    if (await this.isGeoBanned(this.dataSource.manager, userId)) {
      throw new ForbiddenException(
        'Предложение фото закрыто: автор получил 38 дизлайков',
      );
    }
  }

  /** Адреса предложенных фото по объектам — чтобы убрать их при удалении. */
  private async proposalPhotoUrls(
    manager: EntityManager,
    objectIds: readonly string[],
  ): Promise<string[]> {
    if (objectIds.length === 0) return [];
    const rows = await manager.query(
      `SELECT p.url AS url
         FROM geo_photo_proposals pp
         JOIN photos p ON p.id = pp.photo_id
        WHERE pp.geo_object_id = ANY($1::bigint[])`,
      [objectIds],
    );
    return (rows as Array<{ url: string }>).map((row) => row.url);
  }

  /**
   * Адреса фото развилок трека (25.12.2026): при удалении трека записи
   * `geo_track_forks` уходят каскадом, а их фото из общего склада надо
   * убрать явно, иначе файл останется сиротой.
   */
  private async forkPhotoUrls(
    manager: EntityManager,
    trackIds: readonly string[],
  ): Promise<string[]> {
    if (trackIds.length === 0) return [];
    const rows = await manager.query(
      `SELECT p.url AS url
         FROM geo_track_forks f
         JOIN photos p ON p.id = f.photo_id
        WHERE f.track_id = ANY($1::bigint[])`,
      [trackIds],
    );
    return (rows as Array<{ url: string }>).map((row) => row.url);
  }

  /**
   * Порог 38 дизлайков (18.12.2026, шаг 6).
   *
   * Удаляет все неподтверждённые объекты автора (и точки, и линии), снимает
   * их уведомления, убирает фото и предложенные фото, пишет историю и зовёт
   * админа сайта по вопросу членства. Подтверждённые объекты остаются, но
   * новые публикации, запись в чаты и предложение фото уже закрыты — это
   * проверяет `isGeoBanned` по счётчику строк.
   */
  private async applyGeoAuthorBan(
    manager: EntityManager,
    authorUserId: string,
    triggerObjectId: string,
    actorUserId: string,
    actorName: string,
    photoUrls: string[],
    removedIds: string[],
  ): Promise<string[]> {
    const authorRows = await manager.query(
      `SELECT display_name FROM users WHERE id = $1`,
      [authorUserId],
    );
    const authorDisplayName =
      (authorRows[0]?.display_name as string | undefined) ?? 'Неизвестный';

    const objects = await manager.query(
      `SELECT g.id, g.name, p.url AS photo_url
         FROM geo_objects g
         LEFT JOIN photos p ON p.id = g.photo_id
        WHERE g.author_user_id = $1
          AND g.approved_at IS NULL
          AND g.id <> $2
        ORDER BY g.id`,
      [authorUserId, triggerObjectId],
    );
    const objectIds = (objects as Array<{ id: string }>).map((row) =>
      String(row.id),
    );
    photoUrls.push(...(await this.proposalPhotoUrls(manager, objectIds)));

    let notified: string[] = [];
    for (const object of objects as Array<{
      id: string;
      name: string;
      photo_url: string | null;
    }>) {
      if (object.photo_url !== null) photoUrls.push(object.photo_url);
      photoUrls.push(...(await this.forkPhotoUrls(manager, [String(object.id)])));
      notified = [
        ...new Set([
          ...notified,
          ...(await this.notifications.dropGeoObjectCards(
            manager,
            String(object.id),
          )),
        ]),
      ];
      await this.writeHistory(manager, {
        event: 'geo_track_deleted',
        actorUserId,
        actorName,
        geoObjectId: String(object.id),
        geoObjectName: object.name,
        details: {
          geoObjectId: String(object.id),
          reason: 'dislike_threshold',
          approved: false,
        },
      });
      await manager.query('DELETE FROM geo_objects WHERE id = $1', [
        String(object.id),
      ]);
      removedIds.push(String(object.id));
      this.chatViewers.delete(String(object.id));
    }

    // В dev список админов содержит и боевой UUID: карточку кладём только
    // тем, кто реально есть в этой базе, иначе FK не даст вставить строку.
    const adminRows = await manager.query(
      `SELECT id::text AS id
         FROM users
        WHERE id = ANY($1::uuid[])
          AND deleted_at IS NULL`,
      [adminUserIds()],
    );
    const adminRecipients = await this.notifications.notifyGeoAuthorBanned(
      manager,
      {
        authorUserId,
        authorName: authorDisplayName,
        dislikes: AUTHOR_DISLIKE_LIMIT,
        recipientIds: (adminRows as Array<{ id: string }>).map(
          (row) => row.id,
        ),
      },
    );
    notified = [...new Set([...notified, ...adminRecipients])];
    return notified;
  }

  private async assertObjectExists(
    manager: EntityManager,
    id: string,
  ): Promise<void> {
    const rows = await manager.query(
      `SELECT 1 FROM geo_objects WHERE id = $1`,
      [id],
    );
    if (rows.length === 0) throw new NotFoundException('Трек не найден');
  }

  /**
   * Просроченные круги: через неделю без решения назначаем новый круг.
   *
   * Прежние топографы не исключаются — заказчик просил не усложнять;
   * выбор случайный среди всех, кроме автора трека.
   */
  async expireDueReviews(now = new Date()): Promise<number> {
    const dueRows = await this.dataSource.query<Array<{ id: string }>>(
      `SELECT id
         FROM geo_objects
        WHERE approved_at IS NULL
          AND review_due_at IS NOT NULL
          AND review_due_at <= $1
        ORDER BY id
        LIMIT 100`,
      [now],
    );

    let processed = 0;
    for (const due of dueRows) {
      const notified = await this.dataSource.transaction(async (manager) => {
        const rows = await manager.query(
          `SELECT g.id, g.name, g.author_user_id, g.review_round
             FROM geo_objects g
             JOIN geo_types t ON t.id = g.type_id
            WHERE g.id = $1
              AND g.approved_at IS NULL
              AND g.review_due_at IS NOT NULL
              AND g.review_due_at <= $2
            FOR UPDATE OF g`,
          [due.id, now],
        );
        const row = rows[0] as
          | {
              id: string;
              name: string;
              author_user_id: string;
              review_round: number;
            }
          | undefined;
        if (!row) return [];

        const oldRound = row.review_round;
        const newRound = oldRound + 1;
        const nextDue = new Date(
          now.getTime() + REVIEW_DAYS * 24 * 60 * 60 * 1000,
        );

        await manager.query(
          `UPDATE geo_objects
              SET review_round = $2, review_due_at = $3
            WHERE id = $1`,
          [row.id, newRound, nextDue],
        );

        const dropped = await this.notifications.dropGeoReviewCards(
          manager,
          row.id,
        );
        const assignees = await this.pickAssignees(manager, row.author_user_id);
        for (const assignee of assignees) {
          await manager.query(
            `INSERT INTO geo_review_assignments (geo_object_id, round, user_id)
             VALUES ($1, $2, $3)`,
            [row.id, newRound, assignee.id],
          );
        }

        await this.writeHistory(manager, {
          event: 'geo_review_expired',
          actorUserId: null,
          actorName: 'Система',
          geoObjectId: row.id,
          geoObjectName: row.name,
          details: { round: oldRound },
        });
        await this.writeReviewAssigned(
          manager,
          row.id,
          row.name,
          null,
          'Система',
          newRound,
          assignees,
        );

        if (assignees.length === 0) return dropped;
        const author = await this.userName(manager, row.author_user_id);
        const fresh = await this.notifications.notifyGeoReview(manager, {
          geoObjectId: row.id,
          round: newRound,
          trackName: row.name,
          authorUserId: row.author_user_id,
          authorName: author,
          recipientIds: assignees.map((assignee) => assignee.id),
        });
        return [...new Set([...dropped, ...fresh])];
      });

      if (notified.length > 0) this.events.emitNotifications(notified);
      processed += 1;
    }

    return processed;
  }

  /**
   * Выборка объектов с фото и состоянием проверки.
   */
  private async selectFeatures(
    bbox: GeoBbox,
    typeCodes: string[] | null,
    authorIds: string[] | null,
    skiSeason: SkiSeason,
    viewerId: string,
  ): Promise<GeoFeatureDto[]> {
    const params: unknown[] = [
      bbox.minLon,
      bbox.minLat,
      bbox.maxLon,
      bbox.maxLat,
    ];
    const filters: string[] = [];
    if (typeCodes !== null) {
      params.push(typeCodes);
      filters.push(`"t"."code" = ANY($${params.length}::text[])`);
    }
    if (authorIds !== null) {
      params.push(authorIds);
      filters.push(`"g"."author_user_id" = ANY($${params.length}::uuid[])`);
    }
    const seasonRange = skiSeasonRange(skiSeason);
    if (seasonRange !== null) {
      params.push(SKI_TYPE_CODE, seasonRange.start, seasonRange.end);
      const codeParam = params.length - 2;
      const startParam = params.length - 1;
      const endParam = params.length;
      filters.push(
        `("t"."code" <> $${codeParam}::text OR (` +
          `"g"."created_at" >= $${startParam}::timestamptz AND ` +
          `"g"."created_at" < $${endParam}::timestamptz))`,
      );
    }
    const extra = filters.length > 0 ? ` AND ${filters.join(' AND ')}` : '';

    const objects = await this.featuresByWhere(
      `ST_Intersects(
        "g"."geom",
        ST_MakeEnvelope(
          $1::double precision,
          $2::double precision,
          $3::double precision,
          $4::double precision,
          4326
        )
      )${extra}`,
      params,
    );

    /**
     * Тип «Поход» (18.12.2026, шаг 7) — не строки `geo_objects`, а
     * итоговые треки завершённых походов из `trip_tracks`. Отдельная
     * выборка, а не запись в `geo_objects`: геометрия и свойства не
     * дублируются, а `trip_id` остаётся связью. Видимость похода
     * проверяется тем же правилом, что и везде (`tripVisibleToViewerSql`).
     */
    const trips = await this.selectTripFeatures(
      bbox,
      typeCodes,
      authorIds,
      viewerId,
    );

    return [...objects, ...trips];
  }

  /**
   * Лента «Походов» для «Троп»: по одному read-only объекту на каждый
   * итоговый утверждённый трек завершённого (не отменённого) похода.
   *
   * Условия:
   * - тип «trip» запрошен фильтром (или фильтра типов нет);
   * - трек итоговый (`phase = 'result'`), утверждён (`approved_at`) и
   *   имеет геометрию в PostGIS;
   * - поход завершён (`completed_at`) и не отменён;
   * - поход видим смотрящему (публичный, его собственный или он участник);
   * - геометрия пересекает окно карты.
   *
   * Автор для фильтра — организатор похода (он же `author` в свойстве).
   */
  private async selectTripFeatures(
    bbox: GeoBbox,
    typeCodes: string[] | null,
    authorIds: string[] | null,
    viewerId: string,
  ): Promise<GeoFeatureDto[]> {
    if (typeCodes !== null && !typeCodes.includes('trip')) return [];

    const params: unknown[] = [
      viewerId,
      bbox.minLon,
      bbox.minLat,
      bbox.maxLon,
      bbox.maxLat,
    ];
    let authorFilter = '';
    if (authorIds !== null) {
      params.push(authorIds);
      authorFilter = ` AND "tr"."organizer_user_id" = ANY($${params.length}::uuid[])`;
    }

    const rows = await this.dataSource.query<TripFeatureRow[]>(
      `SELECT
         "t"."id"::text AS "track_id",
         "t"."trip_id"::text AS "trip_id",
         "tr"."goal_object_id"::text AS "goal_object_id",
         "goal"."name" AS "trip_name",
         "tr"."announcement" AS "announcement",
         "tr"."photo_url" AS "photo_url",
         "tr"."starts_at" AS "starts_at",
         "tr"."ends_at" AS "ends_at",
         "tr"."created_at" AS "trip_created_at",
         "tr"."updated_at" AS "trip_updated_at",
         "tr"."organizer_user_id"::text AS "organizer_id",
         "org"."display_name" AS "organizer_name",
         "org"."avatar_url" AS "organizer_avatar_url",
         ST_AsGeoJSON("t"."geom") AS "geometry",
         ST_Length("t"."geom"::geography) AS "length_m",
         "gt"."code" AS "type_code",
         "gt"."name" AS "type_name",
         "gt"."geometry_kind" AS "geometry_kind",
         "gt"."icon" AS "icon",
         "gt"."color" AS "color",
         "gt"."sort_order" AS "sort_order"
       FROM "trip_tracks" "t"
       JOIN "trips" "tr" ON "tr"."id" = "t"."trip_id"
       JOIN "objects" "goal" ON "goal"."id" = "tr"."goal_object_id"
       JOIN "users" "org" ON "org"."id" = "tr"."organizer_user_id"
       JOIN "geo_types" "gt" ON "gt"."code" = 'trip'
       WHERE "t"."phase" = 'result'
         AND "t"."approved_at" IS NOT NULL
         AND "t"."geom" IS NOT NULL
         AND "tr"."completed_at" IS NOT NULL
         AND "tr"."cancelled_at" IS NULL
         AND ST_Intersects(
           "t"."geom",
           ST_MakeEnvelope(
             $2::double precision,
             $3::double precision,
             $4::double precision,
             $5::double precision,
             4326
           )
         )
         AND ${tripVisibleToViewerSql('tr')}${authorFilter}
       ORDER BY "t"."id"`,
      params,
    );

    if (rows.length === 0) return [];

    const tripIds = [...new Set(rows.map((row) => row.trip_id))];
    const participants = await this.dataSource.query<TripParticipantRow[]>(
      `SELECT
         "tp"."trip_id"::text AS "trip_id",
         "u"."id"::text AS "user_id",
         "u"."display_name" AS "display_name",
         "u"."avatar_url" AS "avatar_url",
         ("tp"."user_id" = "tr"."organizer_user_id") AS "is_organizer",
         "u"."is_virtual" AS "is_virtual"
       FROM "trip_participants" "tp"
       JOIN "trips" "tr" ON "tr"."id" = "tp"."trip_id"
       JOIN "users" "u" ON "u"."id" = "tp"."user_id"
       WHERE "tp"."trip_id" = ANY($1::bigint[])
         AND ("tp"."status" IN ('going', 'maybe', 'helping')
              OR "tp"."user_id" = "tr"."organizer_user_id")
       ORDER BY "tp"."created_at", "tp"."user_id"`,
      [tripIds],
    );

    const participantsByTrip = new Map<string, GeoTripParticipantDto[]>();
    for (const participant of participants) {
      const list = participantsByTrip.get(participant.trip_id) ?? [];
      list.push({
        id: participant.user_id,
        displayName: participant.display_name,
        avatarUrl: participant.avatar_url,
        isOrganizer: participant.is_organizer,
        isVirtual: participant.is_virtual,
      });
      participantsByTrip.set(participant.trip_id, list);
    }

    return rows.map((row) => {
      const featureId = `trip-track:${row.track_id}`;
      return {
        type: 'Feature' as const,
        id: featureId,
        geometry: JSON.parse(row.geometry) as GeoGeometry,
        properties: {
          id: featureId,
          name: row.trip_name,
          type: {
            code: row.type_code,
            name: row.type_name,
            geometryKind: row.geometry_kind,
            icon: row.icon,
            color: row.color,
            sortOrder: row.sort_order,
          },
          author: {
            id: row.organizer_id,
            displayName: row.organizer_name,
            avatarUrl: row.organizer_avatar_url,
          },
          createdAt: toIso(row.trip_created_at),
          updatedAt: toIso(row.trip_updated_at),
          description: row.announcement,
          lengthMeters:
            row.length_m === null || row.length_m === undefined
              ? null
              : Number(row.length_m),
          photos: [],
          photoItems: [],
          review: null,
          trip: {
            id: row.trip_id,
            name: row.trip_name,
            coverUrl: row.photo_url,
            startsAt: row.starts_at ? toIso(row.starts_at) : null,
            endsAt: row.ends_at ? toIso(row.ends_at) : null,
            participants: participantsByTrip.get(row.trip_id) ?? [],
          },
        },
      };
    });
  }

  private async featuresByWhere(
    whereSql: string,
    params: unknown[],
  ): Promise<GeoFeatureDto[]> {
    const rows = await this.dataSource.query<FeatureRow[]>(
      `
      SELECT
        "g"."id"::text AS "id",
        "g"."name" AS "name",
        "g"."description" AS "description",
        "g"."created_at" AS "created_at",
        "g"."updated_at" AS "updated_at",
        "g"."author_user_id"::text AS "author_user_id",
        "u"."display_name" AS "author_name",
        "u"."avatar_url" AS "author_avatar_url",
        "t"."code" AS "type_code",
        "t"."name" AS "type_name",
        "t"."geometry_kind" AS "geometry_kind",
        "t"."icon" AS "icon",
        "t"."color" AS "color",
        "t"."sort_order" AS "sort_order",
        "g"."approved_at" AS "approved_at",
        "g"."approved_by_user_id"::text AS "approved_by_user_id",
        "ab"."display_name" AS "approved_by_name",
        "ab"."avatar_url" AS "approved_by_avatar_url",
        "g"."review_round" AS "review_round",
        "g"."review_due_at" AS "review_due_at",
        "g"."photo_id"::text AS "photo_id",
        "p"."url" AS "photo_url",
        ST_AsGeoJSON("g"."geom") AS "geometry",
        CASE WHEN GeometryType("g"."geom") = 'POINT' THEN NULL
             ELSE ST_Length("g"."geom"::geography) END AS "length_m"
      FROM "geo_objects" "g"
      JOIN "geo_types" "t" ON "t"."id" = "g"."type_id"
      JOIN "users" "u" ON "u"."id" = "g"."author_user_id"
      LEFT JOIN "users" "ab" ON "ab"."id" = "g"."approved_by_user_id"
      LEFT JOIN "photos" "p" ON "p"."id" = "g"."photo_id"
      WHERE ${whereSql}
      ORDER BY "g"."id"
    `,
      params,
    );

    if (rows.length === 0) return [];

    const ids = rows.map((row) => row.id);
    const assignments = await this.dataSource.query<AssignmentRow[]>(
      `
      SELECT "r"."geo_object_id"::text AS "geo_object_id",
             "r"."round" AS "round",
             "r"."user_id"::text AS "user_id",
             "u"."display_name" AS "display_name",
             "u"."avatar_url" AS "avatar_url"
        FROM "geo_review_assignments" "r"
        JOIN "users" "u" ON "u"."id" = "r"."user_id"
       WHERE "r"."geo_object_id" = ANY($1::bigint[])
       ORDER BY "r"."geo_object_id", "r"."round", "r"."id"
    `,
      [ids],
    );

    const assigneesByRound = new Map<string, GeoReviewAssigneeDto[]>();
    for (const assignment of assignments) {
      const key = `${assignment.geo_object_id}:${assignment.round}`;
      const list = assigneesByRound.get(key) ?? [];
      list.push({
        id: assignment.user_id,
        displayName: assignment.display_name,
        avatarUrl: assignment.avatar_url,
      });
      assigneesByRound.set(key, list);
    }

    return rows.map((row) => {
      const photoItems: GeoPhotoDto[] =
        row.photo_id !== null && row.photo_url !== null
          ? [{ id: row.photo_id, url: row.photo_url }]
          : [];
      const review: GeoReviewDto | null =
        row.review_round > 0
          ? {
              round: row.review_round,
              dueAt: row.review_due_at ? toIso(row.review_due_at) : null,
              approvedAt: row.approved_at ? toIso(row.approved_at) : null,
              approvedBy: row.approved_by_user_id
                ? {
                    id: row.approved_by_user_id,
                    displayName: row.approved_by_name ?? 'Неизвестный',
                    avatarUrl: row.approved_by_avatar_url,
                  }
                : null,
              assignees:
                assigneesByRound.get(`${row.id}:${row.review_round}`) ?? [],
            }
          : null;

      return {
        type: 'Feature' as const,
        id: row.id,
        geometry: JSON.parse(row.geometry) as GeoGeometry,
        properties: {
          id: row.id,
          name: row.name,
          type: {
            code: row.type_code,
            name: row.type_name,
            geometryKind: row.geometry_kind,
            icon: row.icon,
            color: row.color,
            sortOrder: row.sort_order,
          },
          author: {
            id: row.author_user_id,
            displayName: row.author_name,
            avatarUrl: row.author_avatar_url,
          },
          createdAt: toIso(row.created_at),
          updatedAt: toIso(row.updated_at),
          description: row.description,
          lengthMeters:
            row.length_m === null || row.length_m === undefined
              ? null
              : Number(row.length_m),
          photos: photoItems.map((photo) => photo.url),
          photoItems,
          review,
          trip: null,
        },
      };
    });
  }

  private async assertGroup(
    userId: string,
    code: typeof USER_GROUP.topographers,
    message: string,
  ): Promise<void> {
    const ok = await this.groups.isMember(userId, code);
    if (!ok) throw new ForbiddenException(message);
  }

  private async assertLineType(
    raw: string | undefined,
  ): Promise<{ id: string; code: string; name: string }> {
    const code = (raw ?? '').trim();
    if (code === '') throw new BadRequestException('Укажите тип трека');

    const rows = await this.dataSource.query<
      Array<{ id: string; code: string; name: string; geometry_kind: string }>
    >(
      `SELECT id::text AS id, code, name, geometry_kind
         FROM geo_types WHERE code = $1`,
      [code],
    );
    const row = rows[0];
    if (!row) throw new BadRequestException(`Неизвестный тип трека: ${code}`);
    if (row.geometry_kind !== 'line') {
      throw new BadRequestException('Трек должен быть линейного типа');
    }
    if (NON_CREATABLE_LINE_TYPES.includes(row.code)) {
      throw new BadRequestException(
        'Трек этого типа создаётся в другом разделе',
      );
    }

    return { id: row.id, code: row.code, name: row.name };
  }

  /** Точечный тип по коду; линии и неизвестные коды — понятная ошибка. */
  private async assertPointType(
    raw: string | undefined,
  ): Promise<{ id: string; code: string; name: string }> {
    const code = (raw ?? '').trim();
    if (code === '') throw new BadRequestException('Укажите тип точки');

    const rows = await this.dataSource.query<
      Array<{ id: string; code: string; name: string; geometry_kind: string }>
    >(
      `SELECT id::text AS id, code, name, geometry_kind
         FROM geo_types WHERE code = $1`,
      [code],
    );
    const row = rows[0];
    if (!row) throw new BadRequestException(`Неизвестный тип точки: ${code}`);
    if (row.geometry_kind !== 'point') {
      throw new BadRequestException('Точка должна быть точечного типа');
    }
    return { id: row.id, code: row.code, name: row.name };
  }

  /** Тип трека по id — для правки, когда typeCode не передан. */
  private async typeById(
    id: string,
  ): Promise<{ id: string; code: string; name: string }> {
    const rows = await this.dataSource.query<
      Array<{ id: string; code: string; name: string }>
    >(
      `SELECT id::text AS id, code, name FROM geo_types WHERE id = $1`,
      [id],
    );
    const row = rows[0];
    if (!row) throw new BadRequestException('Тип трека не найден');
    return row;
  }

  private normalizeDescriptionForCreate(
    raw: string | undefined,
  ): string | null {
    const text = (raw ?? '').trim();
    if (text === '') return null;
    if (text.length > 5000) {
      throw new BadRequestException('Описание — не длиннее 5000 символов');
    }
    return text;
  }

  private parsePhotoIds(raw: string | undefined): string[] {
    if (raw === undefined || raw.trim() === '') return [];
    const ids = raw
      .split(',')
      .map((value) => value.trim())
      .filter((value) => value.length > 0);
    const uuid =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    if (ids.some((value) => !uuid.test(value))) {
      throw new BadRequestException('Некорректный список фото для удаления');
    }
    return [...new Set(ids.map((value) => value.toLowerCase()))];
  }

  /**
   * Не дать автору создать полный дубль своей линии (18.12.2026;
   * только 100% с 25.12.2026).
   *
   * Сравниваем только с линиями этого же автора: чужая линия — не повод
   * отказывать, а визуально похожая лыжня поверх прошлогодней дороги
   * имеет другие точки и тоже не блокируется. Отказ только если все
   * уникальные точки нового трека точно совпали с одной из его линий:
   * частичное наложение своих неутверждённых треков — часть схемы «Троп»,
   * такие участки сливаются при утверждении и не считаются дублем.
   * Подрезанный фрагмент по-прежнему даёт 100%. При правке геометрии
   * исключаем сам трек.
   */
  private async assertNoDuplicateOwnLine(
    manager: EntityManager,
    userId: string,
    geometry: GeoGeometry,
    excludeId?: string,
  ): Promise<void> {
    if (geometry.type !== 'LineString' && geometry.type !== 'MultiLineString') {
      return;
    }
    const params: unknown[] = [userId];
    let excludeSql = '';
    if (excludeId !== undefined) {
      params.push(excludeId);
      excludeSql = ` AND g.id <> $${params.length}::bigint`;
    }
    const rows = (await manager.query(
      `SELECT g.id::text AS id, g.name AS name,
              ST_AsGeoJSON(g.geom, 17) AS geometry
         FROM geo_objects g
         JOIN geo_types t ON t.id = g.type_id
        WHERE g.author_user_id = $1
          AND t.geometry_kind = 'line'${excludeSql}`,
      params,
    )) as Array<{ id: string; name: string; geometry: string }>;

    const ownLines: OwnLineGeometry[] = [];
    for (const row of rows) {
      const parsed = parseLineGeometry(row.geometry);
      if (parsed) {
        ownLines.push({ id: row.id, name: row.name, geometry: parsed });
      }
    }

    const match = findDuplicateOwnLine(geometry, ownLines);
    if (!match) return;
    const percent = Math.round(match.ratio * 100);
    throw new ConflictException(
      `Трек совпадает с вашей линией «${match.name}» на ${percent}% ` +
        `(${match.matched} из ${match.total} точек) — дублировать свои треки нельзя`,
    );
  }

  /**
   * Не дать создать точку с теми же координатами, что уже есть (18.12.2026).
   *
   * Сравниваем точные числа `ST_X`/`ST_Y`, а не расстояние и не округление:
   * заказчик сказал «полное совпадение координат». Проверяем все точки,
   * независимо от автора и типа.
   */
  private async assertNoDuplicatePoint(
    manager: EntityManager,
    coordinates: [number, number],
    excludeId?: string,
  ): Promise<void> {
    const [lon, lat] = coordinates;
    const params: unknown[] = [lon, lat];
    let excludeSql = '';
    if (excludeId !== undefined) {
      params.push(excludeId);
      excludeSql = ` AND g.id <> $${params.length}::bigint`;
    }
    const rows = (await manager.query(
      `SELECT g.id::text AS id, g.name
         FROM geo_objects g
        WHERE GeometryType(g.geom) = 'POINT'
          AND ST_X(g.geom) = $1
          AND ST_Y(g.geom) = $2${excludeSql}
        LIMIT 1`,
      params,
    )) as Array<{ id: string; name: string }>;
    if (rows[0]) {
      throw new ConflictException(
        `Точка с такими координатами уже есть: «${rows[0].name}»`,
      );
    }
  }

  /**
   * Проверить, что трек существует, линейный и принадлежит автору
   * (25.12.2026). Нужно и точке из трека (`track_id`), и развилке: чужую
   * линию нельзя обрастать своими точками и служебными развилками.
   */
  private async assertOwnLineTrack(
    manager: EntityManager,
    userId: string,
    trackId: string,
  ): Promise<{ approvedAt: Date | null }> {
    if (!/^\d{1,18}$/.test(trackId)) {
      throw new BadRequestException('Некорректный id трека');
    }
    const rows = (await manager.query(
      `SELECT g.id::text AS id, g.author_user_id AS "authorUserId",
              g.approved_at AS "approvedAt",
              t.geometry_kind AS "geometryKind"
         FROM geo_objects g
         JOIN geo_types t ON t.id = g.type_id
        WHERE g.id = $1`,
      [trackId],
    )) as Array<{
      id: string;
      authorUserId: string;
      approvedAt: Date | string | null;
      geometryKind: string;
    }>;
    const row = rows[0];
    if (!row || row.geometryKind !== 'line') {
      throw new BadRequestException('Трек не найден');
    }
    if (row.authorUserId !== userId) {
      throw new ForbiddenException('Это чужой трек');
    }
    return {
      approvedAt:
        row.approvedAt === null || row.approvedAt === undefined
          ? null
          : new Date(row.approvedAt),
    };
  }

  /**
   * Прочитать источник точки (18.12.2026): KMZ/KML с ровно одной точкой
   * или ссылку nakarte ровно с одной точкой.
   *
   * Настоящий KMZ разбирает браузер и присылает сгенерированный KML с
   * выбранной точкой; сервер только проверяет, что точка одна. Ссылка
   * nakarte — либо `nktp=широта/долгота/подпись`, либо `nktl` с треком,
   * в котором ровно одна точка (19.12.2026: на nakarte точку нередко
   * сохраняют «треком» из одной путевой точки, а ссылка при этом содержит
   * только `nktl`). Несколько точек и линия — «сложный объект», а не точка.
   */
  private async resolvePointSource(
    nakarteUrl: string | undefined,
    file: Express.Multer.File | undefined,
    sourceFormat?: 'gpx' | 'kml' | 'kmz',
  ): Promise<{
    geometry: { type: 'Point'; coordinates: [number, number] };
    elevationProfile: ElevationProfile | null;
    photos: TrackFilePhoto[];
    source: 'nakarte' | 'kml' | 'kmz';
  }> {
    const hasFile = file !== undefined && file.size > 0;
    const link = (nakarteUrl ?? '').trim();
    const hasLink = link !== '';

    if (hasFile && hasLink) {
      throw new BadRequestException(
        'Выберите один источник точки: KMZ/KML-файл или ссылку nakarte',
      );
    }
    if (!hasFile && !hasLink) {
      throw new BadRequestException(
        'Приложите KMZ/KML-файл или ссылку nakarte',
      );
    }

    if (hasFile) {
      if (file!.size > MAX_UPLOAD_BYTES) {
        throw new PayloadTooLargeException('Файл точки слишком большой');
      }
      let parsed;
      try {
        parsed = parseTrackFile(file!.buffer, file!.originalname ?? '');
      } catch (error) {
        throw new BadRequestException(
          error instanceof Error
            ? error.message
            : 'Не удалось прочитать файл точки',
        );
      }
      if (parsed.points.length === 0) {
        throw new BadRequestException(
          parsed.segments.length > 0
            ? 'В файле нет точки — это линия, а не точка'
            : 'В файле нет точки',
        );
      }
      if (parsed.points.length > 1) {
        throw new BadRequestException(
          'В файле несколько точек — выберите одну',
        );
      }
      const point = parsed.points[0]!;
      return {
        geometry: { type: 'Point', coordinates: [point.lng, point.lat] },
        elevationProfile: buildElevationProfile([
          [parsed.pointElevations[0] ?? null],
        ]),
        photos: parsed.photos,
        source: sourceFormat === 'kmz' || sourceFormat === 'kml'
          ? sourceFormat
          : parsed.format === 'kmz'
            ? 'kmz'
            : 'kml',
      };
    }

    const errors: string[] = [];
    const parsedLink = parseNakarteLink(link, errors);
    if (parsedLink === null) {
      throw new BadRequestException(
        'Ошибка, это сложный объект, а не точка',
      );
    }

    let coordinates: { lat: number; lng: number } | null = null;

    if (
      parsedLink.pointCount === 1 &&
      parsedLink.point !== null &&
      parsedLink.trackId === null
    ) {
      coordinates = {
        lat: parsedLink.point.lat,
        lng: parsedLink.point.lng,
      };
    } else if (parsedLink.pointCount === 0 && parsedLink.trackId !== null) {
      // Точка на nakarte может быть сохранена треком (`nktl`): один
      // фрагмент с одной путевой точкой и без линии. Ходим за ним тем же
      // сервисом, что и за треками походов.
      const tracks = await this.nakarteTracks.resolveGeometry(
        parsedLink.trackId,
      );
      if (tracks === null) {
        throw new BadRequestException(
          'Не удалось получить точку из nakarte — попробуйте ещё раз или загрузите KMZ/KML',
        );
      }
      coordinates = singleTrackPoint(tracks);
    }

    if (coordinates === null) {
      throw new BadRequestException(
        'Ошибка, это сложный объект, а не точка',
      );
    }

    return {
      geometry: {
        type: 'Point',
        coordinates: [coordinates.lng, coordinates.lat],
      },
      // Nakarte высот в ссылке/треке не отдаёт — профиль не выдумываем.
      elevationProfile: null,
      photos: [],
      source: 'nakarte',
    };
  }

  /**
   * Прочитать источник трека: файл GPX/KML/KMZ или ссылку nakarte.
   * Геометрия — только линии; фото возвращаются отдельно (KMZ).
   */
  private async resolveTrackSource(
    nakarteUrl: string | undefined,
    file: Express.Multer.File | undefined,
    sourceFormat?: 'gpx' | 'kml' | 'kmz',
  ): Promise<{
    geometry: GeoGeometry;
    elevationProfile: ElevationProfile | null;
    photos: TrackFilePhoto[];
    source: 'nakarte' | 'gpx' | 'kml' | 'kmz';
  }> {
    const hasFile = file !== undefined && file.size > 0;
    const link = (nakarteUrl ?? '').trim();
    const hasLink = link !== '';

    if (hasFile && hasLink) {
      throw new BadRequestException(
        'Выберите один источник трека: GPX/KMZ-файл или ссылку nakarte',
      );
    }
    if (!hasFile && !hasLink) {
      throw new BadRequestException(
        'Приложите GPX/KMZ-файл или ссылку nakarte',
      );
    }

    let segments: [number, number][][];
    let segmentElevations: TrackElevation[][] | null = null;
    let photos: TrackFilePhoto[] = [];
    let source: 'nakarte' | 'gpx' | 'kml' | 'kmz';

    if (hasFile) {
      if (file!.size > MAX_UPLOAD_BYTES) {
        throw new PayloadTooLargeException('Файл трека слишком большой');
      }
      let parsed;
      try {
        parsed = parseTrackFile(file!.buffer, file!.originalname ?? '');
      } catch (error) {
        throw new BadRequestException(
          error instanceof Error
            ? error.message
            : 'Не удалось прочитать файл трека',
        );
      }
      segments = parsed.segments.map((segment) =>
        segment.map((point) => [point.lng, point.lat] as [number, number]),
      );
      segmentElevations = parsed.segmentElevations;
      photos = parsed.photos;
      // Браузер разбирает KMZ сам и присылает только геометрию в виде KML;
      // исходный формат нужен истории, а не разбору.
      source = sourceFormat ?? parsed.format;
    } else {
      const url = normalizeTrackUrl(link);
      const keys = extractTrackKeys(url);
      if (keys.length !== 1) {
        throw new BadRequestException(
          'В ссылке должен быть ровно один трек: скопируйте ссылку на него в nakarte',
        );
      }
      const tracks = await this.nakarteTracks.resolveGeometry(keys[0]!);
      if (tracks === null || tracks.length === 0) {
        throw new BadRequestException(
          'Не удалось получить геометрию трека из nakarte — попробуйте ещё раз или загрузите GPX/KMZ',
        );
      }
      if (tracks.length > 1) {
        throw new BadRequestException(
          'В ссылке несколько треков — оставьте один и скопируйте ссылку заново',
        );
      }
      segments = tracks[0]!.segments.map((segment) =>
        segment.map((point) => [point.lng, point.lat] as [number, number]),
      );
      source = 'nakarte';
    }

    // Предварительная обработка трека «Троп» (25.12.2026): проход
    // «туда-обратно» (A→B→A или сегменты A→B + B→A) сохраняем одной линией,
    // чтобы на карте и в топологии не было задвоенного пути. Это только
    // гео-треки: маршруты и треки походов своим парсером не меняются.
    const collapsed = collapseOutAndBack(
      segments.map((segment) =>
        segment.map(([lng, lat]) => ({ lat, lng })),
      ),
      segmentElevations ?? undefined,
    );
    segments = collapsed.segments.map((segment) =>
      segment.map(
        (point) => [point.lng, point.lat] as [number, number],
      ),
    );
    if (segmentElevations !== null && collapsed.segmentElevations) {
      segmentElevations = collapsed.segmentElevations;
    }

    // Сегменты короче двух вершин геометрией не становятся, поэтому высоты
    // фильтруем теми же индексами — компонент профиля должен совпадать
    // с компонентом геометрии.
    const keptSegments: [number, number][][] = [];
    const keptElevations: TrackElevation[][] = [];
    for (let index = 0; index < segments.length; index += 1) {
      const coordinates = segments[index]!;
      if (coordinates.length < 2) continue;
      keptSegments.push(coordinates);
      keptElevations.push(
        segmentElevations?.[index] ?? coordinates.map(() => null),
      );
    }
    segments = keptSegments;
    if (segments.length === 0) {
      throw new BadRequestException(
        'В треке нет линии: нужны хотя бы две точки в сегменте',
      );
    }

    const geometry: GeoGeometry =
      segments.length === 1
        ? { type: 'LineString', coordinates: segments[0]! }
        : { type: 'MultiLineString', coordinates: segments };

    return {
      geometry,
      // Nakarte высот не отдаёт; файл без единой высоты даёт SQL NULL.
      elevationProfile:
        segmentElevations === null
          ? null
          : buildElevationProfile(keptElevations),
      photos,
      source,
    };
  }

  /** Выбрать одно фото из KMZ по имени/пути или номеру; без выбора — только если оно одно. */
  private pickKmzPhoto(
    photos: TrackFilePhoto[],
    selector: string | undefined,
  ): TrackFilePhoto | null {
    const value = (selector ?? '').trim();
    if (value !== '') {
      const byName =
        photos.find((photo) => photo.name === value) ??
        photos.find((photo) => photo.path === value);
      if (byName) return byName;
      if (/^\d+$/.test(value)) {
        const index = Number(value);
        if (index >= 0 && index < photos.length) return photos[index]!;
      }
      throw new BadRequestException('Выбранное фото не найдено в KMZ');
    }
    return photos.length === 1 ? photos[0]! : null;
  }

  /** Обернуть фото из KMZ в multer-подобный объект для общей обработки. */
  private kmzPhotoFile(photo: TrackFilePhoto): Express.Multer.File {
    let mimetype = 'image/png';
    if (photo.data[0] === 0xff && photo.data[1] === 0xd8) {
      mimetype = 'image/jpeg';
    } else if (
      photo.data.subarray(0, 4).toString('ascii') === 'RIFF' &&
      photo.data.subarray(8, 12).toString('ascii') === 'WEBP'
    ) {
      mimetype = 'image/webp';
    }
    return {
      buffer: photo.data,
      size: photo.data.length,
      mimetype,
      originalname: photo.name,
    } as Express.Multer.File;
  }


  /** До трёх случайных топографов, кроме автора трека. */
  private async pickAssignees(
    manager: EntityManager,
    authorUserId: string,
  ): Promise<Assignee[]> {
    return this.pickTopographers(manager, [authorUserId]);
  }

  /**
   * До трёх случайных топографов, кроме перечисленных людей.
   *
   * Без предпочтений прежним проверяющим: круг каждый раз собирается
   * заново случайно. Виртуальные и удалённые не годятся.
   */
  private async pickTopographers(
    manager: EntityManager,
    excludedUserIds: readonly string[],
  ): Promise<Assignee[]> {
    const rows = await manager.query(
      `SELECT u.id::text AS id, u.display_name AS "displayName"
         FROM user_group_members m
         JOIN users u ON u.id = m.user_id
        WHERE m.group_code = $1
          AND u.deleted_at IS NULL
          AND u.is_virtual = false
          AND NOT (u.id = ANY($2::uuid[]))
        ORDER BY random()
        LIMIT 3`,
      [USER_GROUP.topographers, excludedUserIds],
    );
    return rows as Assignee[];
  }

  /**
   * Порог 38 км одобренных треков делает автора топографом (18.12.2026).
   *
   * Сумма считается по всем утверждённым линиям автора в PostGIS. Срабатывает
   * один раз: отметка в `geo_topographer_promotions` не даёт показать
   * сообщение повторно. Уже топографу сообщение не показываем — он и так
   * проверяет. Текст согласован с полом из профиля.
   */
  private async maybePromoteTopographer(
    manager: EntityManager,
    authorUserId: string,
    triggerGeoObjectId: string,
    triggerGeoObjectName: string,
  ): Promise<string[]> {
    const member = await manager.query(
      `SELECT 1 FROM user_group_members
        WHERE group_code = $1 AND user_id = $2`,
      [USER_GROUP.topographers, authorUserId],
    );
    if (member.length > 0) return [];

    const totals = await manager.query(
      `SELECT COALESCE(SUM(ST_Length(g.geom::geography)), 0)::double precision AS total
         FROM geo_objects g
         JOIN geo_types t ON t.id = g.type_id
        WHERE g.author_user_id = $1
          AND g.approved_at IS NOT NULL
          AND t.geometry_kind = 'line'`,
      [authorUserId],
    );
    const total = Number(
      (totals[0] as { total: number | string } | undefined)?.total ?? 0,
    );
    if (total < TOPOGRAPHER_MILESTONE_METERS) return [];

    const marked = await manager.query(
      `INSERT INTO geo_topographer_promotions (user_id)
       VALUES ($1)
       ON CONFLICT (user_id) DO NOTHING
       RETURNING user_id`,
      [authorUserId],
    );
    if (marked.length === 0) return [];

    await manager.query(
      `INSERT INTO user_group_members (group_code, user_id)
       VALUES ($1, $2)
       ON CONFLICT DO NOTHING`,
      [USER_GROUP.topographers, authorUserId],
    );

    const userRows = await manager.query<
      Array<{ gender: string | null }>
    >(`SELECT gender FROM users WHERE id = $1`, [authorUserId]);
    const gender = userRows[0]?.gender;
    const text =
      gender === 'f'
        ? 'А ты оказалась достаточно адекватной. Теперь мы будем обращаться к тебе для проверки других троповедов. Спасибо за работу.'
        : 'А ты оказался достаточно адекватным. Теперь мы будем обращаться к тебе для проверки других троповедов. Спасибо за работу.';
    const recipients = await this.notifications.notifyGeoTopographerPromoted(
      manager,
      { userId: authorUserId, text },
    );
    await this.writeHistory(manager, {
      event: 'geo_topographer_promoted',
      actorUserId: null,
      actorName: 'Система',
      geoObjectId: triggerGeoObjectId,
      geoObjectName: triggerGeoObjectName,
      details: {
        userId: authorUserId,
        totalMeters: Math.round(total),
        text,
      },
    });
    return recipients;
  }

  private async userName(
    manager: EntityManager,
    userId: string,
  ): Promise<string> {
    const rows = await manager.query(
      `SELECT display_name FROM users WHERE id = $1`,
      [userId],
    );
    return (rows[0]?.display_name as string | undefined) ?? 'Неизвестный';
  }

  /** Пол человека для системных строк «изменил/изменила» (19.12.2026). */
  private async userGender(
    manager: EntityManager,
    userId: string,
  ): Promise<UserGender | null> {
    const rows = await manager.query(
      `SELECT gender FROM users WHERE id = $1`,
      [userId],
    );
    return (rows[0]?.gender as UserGender | undefined) ?? null;
  }

  private async writeReviewAssigned(
    manager: EntityManager,
    geoObjectId: string,
    geoObjectName: string,
    actorUserId: string | null,
    actorName: string,
    round: number,
    assignees: readonly Assignee[],
  ): Promise<void> {
    await this.writeHistory(manager, {
      event: 'geo_review_assigned',
      actorUserId,
      actorName,
      geoObjectId,
      geoObjectName,
      details: {
        round,
        dueAt: new Date(Date.now() + REVIEW_DAYS * 24 * 60 * 60 * 1000).toISOString(),
        topographerIds: assignees.map((assignee) => assignee.id),
        topographerNames: assignees.map((assignee) => assignee.displayName),
      },
    });
  }

  private async writeHistory(
    manager: EntityManager,
    params: {
      event: string;
      actorUserId: string | null;
      actorName: string;
      geoObjectId: string;
      geoObjectName: string;
      details: Record<string, unknown>;
    },
  ): Promise<void> {
    await manager.getRepository(ProjectHistoryEntry).save({
      event: params.event,
      actorUserId: params.actorUserId,
      actorName: params.actorName,
      objectId: null,
      objectName: null,
      geoObjectId: params.geoObjectId,
      geoObjectName: params.geoObjectName,
      details: params.details,
    });
  }
}

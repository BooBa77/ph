import {
  BadRequestException,
  Injectable,
  PayloadTooLargeException,
} from '@nestjs/common';
import { DataSource } from 'typeorm';

import { GeoQueryDto } from './dto/geo-query.dto';
import { renderGeoGpx } from './geo-gpx';
import type {
  GeoFeatureCollectionDto,
  GeoFeatureDto,
  GeoGeometry,
  GeoGeometryKind,
  GeoTypeDto,
} from './geo.types';

/** Предел объектов в одном GPX: больше — предупреждаем и просим сузить окно. */
export const MAX_EXPORT_OBJECTS = 500;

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
  type_code: string;
  type_name: string;
  geometry_kind: GeoGeometryKind;
  icon: string;
  color: string;
  sort_order: number;
  geometry: string;
}

interface PhotoRow {
  object_id: string;
  url: string;
  sort_order: number;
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
 * Разобрать коды типов через запятую. `null` — фильтра нет (все типы).
 * Пустая строка или только запятые трактуются как «все»: фронт в этом
 * случае сам ничего не запрашивает, а ручной вызов не должен получать 500.
 */
export function parseTypeCodes(raw: string | undefined): string[] | null {
  if (raw === undefined) return null;
  const codes = raw
    .split(',')
    .map((code) => code.trim())
    .filter((code) => code.length > 0);
  if (codes.length === 0) return null;
  return [...new Set(codes)];
}

const toIso = (value: Date | string): string =>
  value instanceof Date ? value.toISOString() : new Date(value).toISOString();

/**
 * Чтение гео-слоя «Треки и маршруты» (15.12.2026).
 *
 * Только чтение: на этом шаге нет ни создания, ни правки, ни рисования.
 * Данные отдаются GeoJSON-ом по bbox видимого окна; фильтр по типам —
 * набор кодов. GPX собирается на сервере из той же выборки, чтобы экспорт
 * и карта не расходились.
 *
 * Чтение идёт сырым SQL: PostGIS-функции (`ST_Intersects`,
 * `ST_MakeEnvelope`, `ST_AsGeoJSON`) в QueryBuilder описывать длиннее,
 * чем полезно, а параметры всё равно передаются через `$1…$5`.
 */
@Injectable()
export class GeoService {
  constructor(private readonly dataSource: DataSource) {}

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

  /** Объекты, пересекающие окно, с учётом фильтра типов. */
  async listObjects(query: GeoQueryDto): Promise<GeoFeatureCollectionDto> {
    const bbox = parseBbox(query.bbox);
    const typeCodes = parseTypeCodes(query.types);
    const features = await this.selectFeatures(bbox, typeCodes);

    return { type: 'FeatureCollection', features };
  }

  /**
   * Один GPX по объектам окна и фильтров.
   *
   * Если объектов больше `MAX_EXPORT_OBJECTS`, отвечаем 413 с понятным
   * текстом: лучше попросить сузить окно, чем отдать файл, который не
   * откроется на телефоне или в навигаторе.
   */
  async exportGpx(query: GeoQueryDto): Promise<string> {
    const bbox = parseBbox(query.bbox);
    const typeCodes = parseTypeCodes(query.types);
    const features = await this.selectFeatures(bbox, typeCodes);

    if (features.length > MAX_EXPORT_OBJECTS) {
      throw new PayloadTooLargeException(
        `В видимой области ${features.length} объектов — больше предела ` +
          `${MAX_EXPORT_OBJECTS} для одного GPX. Приблизьте карту или ` +
          'снимите часть фильтров.',
      );
    }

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
   * Выборка объектов с фото. Фото читаются одним запросом на все объекты,
   * а не по запросу на карточку: карточка может быть открыта кликом по
   * любому объекту, и «догрузить потом» здесь не нужно.
   */
  private async selectFeatures(
    bbox: GeoBbox,
    typeCodes: string[] | null,
  ): Promise<GeoFeatureDto[]> {
    const params: unknown[] = [
      bbox.minLon,
      bbox.minLat,
      bbox.maxLon,
      bbox.maxLat,
    ];
    let typeFilter = '';
    if (typeCodes !== null) {
      params.push(typeCodes);
      typeFilter = ` AND "t"."code" = ANY($5::text[])`;
    }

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
        "t"."code" AS "type_code",
        "t"."name" AS "type_name",
        "t"."geometry_kind" AS "geometry_kind",
        "t"."icon" AS "icon",
        "t"."color" AS "color",
        "t"."sort_order" AS "sort_order",
        ST_AsGeoJSON("g"."geom") AS "geometry"
      FROM "geo_objects" "g"
      JOIN "geo_types" "t" ON "t"."id" = "g"."type_id"
      JOIN "users" "u" ON "u"."id" = "g"."author_user_id"
      WHERE ST_Intersects(
        "g"."geom",
        ST_MakeEnvelope(
          $1::double precision,
          $2::double precision,
          $3::double precision,
          $4::double precision,
          4326
        )
      )${typeFilter}
      ORDER BY "g"."id"
    `,
      params,
    );

    if (rows.length === 0) return [];

    const ids = rows.map((row) => row.id);
    const photos = await this.dataSource.query<PhotoRow[]>(
      `
      SELECT "object_id"::text AS "object_id", "url", "sort_order"
        FROM "geo_object_photos"
       WHERE "object_id" = ANY($1::bigint[])
       ORDER BY "object_id", "sort_order", "id"
    `,
      [ids],
    );

    const photosByObject = new Map<string, string[]>();
    for (const photo of photos) {
      const list = photosByObject.get(photo.object_id) ?? [];
      list.push(photo.url);
      photosByObject.set(photo.object_id, list);
    }

    return rows.map((row) => ({
      type: 'Feature',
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
        },
        createdAt: toIso(row.created_at),
        updatedAt: toIso(row.updated_at),
        description: row.description,
        photos: photosByObject.get(row.id) ?? [],
      },
    }));
  }
}

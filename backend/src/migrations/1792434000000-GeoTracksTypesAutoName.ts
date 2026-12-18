import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Справочник типов «Троп» и автоназвание объектов (17.12.2026, миграция 140).
 *
 * Линейные типы приведены к заказанному списку: «Дорога», «Дорога заросшая»,
 * «Тропа торная», «Тропка», «Экотропа», «Лыжня»; в фильтре живут ещё
 * «Маршрут» и «Поход» (они приходят из других разделов). Точечные —
 * «Стоянка», «Мост», «Брод», «Изба», «Источник», «Кордон», «Загадка».
 * У точек обновлены иконки: `bottle`, `barrier`, `question`; у «Источника»
 * капля заменена бутылкой.
 *
 * `seed:geo-demo` на прод не запускается, поэтому справочник должен
 * появиться именно миграцией. Лишние демо-типы (например, `double_track`)
 * удаляются вместе с их тестовыми объектами: на момент этого шага
 * гео-слой ещё не выкатывался, а на dev тестовые гео-данные ценности не
 * представляют. Связанные чаты/фото/назначения уходят каскадом.
 *
 * `geo_objects.name_is_auto` отличает имя, собранное сервером, от старых
 * ручных имён. При смене типа автоимя пересобирается, ручное — остаётся.
 */
interface GeoTypeSeed {
  code: string;
  name: string;
  geometryKind: 'line' | 'point';
  icon: string;
  color: string;
  sortOrder: number;
}

const GEO_TYPES: GeoTypeSeed[] = [
  { code: 'road', name: 'Дорога', geometryKind: 'line', icon: 'road', color: '#78716c', sortOrder: 10 },
  { code: 'overgrown_road', name: 'Дорога заросшая', geometryKind: 'line', icon: 'road', color: '#4d7c0f', sortOrder: 20 },
  { code: 'packed_trail', name: 'Тропа торная', geometryKind: 'line', icon: 'route', color: '#b45309', sortOrder: 30 },
  { code: 'trail', name: 'Тропка', geometryKind: 'line', icon: 'route', color: '#b45309', sortOrder: 40 },
  { code: 'ecotrail', name: 'Экотропа', geometryKind: 'line', icon: 'leaf', color: '#15803d', sortOrder: 50 },
  { code: 'ski_track', name: 'Лыжня', geometryKind: 'line', icon: 'snowflake', color: '#0284c7', sortOrder: 60 },
  { code: 'route', name: 'Маршрут', geometryKind: 'line', icon: 'map-2', color: '#7c3aed', sortOrder: 70 },
  { code: 'trip', name: 'Поход', geometryKind: 'line', icon: 'backpack', color: '#0d9488', sortOrder: 80 },
  { code: 'camp', name: 'Стоянка', geometryKind: 'point', icon: 'tent', color: '#15803d', sortOrder: 100 },
  { code: 'bridge', name: 'Мост', geometryKind: 'point', icon: 'bridge', color: '#475569', sortOrder: 110 },
  { code: 'ford', name: 'Брод', geometryKind: 'point', icon: 'waves', color: '#0f766e', sortOrder: 120 },
  { code: 'hut', name: 'Изба', geometryKind: 'point', icon: 'home', color: '#92400e', sortOrder: 130 },
  { code: 'spring', name: 'Источник', geometryKind: 'point', icon: 'bottle', color: '#0369a1', sortOrder: 140 },
  { code: 'cordon', name: 'Кордон', geometryKind: 'point', icon: 'barrier', color: '#be123c', sortOrder: 150 },
  { code: 'riddle', name: 'Загадка', geometryKind: 'point', icon: 'question', color: '#a21caf', sortOrder: 160 },
];

export class GeoTracksTypesAutoName1792434000000
  implements MigrationInterface
{
  name = 'GeoTracksTypesAutoName1792434000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "geo_objects"
        ADD COLUMN "name_is_auto" boolean NOT NULL DEFAULT false
    `);

    for (const type of GEO_TYPES) {
      await queryRunner.query(
        `INSERT INTO "geo_types"
           ("code", "name", "geometry_kind", "icon", "color", "sort_order")
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT ("code") DO UPDATE SET
           "name" = EXCLUDED."name",
           "geometry_kind" = EXCLUDED."geometry_kind",
           "icon" = EXCLUDED."icon",
           "color" = EXCLUDED."color",
           "sort_order" = EXCLUDED."sort_order"`,
        [
          type.code,
          type.name,
          type.geometryKind,
          type.icon,
          type.color,
          type.sortOrder,
        ],
      );
    }

    await queryRunner.query(
      `DELETE FROM "geo_objects" g
        WHERE g."type_id" IN (
          SELECT t."id" FROM "geo_types" t WHERE t."code" <> ALL($1::text[])
        )`,
      [GEO_TYPES.map((type) => type.code)],
    );
    await queryRunner.query(
      `DELETE FROM "geo_types" t WHERE t."code" <> ALL($1::text[])`,
      [GEO_TYPES.map((type) => type.code)],
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "geo_objects" DROP COLUMN IF EXISTS "name_is_auto"`,
    );
    await queryRunner.query(
      `DELETE FROM "geo_types" t
        WHERE t."code" = ANY($1::text[])
          AND NOT EXISTS (
            SELECT 1 FROM "geo_objects" g WHERE g."type_id" = t."id"
          )`,
      [GEO_TYPES.map((type) => type.code)],
    );
  }
}

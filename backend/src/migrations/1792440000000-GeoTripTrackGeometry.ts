import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * «Тропы», шаг 7 (18.12.2026, миграция 146).
 *
 * Геометрия треков похода — в PostGIS. До этого шага трек похода жил
 * своим GPX-файлом в uploads, а карта «Гостевой» собиралась чтением этих
 * файлов; «Тропам» нечего было показать, кроме собственных `geo_objects`.
 * Теперь у строки `trip_tracks` есть `geom` (SRID 4326), и она же —
 * единственный источник геометрии и для «Гостевой», и для типа «Поход»
 * в «Тропах». Свойства (имя похода, обложка, даты, состав) не копируются:
 * «Тропы» читают их из `trips` по `trip_id`, а геометрия остаётся в
 * `trip_tracks` — дублей нет.
 *
 * Колонка `nullable`: старые треки могли не иметь файла или ссылки
 * (nakarte не ответил), а ленивое дозаполнение идёт из сервиса. CHECK
 * пропускает `NULL`, но не даёт положить в колонку точку или полигон.
 * GiST-индекс нужен выборке по bbox видимого окна карты, как у
 * `geo_objects`.
 *
 * Гранты `ph_app` не выдаются: права на таблицу `trip_tracks` даны ещё
 * миграцией 130 целиком, а табличная привилегия распространяется на новые
 * колонки.
 */
export class GeoTripTrackGeometry1792440000000 implements MigrationInterface {
  name = 'GeoTripTrackGeometry1792440000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "trip_tracks"
        ADD COLUMN "geom" geometry(Geometry,4326)
    `);
    await queryRunner.query(`
      ALTER TABLE "trip_tracks"
        ADD CONSTRAINT "chk_trip_tracks_geom_type" CHECK (
          "geom" IS NULL OR GeometryType("geom") IN ('LINESTRING', 'MULTILINESTRING')
        )
    `);
    await queryRunner.query(
      `CREATE INDEX "IDX_trip_tracks_geom" ON "trip_tracks" USING GIST ("geom")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP INDEX IF EXISTS "IDX_trip_tracks_geom"`,
    );
    await queryRunner.query(
      `ALTER TABLE "trip_tracks" DROP CONSTRAINT IF EXISTS "chk_trip_tracks_geom_type"`,
    );
    await queryRunner.query(
      `ALTER TABLE "trip_tracks" DROP COLUMN IF EXISTS "geom"`,
    );
  }
}

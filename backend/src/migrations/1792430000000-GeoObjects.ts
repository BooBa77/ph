import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Слой гео-объектов «Треков и маршрутов» (15.12.2026, миграция 136).
 *
 * Заказчик: отдельный слой, с существующей таблицей `objects`
 * (nature.baikal.ru) не смешивать. Три таблицы:
 *
 * - `geo_types` — справочник типов: код, название, вид геометрии
 *   `point`/`line`, иконка, цвет и порядок;
 * - `geo_objects` — сами объекты: тип, название, геометрия PostGIS
 *   SRID 4326, необязательное описание, автор и даты создания/правки;
 * - `geo_object_photos` — фото объекта (одно-много), путь к файлу и порядок.
 *
 * GiST-индекс по геометрии нужен для выборки по bbox видимого окна.
 * Автор, тип и дата создания обязательны; описание в схеме `NULL`-able —
 * правило «у точки ещё описание и фото» соблюдает dev-сид и будущее
 * создание объекта, а не CHECK через соседнюю таблицу фото.
 *
 * Типы и тестовые объекты сюда **не** попадают: это данные, а не схема,
 * их заливает отдельный идемпотентный dev-сид `seed:geo-demo`.
 *
 * Гранты `ph_app` — как в соседних миграциях; в dev роли может не быть.
 */
export class GeoObjects1792430000000 implements MigrationInterface {
  name = 'GeoObjects1792430000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "geo_types" (
        "id" BIGSERIAL NOT NULL,
        "code" character varying(32) NOT NULL,
        "name" character varying(100) NOT NULL,
        "geometry_kind" character varying(8) NOT NULL,
        "icon" character varying(64) NOT NULL,
        "color" character varying(16) NOT NULL,
        "sort_order" integer NOT NULL DEFAULT 0,
        CONSTRAINT "PK_geo_types" PRIMARY KEY ("id"),
        CONSTRAINT "UQ_geo_types_code" UNIQUE ("code"),
        CONSTRAINT "chk_geo_types_geometry_kind" CHECK (
          "geometry_kind" IN ('point', 'line')
        )
      )
    `);

    await queryRunner.query(`
      CREATE TABLE "geo_objects" (
        "id" BIGSERIAL NOT NULL,
        "type_id" bigint NOT NULL,
        "name" character varying(200) NOT NULL,
        "geom" geometry(Geometry,4326) NOT NULL,
        "description" text,
        "author_user_id" uuid NOT NULL,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PK_geo_objects" PRIMARY KEY ("id"),
        CONSTRAINT "chk_geo_objects_geom_type" CHECK (
          GeometryType("geom") IN ('POINT', 'LINESTRING')
        ),
        CONSTRAINT "FK_geo_objects_type" FOREIGN KEY ("type_id")
          REFERENCES "geo_types"("id") ON DELETE RESTRICT ON UPDATE NO ACTION,
        CONSTRAINT "FK_geo_objects_author" FOREIGN KEY ("author_user_id")
          REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE NO ACTION
      )
    `);

    await queryRunner.query(
      `CREATE INDEX "IDX_geo_objects_geom" ON "geo_objects" USING GIST ("geom")`,
    );

    await queryRunner.query(`
      CREATE TABLE "geo_object_photos" (
        "id" BIGSERIAL NOT NULL,
        "object_id" bigint NOT NULL,
        "url" character varying(500) NOT NULL,
        "sort_order" integer NOT NULL DEFAULT 0,
        CONSTRAINT "PK_geo_object_photos" PRIMARY KEY ("id"),
        CONSTRAINT "UQ_geo_object_photos_object_url" UNIQUE ("object_id", "url"),
        CONSTRAINT "FK_geo_object_photos_object" FOREIGN KEY ("object_id")
          REFERENCES "geo_objects"("id") ON DELETE CASCADE ON UPDATE NO ACTION
      )
    `);

    await queryRunner.query(
      `CREATE INDEX "IDX_geo_object_photos_object" ON "geo_object_photos" ("object_id")`,
    );

    await queryRunner.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ph_app') THEN
          GRANT SELECT, INSERT, UPDATE, DELETE ON "geo_types" TO ph_app;
          GRANT USAGE, SELECT ON SEQUENCE "geo_types_id_seq" TO ph_app;
          GRANT SELECT, INSERT, UPDATE, DELETE ON "geo_objects" TO ph_app;
          GRANT USAGE, SELECT ON SEQUENCE "geo_objects_id_seq" TO ph_app;
          GRANT SELECT, INSERT, UPDATE, DELETE ON "geo_object_photos" TO ph_app;
          GRANT USAGE, SELECT ON SEQUENCE "geo_object_photos_id_seq" TO ph_app;
        END IF;
      END $$;
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "geo_object_photos"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "geo_objects"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "geo_types"`);
  }
}

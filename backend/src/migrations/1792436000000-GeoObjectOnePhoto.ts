import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Одно фото у гео-объекта (18.12.2026, миграция 142).
 *
 * Шаг 3 серии «Тропы»: у каждого гео-объекта должно быть ровно одно
 * выбранное фото или ноль. До этого связь `geo_object_photos` была
 * «одно-много» с сортировкой и лимитом в коде; лимит легко обойти, а
 * «выбранное одно» на форме всё равно теряло бы остальные.
 *
 * Теперь фото — это поле `geo_objects.photo_id`, а таблица связей
 * удаляется. При переносе из нескольких старых фото остаётся первое по
 * `sort_order` (то, что показывалось первым в карточке). Строки `photos`
 * и файлы не удаляются: их могли использовать другие места, а лишние
 * теперь просто не показаны. Новые фото, загруженные формой, сохраняются
 * только выбранные — это уже работа сервиса, а не схемы.
 */
export class GeoObjectOnePhoto1792436000000 implements MigrationInterface {
  name = 'GeoObjectOnePhoto1792436000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "geo_objects" ADD COLUMN "photo_id" uuid`,
    );
    await queryRunner.query(`
      UPDATE "geo_objects" g
         SET "photo_id" = pick."photo_id"
        FROM (
          SELECT DISTINCT ON ("object_id") "object_id", "photo_id"
            FROM "geo_object_photos"
           ORDER BY "object_id", "sort_order", "id"
        ) pick
       WHERE pick."object_id" = g."id"
    `);
    await queryRunner.query(`
      ALTER TABLE "geo_objects"
        ADD CONSTRAINT "FK_geo_objects_photo" FOREIGN KEY ("photo_id")
          REFERENCES "photos"("id") ON DELETE SET NULL ON UPDATE NO ACTION
    `);
    await queryRunner.query(
      `CREATE INDEX "IDX_geo_objects_photo" ON "geo_objects" ("photo_id")`,
    );
    await queryRunner.query(`DROP TABLE "geo_object_photos"`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "geo_object_photos" (
        "id" BIGSERIAL NOT NULL,
        "object_id" bigint NOT NULL,
        "photo_id" uuid NOT NULL,
        "sort_order" integer NOT NULL DEFAULT 0,
        CONSTRAINT "PK_geo_object_photos" PRIMARY KEY ("id"),
        CONSTRAINT "FK_geo_object_photos_object" FOREIGN KEY ("object_id")
          REFERENCES "geo_objects"("id") ON DELETE CASCADE ON UPDATE NO ACTION,
        CONSTRAINT "FK_geo_object_photos_photo" FOREIGN KEY ("photo_id")
          REFERENCES "photos"("id") ON DELETE CASCADE ON UPDATE NO ACTION
      )
    `);
    await queryRunner.query(
      `CREATE INDEX "IDX_geo_object_photos_object" ON "geo_object_photos" ("object_id")`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_geo_object_photos_object_photo" ON "geo_object_photos" ("object_id", "photo_id")`,
    );
    await queryRunner.query(`
      INSERT INTO "geo_object_photos" ("object_id", "photo_id", "sort_order")
      SELECT "id", "photo_id", 0
        FROM "geo_objects"
       WHERE "photo_id" IS NOT NULL
    `);
    await queryRunner.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ph_app') THEN
          GRANT SELECT, INSERT, UPDATE, DELETE ON "geo_object_photos" TO ph_app;
          GRANT USAGE, SELECT ON SEQUENCE "geo_object_photos_id_seq" TO ph_app;
        END IF;
      END $$;
    `);
    await queryRunner.query(`DROP INDEX "IDX_geo_objects_photo"`);
    await queryRunner.query(
      `ALTER TABLE "geo_objects" DROP CONSTRAINT "FK_geo_objects_photo"`,
    );
    await queryRunner.query(
      `ALTER TABLE "geo_objects" DROP COLUMN "photo_id"`,
    );
  }
}

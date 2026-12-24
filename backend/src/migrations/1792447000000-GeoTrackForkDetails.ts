import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * «Тропы», шаг «Форма Новый трек» — описание и фото развилки, связь точки
 * с треком (25.12.2026, миграция 153).
 *
 * Форма «Новый трек» публикует вместе с треком его точки и развилки.
 * Развилка живёт в `geo_track_forks` (миграция 152), но для неё не хватало
 * двух полей: описания и одного фото из точки трека. Фото вынесено в общий
 * фотосклад `photos` (`photo_id`, `ON DELETE SET NULL`), как у `geo_objects`.
 *
 * Обычная точка остаётся `geo_objects`, но теперь помнит трек, из которого
 * пришла: `track_id` ссылается на другой `geo_objects` (`ON DELETE SET NULL`,
 * чтобы удаление трека не уносило отдельно опубликованные точки). Это
 * понадобится следующему шагу — подтягиванию точек к узлам топологии.
 *
 * Миграция только на dev; на прод не выкатывается.
 */
export class GeoTrackForkDetails1792447000000 implements MigrationInterface {
  name = 'GeoTrackForkDetails1792447000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "geo_objects" ADD COLUMN "track_id" bigint`,
    );
    await queryRunner.query(`
      ALTER TABLE "geo_objects"
        ADD CONSTRAINT "FK_geo_objects_track"
        FOREIGN KEY ("track_id") REFERENCES "geo_objects"("id")
        ON DELETE SET NULL ON UPDATE NO ACTION
    `);
    await queryRunner.query(
      `CREATE INDEX "IDX_geo_objects_track_id" ON "geo_objects" ("track_id")`,
    );

    await queryRunner.query(
      `ALTER TABLE "geo_track_forks" ADD COLUMN "description" text`,
    );
    await queryRunner.query(
      `ALTER TABLE "geo_track_forks" ADD COLUMN "photo_id" uuid`,
    );
    await queryRunner.query(`
      ALTER TABLE "geo_track_forks"
        ADD CONSTRAINT "FK_geo_track_forks_photo"
        FOREIGN KEY ("photo_id") REFERENCES "photos"("id")
        ON DELETE SET NULL ON UPDATE NO ACTION
    `);
    await queryRunner.query(
      `CREATE INDEX "IDX_geo_track_forks_photo_id"
        ON "geo_track_forks" ("photo_id")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP INDEX "IDX_geo_track_forks_photo_id"`,
    );
    await queryRunner.query(
      `ALTER TABLE "geo_track_forks" DROP CONSTRAINT "FK_geo_track_forks_photo"`,
    );
    await queryRunner.query(
      `ALTER TABLE "geo_track_forks" DROP COLUMN "photo_id"`,
    );
    await queryRunner.query(
      `ALTER TABLE "geo_track_forks" DROP COLUMN "description"`,
    );

    await queryRunner.query(`DROP INDEX "IDX_geo_objects_track_id"`);
    await queryRunner.query(
      `ALTER TABLE "geo_objects" DROP CONSTRAINT "FK_geo_objects_track"`,
    );
    await queryRunner.query(`ALTER TABLE "geo_objects" DROP COLUMN "track_id"`);
  }
}

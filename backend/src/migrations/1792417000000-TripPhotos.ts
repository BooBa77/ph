import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Фотографии похода и дневника (06.12.2026).
 *
 * Заказчик: «Фото похода» — одно значение, квадрат 400×400, как аватарка
 * похода: обложка Альманаха и карточки походов в списках. Полноразмерные
 * фото не храним: клиент режет по центру до квадрата, сервер перекодирует
 * в WebP и кладёт файл в том `ph_uploads`, в базе остаётся только URL.
 *
 * Отсюда две вещи в схеме и ни одной лишней:
 *
 * - **`trips.photo_url`** — колонка, а не таблица. Фото у похода одно,
 *   меняется целиком, истории не нужно. `NULL` — фото нет, карточка
 *   показывает заглушку.
 * - **`trip_diary_photos`** — несколько фото у записи дневника (до 9).
 *   `id` — UUID, выданный устройством: дневник пишется офлайн, и фото
 *   из очереди должно быть идемпотентным по тому же ключу, что текст
 *   записи. `position` — слот 0…8, при удалении не сдвигается: экран
 *   показывает фото по порядку, а «первый свободный слот» выдаёт сервер.
 *
 * `ON DELETE CASCADE` от записи и от похода: фото без записи бессмысленно,
 * а удаление похода уносит и дневник, и его файлы (строки — базой, файлы —
 * сервисом при мягком удалении записи; физическое удаление похода в проекте
 * не делается).
 *
 * Гранты `ph_app` — как в соседних миграциях: рантайм ходит под DML-ролью.
 */
export class TripPhotos1792417000000 implements MigrationInterface {
  name = 'TripPhotos1792417000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "trips" ADD COLUMN "photo_url" text`,
    );

    await queryRunner.query(`
      CREATE TABLE "trip_diary_photos" (
        "id" uuid NOT NULL,
        "trip_id" bigint NOT NULL,
        "entry_id" uuid NOT NULL,
        "url" text NOT NULL,
        "position" smallint NOT NULL,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PK_trip_diary_photos" PRIMARY KEY ("id"),
        CONSTRAINT "chk_trip_diary_photos_position"
          CHECK ("position" BETWEEN 0 AND 8),
        CONSTRAINT "FK_trip_diary_photos_trip" FOREIGN KEY ("trip_id")
          REFERENCES "trips"("id") ON DELETE CASCADE ON UPDATE NO ACTION,
        CONSTRAINT "FK_trip_diary_photos_entry" FOREIGN KEY ("entry_id")
          REFERENCES "trip_diary_entries"("id") ON DELETE CASCADE ON UPDATE NO ACTION
      )
    `);

    await queryRunner.query(
      `CREATE INDEX "IDX_trip_diary_photos_entry_position" ON "trip_diary_photos" ("entry_id", "position")`,
    );

    await queryRunner.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ph_app') THEN
          GRANT SELECT, INSERT, UPDATE, DELETE ON "trip_diary_photos" TO ph_app;
        END IF;
      END $$;
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "trip_diary_photos"`);
    await queryRunner.query(`ALTER TABLE "trips" DROP COLUMN "photo_url"`);
  }
}

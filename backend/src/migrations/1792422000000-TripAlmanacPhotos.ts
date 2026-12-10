import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Фото воспоминаний Альманаха (12.12.2026).
 *
 * Владелец после живой проверки «Итогов похода»: воспоминание — такой же
 * рассказ, как дневниковая запись, и фотографии в нём нужны. Решение
 * 06.12.2026 «фото записей убраны» действовало только для дневниковых
 * строк: их фото остаются личными (в Альманахе текст, а фото — в Дневнике).
 *
 * Почему отдельная таблица, а не `trip_diary_photos`:
 *
 * - фото принадлежит **воспоминанию** (`trip_almanac_entries`), а не записи
 *   дневника; каскад от записи должен уносить и фото;
 * - порядок в Альманахе задаёт сервер (`position`), а не текст: у
 *   воспоминания фото — отдельная сетка под рассказом, а не блоки внутри
 *   markdown;
 * - общий лимит «10 изображений на человека на поход» считается по двум
 *   таблицам, поэтому автор (`user_id`) вынесен в строку явно.
 *
 * `id` — UUID с устройства, как у дневниковых фото: повторная загрузка
 * того же фото идемпотентна, а имя файла совпадает с id. `UNIQUE
 * (entry_id, position)` держит слоты 0…9 на уровне базы: «первый свободный
 * слот» выдаёт сервер, а гонка двух вкладок упирается в индекс.
 *
 * Гранты `ph_app` — как в соседних миграциях: рантайм ходит под DML-ролью.
 */
export class TripAlmanacPhotos1792422000000 implements MigrationInterface {
  name = 'TripAlmanacPhotos1792422000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "trip_almanac_photos" (
        "id" uuid NOT NULL,
        "trip_id" bigint NOT NULL,
        "entry_id" uuid NOT NULL,
        "user_id" uuid NOT NULL,
        "url" text NOT NULL,
        "position" smallint NOT NULL,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PK_trip_almanac_photos" PRIMARY KEY ("id"),
        CONSTRAINT "chk_trip_almanac_photos_position"
          CHECK ("position" BETWEEN 0 AND 9),
        CONSTRAINT "FK_trip_almanac_photos_trip" FOREIGN KEY ("trip_id")
          REFERENCES "trips"("id") ON DELETE CASCADE ON UPDATE NO ACTION,
        CONSTRAINT "FK_trip_almanac_photos_entry" FOREIGN KEY ("entry_id")
          REFERENCES "trip_almanac_entries"("id") ON DELETE CASCADE ON UPDATE NO ACTION,
        CONSTRAINT "FK_trip_almanac_photos_user" FOREIGN KEY ("user_id")
          REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION
      )
    `);

    await queryRunner.query(
      `CREATE INDEX "IDX_trip_almanac_photos_trip_user" ON "trip_almanac_photos" ("trip_id", "user_id")`,
    );

    // Уникальный индекс, а не UNIQUE-констрейнт: `@Index(..., { unique: true })`
    // в сущности даёт именно индекс, и `schema:log` не должен видеть разницы.
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_trip_almanac_photos_entry_position" ON "trip_almanac_photos" ("entry_id", "position")`,
    );

    await queryRunner.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ph_app') THEN
          GRANT SELECT, INSERT, UPDATE, DELETE ON "trip_almanac_photos" TO ph_app;
        END IF;
      END $$;
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "trip_almanac_photos"`);
  }
}

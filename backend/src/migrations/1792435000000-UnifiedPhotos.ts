import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Единый фотосклад 400×400 (18.12.2026, миграция 141).
 *
 * До шага у каждого домена была своя таблица фотографий и свой способ
 * собирать URL: гео-объекты, записи дневника, воспоминания Альманаха и
 * предложения обложки. Файлы лежали в разных подкаталогах `photos/`.
 * Заказчик решил свести все постоянные фото 400×400 в один склад.
 *
 * Здесь появляется `photos` — одна строка на фотографию (URL, автор,
 * время). Доменные таблицы остаются связями: им нужны `entry_id`,
 * `position`, `chosen_at`, каскады и права похода. У них появляется
 * `photo_id` с внешним ключом на `photos`, а старый `url` убирается:
 * адрес теперь хранится в одном месте.
 *
 * **Старые URL не меняются.** Миграция переносит их в `photos` как есть,
 * поэтому ссылки, уже записанные в дневниках и карточках, продолжают
 * открываться. Новые файлы после этой миграции пишет общий сервис в
 * `<uploads>/photos/<uuid>.webp`.
 *
 * `trips.photo_url` остаётся: это не таблица фото, а быстрый указатель
 * на обложку, который читают DTO похода; строка в `photos` для него
 * тоже заводится. При выборе предложения обложки URL уже есть в `photos`
 * через предложение, повторный INSERT ничего не делает.
 *
 * Аватарки не затрагиваются — у них свой каталог и свой размер.
 */
export class UnifiedPhotos1792435000000 implements MigrationInterface {
  name = 'UnifiedPhotos1792435000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "photos" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "url" text NOT NULL,
        "uploaded_by_user_id" uuid,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "UQ_photos_url" UNIQUE ("url"),
        CONSTRAINT "FK_photos_user" FOREIGN KEY ("uploaded_by_user_id")
          REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION
      )
    `);

    // Гео-объекты: у связи свой bigserial-id, поэтому фотографии получают
    // собственные UUID, а связь — колонку photo_id.
    await queryRunner.query(`
      INSERT INTO "photos" ("id", "url", "uploaded_by_user_id")
      SELECT gen_random_uuid(), p."url", g."author_user_id"
        FROM "geo_object_photos" p
        JOIN "geo_objects" g ON g."id" = p."object_id"
      ON CONFLICT ("url") DO NOTHING
    `);
    await queryRunner.query(
      `ALTER TABLE "geo_object_photos" ADD COLUMN "photo_id" uuid`,
    );
    await queryRunner.query(`
      UPDATE "geo_object_photos" p
         SET "photo_id" = f."id"
        FROM "photos" f
       WHERE f."url" = p."url"
    `);
    await queryRunner.query(
      `ALTER TABLE "geo_object_photos" ALTER COLUMN "photo_id" SET NOT NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE "geo_object_photos" DROP CONSTRAINT "UQ_geo_object_photos_object_url"`,
    );
    await queryRunner.query(
      `ALTER TABLE "geo_object_photos" DROP COLUMN "url"`,
    );
    await queryRunner.query(`
      ALTER TABLE "geo_object_photos"
        ADD CONSTRAINT "FK_geo_object_photos_photo" FOREIGN KEY ("photo_id")
          REFERENCES "photos"("id") ON DELETE CASCADE ON UPDATE NO ACTION
    `);
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_geo_object_photos_object_photo" ON "geo_object_photos" ("object_id", "photo_id")`,
    );

    // Дневник: id фотографии на устройстве становится id строки склада.
    await queryRunner.query(`
      INSERT INTO "photos" ("id", "url", "uploaded_by_user_id")
      SELECT p."id", p."url", p."user_id"
        FROM "trip_diary_photos" p
      ON CONFLICT DO NOTHING
    `);
    await queryRunner.query(
      `ALTER TABLE "trip_diary_photos" ADD COLUMN "photo_id" uuid`,
    );
    // Фото черновика ещё не привязано к записи (`entry_id = NULL`), но
    // должно помнить, в какую запись его вставили: адрес общего склада
    // больше не содержит id записи. Старые строки не заполняем — для них
    // остаётся разбор прежнего URL.
    await queryRunner.query(
      `ALTER TABLE "trip_diary_photos" ADD COLUMN "draft_entry_id" uuid`,
    );
    await queryRunner.query(`
      UPDATE "trip_diary_photos" p
         SET "photo_id" = f."id"
        FROM "photos" f
       WHERE f."url" = p."url"
    `);
    await queryRunner.query(
      `ALTER TABLE "trip_diary_photos" ALTER COLUMN "photo_id" SET NOT NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE "trip_diary_photos" DROP COLUMN "url"`,
    );
    await queryRunner.query(`
      ALTER TABLE "trip_diary_photos"
        ADD CONSTRAINT "FK_trip_diary_photos_photo" FOREIGN KEY ("photo_id")
          REFERENCES "photos"("id") ON DELETE CASCADE ON UPDATE NO ACTION
    `);
    await queryRunner.query(
      `CREATE INDEX "IDX_trip_diary_photos_photo" ON "trip_diary_photos" ("photo_id")`,
    );

    // Воспоминания Альманаха.
    await queryRunner.query(`
      INSERT INTO "photos" ("id", "url", "uploaded_by_user_id")
      SELECT p."id", p."url", p."user_id"
        FROM "trip_almanac_photos" p
      ON CONFLICT DO NOTHING
    `);
    await queryRunner.query(
      `ALTER TABLE "trip_almanac_photos" ADD COLUMN "photo_id" uuid`,
    );
    await queryRunner.query(`
      UPDATE "trip_almanac_photos" p
         SET "photo_id" = f."id"
        FROM "photos" f
       WHERE f."url" = p."url"
    `);
    await queryRunner.query(
      `ALTER TABLE "trip_almanac_photos" ALTER COLUMN "photo_id" SET NOT NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE "trip_almanac_photos" DROP COLUMN "url"`,
    );
    await queryRunner.query(`
      ALTER TABLE "trip_almanac_photos"
        ADD CONSTRAINT "FK_trip_almanac_photos_photo" FOREIGN KEY ("photo_id")
          REFERENCES "photos"("id") ON DELETE CASCADE ON UPDATE NO ACTION
    `);
    await queryRunner.query(
      `CREATE INDEX "IDX_trip_almanac_photos_photo" ON "trip_almanac_photos" ("photo_id")`,
    );

    // Предложения обложки.
    await queryRunner.query(`
      INSERT INTO "photos" ("id", "url", "uploaded_by_user_id")
      SELECT p."id", p."url", p."user_id"
        FROM "trip_cover_proposals" p
      ON CONFLICT DO NOTHING
    `);
    await queryRunner.query(
      `ALTER TABLE "trip_cover_proposals" ADD COLUMN "photo_id" uuid`,
    );
    await queryRunner.query(`
      UPDATE "trip_cover_proposals" p
         SET "photo_id" = f."id"
        FROM "photos" f
       WHERE f."url" = p."url"
    `);
    await queryRunner.query(
      `ALTER TABLE "trip_cover_proposals" ALTER COLUMN "photo_id" SET NOT NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE "trip_cover_proposals" DROP COLUMN "url"`,
    );
    await queryRunner.query(`
      ALTER TABLE "trip_cover_proposals"
        ADD CONSTRAINT "FK_trip_cover_proposals_photo" FOREIGN KEY ("photo_id")
          REFERENCES "photos"("id") ON DELETE CASCADE ON UPDATE NO ACTION
    `);
    await queryRunner.query(
      `CREATE INDEX "IDX_trip_cover_proposals_photo" ON "trip_cover_proposals" ("photo_id")`,
    );

    // Обложки, поставленные напрямую: URL остаётся в trips.photo_url,
    // но файл тоже должен быть известен общему складу.
    await queryRunner.query(`
      INSERT INTO "photos" ("id", "url", "uploaded_by_user_id")
      SELECT gen_random_uuid(), t."photo_url", t."organizer_user_id"
        FROM "trips" t
       WHERE t."photo_url" IS NOT NULL
      ON CONFLICT ("url") DO NOTHING
    `);

    await queryRunner.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ph_app') THEN
          GRANT SELECT, INSERT, UPDATE, DELETE ON "photos" TO ph_app;
        END IF;
      END $$;
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "trip_cover_proposals" DROP CONSTRAINT "FK_trip_cover_proposals_photo"`,
    );
    await queryRunner.query(
      `DROP INDEX "IDX_trip_cover_proposals_photo"`,
    );
    await queryRunner.query(
      `ALTER TABLE "trip_cover_proposals" ADD COLUMN "url" text`,
    );
    await queryRunner.query(`
      UPDATE "trip_cover_proposals" p
         SET "url" = f."url"
        FROM "photos" f
       WHERE f."id" = p."photo_id"
    `);
    await queryRunner.query(
      `ALTER TABLE "trip_cover_proposals" ALTER COLUMN "url" SET NOT NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE "trip_cover_proposals" DROP COLUMN "photo_id"`,
    );

    await queryRunner.query(
      `ALTER TABLE "trip_almanac_photos" DROP CONSTRAINT "FK_trip_almanac_photos_photo"`,
    );
    await queryRunner.query(
      `DROP INDEX "IDX_trip_almanac_photos_photo"`,
    );
    await queryRunner.query(
      `ALTER TABLE "trip_almanac_photos" ADD COLUMN "url" text`,
    );
    await queryRunner.query(`
      UPDATE "trip_almanac_photos" p
         SET "url" = f."url"
        FROM "photos" f
       WHERE f."id" = p."photo_id"
    `);
    await queryRunner.query(
      `ALTER TABLE "trip_almanac_photos" ALTER COLUMN "url" SET NOT NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE "trip_almanac_photos" DROP COLUMN "photo_id"`,
    );

    await queryRunner.query(
      `ALTER TABLE "trip_diary_photos" DROP CONSTRAINT "FK_trip_diary_photos_photo"`,
    );
    await queryRunner.query(
      `DROP INDEX "IDX_trip_diary_photos_photo"`,
    );
    await queryRunner.query(
      `ALTER TABLE "trip_diary_photos" ADD COLUMN "url" text`,
    );
    await queryRunner.query(`
      UPDATE "trip_diary_photos" p
         SET "url" = f."url"
        FROM "photos" f
       WHERE f."id" = p."photo_id"
    `);
    await queryRunner.query(
      `ALTER TABLE "trip_diary_photos" ALTER COLUMN "url" SET NOT NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE "trip_diary_photos" DROP COLUMN "draft_entry_id"`,
    );
    await queryRunner.query(
      `ALTER TABLE "trip_diary_photos" DROP COLUMN "photo_id"`,
    );

    await queryRunner.query(
      `DROP INDEX "UQ_geo_object_photos_object_photo"`,
    );
    await queryRunner.query(
      `ALTER TABLE "geo_object_photos" DROP CONSTRAINT "FK_geo_object_photos_photo"`,
    );
    await queryRunner.query(
      `ALTER TABLE "geo_object_photos" ADD COLUMN "url" character varying(500)`,
    );
    await queryRunner.query(`
      UPDATE "geo_object_photos" p
         SET "url" = f."url"
        FROM "photos" f
       WHERE f."id" = p."photo_id"
    `);
    await queryRunner.query(
      `ALTER TABLE "geo_object_photos" ALTER COLUMN "url" SET NOT NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE "geo_object_photos" DROP COLUMN "photo_id"`,
    );
    await queryRunner.query(
      `ALTER TABLE "geo_object_photos" ADD CONSTRAINT "UQ_geo_object_photos_object_url" UNIQUE ("object_id", "url")`,
    );

    await queryRunner.query(`DROP TABLE IF EXISTS "photos"`);
  }
}

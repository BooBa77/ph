import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Снимок Альманаха и «впечатления» (12.12.2026, миграция 131).
 *
 * Решение заказчика 07.12.2026 (`docs/ph/topics/almanac.md` §7): альманах —
 * не живая сборка на чтении, а снимок, который автор похода собирает
 * и пересобирает кнопкой. Отсюда две новые таблицы, а не колонки похода:
 *
 * 1. **`trip_almanac_snapshots`** — один снимок на поход (`UNIQUE (trip_id)`).
 *    Строки снимка лежат в `items` (jsonb): текст, автор, дата и время,
 *    фото-ссылки — всё **копией** на момент сборки. Копия, а не ссылки
 *    на источники: правка участника не должна менять уже собранный текст,
 *    а удалённое воспоминание не должно оставлять дыру. `built_at` —
 *    когда собрали, `built_by` — кто (автор похода; `SET NULL`, чтобы
 *    снимок пережил удаление аккаунта).
 *
 * 2. **`trip_impressions`** — «впечатления», одно сообщение на участника
 *    (`UNIQUE (trip_id, user_id)`): итоги и благодарности после похода.
 *    `in_snapshot` — признак «вошло в собранный снимок»: у нового
 *    впечатления `false`, после пересборки автор ставит его в конец
 *    альманаха, и признак становится `true`. Гости видят только снимок,
 *    поэтому не вошедшее в снимок впечатление им не показывается.
 *
 * Индекс `(trip_id)` у снимка не нужен — его держит уникальный ключ по
 * `trip_id`. У впечатлений индекс по `trip_id` — их читает сборка.
 *
 * Гранты `ph_app` — как в соседних миграциях: приложение работает не
 * владельцем таблиц.
 */
export class TripAlmanacSnapshot1792425000000 implements MigrationInterface {
  name = 'TripAlmanacSnapshot1792425000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "trip_almanac_snapshots" (
        "id" BIGSERIAL NOT NULL,
        "trip_id" bigint NOT NULL,
        "built_at" timestamptz NOT NULL DEFAULT now(),
        "built_by" uuid,
        "items" jsonb NOT NULL,
        CONSTRAINT "PK_trip_almanac_snapshots" PRIMARY KEY ("id"),
        CONSTRAINT "UQ_trip_almanac_snapshots_trip" UNIQUE ("trip_id"),
        CONSTRAINT "FK_trip_almanac_snapshots_trip" FOREIGN KEY ("trip_id")
          REFERENCES "trips"("id") ON DELETE CASCADE ON UPDATE NO ACTION,
        CONSTRAINT "FK_trip_almanac_snapshots_built_by" FOREIGN KEY ("built_by")
          REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION
      )
    `);

    await queryRunner.query(`
      CREATE TABLE "trip_impressions" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "trip_id" bigint NOT NULL,
        "user_id" uuid NOT NULL,
        "body" text NOT NULL,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        "in_snapshot" boolean NOT NULL DEFAULT false,
        CONSTRAINT "UQ_trip_impressions_person" UNIQUE ("trip_id", "user_id"),
        CONSTRAINT "chk_trip_impressions_body" CHECK (
          char_length(btrim("body")) BETWEEN 1 AND 20000
        ),
        CONSTRAINT "FK_trip_impressions_trip" FOREIGN KEY ("trip_id")
          REFERENCES "trips"("id") ON DELETE CASCADE ON UPDATE NO ACTION,
        CONSTRAINT "FK_trip_impressions_user" FOREIGN KEY ("user_id")
          REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION
      )
    `);

    await queryRunner.query(
      `CREATE INDEX "IDX_trip_impressions_trip" ON "trip_impressions" ("trip_id")`,
    );

    await queryRunner.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ph_app') THEN
          GRANT SELECT, INSERT, UPDATE, DELETE ON "trip_almanac_snapshots" TO ph_app;
          GRANT USAGE, SELECT ON SEQUENCE "trip_almanac_snapshots_id_seq" TO ph_app;
          GRANT SELECT, INSERT, UPDATE, DELETE ON "trip_impressions" TO ph_app;
        END IF;
      END $$;
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "trip_impressions"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "trip_almanac_snapshots"`);
  }
}

import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * «Маршруты», шаг 1 — схема (21.12.2026, миграция 149).
 *
 * Описание маршрута и решение заказчика от 21.12.2026:
 *
 * 1. `routes` — сам маршрут: автор, название, описание с токенами
 *    `[[object:N]]`, число ходовых дней, темп (`below_average` / `average` /
 *    `above_average`) и сезон (`summer` / `winter` / `all_year`). Статуса
 *    нет: маршрут публичен сразу, черновиков и модерации нет.
 * 2. `route_movement_types` — типы движения маршрута. Коды прежние шесть
 *    (`TRACK_MOVEMENT_TYPES`), своего справочника нет; у маршрута их
 *    несколько, отсюда составной ключ `(route_id, movement_type)`.
 * 3. `route_tracks` — GPS-треки маршрута по образцу `trip_tracks.geom`:
 *    PostGIS SRID 4326, `LINESTRING`/`MULTILINESTRING` (CHECK пропускает
 *    `NULL`), GiST-индекс; треков на маршрут несколько. Ссылка nakarte и
 *    своя копия GPX остаются механизмом сервиса, в схеме — `nakarte_url`
 *    (пустая строка для файла) и `geom`. Фаз и приёмки нет — статуса
 *    у маршрута нет.
 * 4. `route_votes` — один голос на пользователя: лайк `+1`, дизлайк `−1`,
 *    рейтинг — сумма. Голос меняется обновлением строки или снимается
 *    удалением. Колонки рейтинга у `routes` нет, чтобы сумма не разошлась
 *    с голосами.
 * 5. `route_visits` — ручное прошлое прохождение «Я ходил этот маршрут»,
 *    одно на пару «маршрут + пользователь» (UNIQUE). Проектные прохождения
 *    сюда не пишутся и не дублируются: это участники `going` завершённых
 *    неотменённых походов, поэтому добавлена колонка `trips.route_id`
 *    (маршрут удалён — ссылка обнуляется, поход остаётся).
 *
 * Права `ph_app` на новые таблицы и последовательности выдаются здесь же:
 * на проде роль отделена от владельца схемы, и без явного GRANT
 * приложение таблиц не увидит. Колонка `trips.route_id` не требует
 * отдельного гранта — привилегия на таблицу `trips` уже есть.
 */
export class RoutesSchema1792443000000 implements MigrationInterface {
  name = 'RoutesSchema1792443000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "routes" (
        "id" BIGSERIAL NOT NULL,
        "author_user_id" uuid NOT NULL,
        "name" character varying(200) NOT NULL,
        "description" text NOT NULL DEFAULT '',
        "days_count" integer NOT NULL,
        "pace" character varying(16) NOT NULL,
        "season" character varying(16) NOT NULL,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PK_routes" PRIMARY KEY ("id"),
        CONSTRAINT "FK_routes_author"
          FOREIGN KEY ("author_user_id") REFERENCES "users"("id")
          ON DELETE RESTRICT ON UPDATE NO ACTION,
        CONSTRAINT "chk_routes_pace"
          CHECK ("pace" IN ('below_average', 'average', 'above_average')),
        CONSTRAINT "chk_routes_season"
          CHECK ("season" IN ('summer', 'winter', 'all_year')),
        CONSTRAINT "chk_routes_days_count" CHECK ("days_count" >= 1)
      )
    `);
    await queryRunner.query(
      `CREATE INDEX "IDX_routes_author_user_id" ON "routes" ("author_user_id")`,
    );

    await queryRunner.query(`
      CREATE TABLE "route_movement_types" (
        "route_id" bigint NOT NULL,
        "movement_type" character varying(16) NOT NULL,
        CONSTRAINT "PK_route_movement_types"
          PRIMARY KEY ("route_id", "movement_type"),
        CONSTRAINT "FK_route_movement_types_route"
          FOREIGN KEY ("route_id") REFERENCES "routes"("id")
          ON DELETE CASCADE ON UPDATE NO ACTION,
        CONSTRAINT "chk_route_movement_types_type"
          CHECK ("movement_type" IN (
            'walk', 'raft', 'bike', 'ski', 'car', 'other'
          ))
      )
    `);
    await queryRunner.query(
      `CREATE INDEX "IDX_route_movement_types_type"
        ON "route_movement_types" ("movement_type")`,
    );

    await queryRunner.query(`
      CREATE TABLE "route_tracks" (
        "id" BIGSERIAL NOT NULL,
        "route_id" bigint NOT NULL,
        "author_user_id" uuid NOT NULL,
        "name" character varying(120) NOT NULL,
        "nakarte_url" text NOT NULL,
        "movement_type" character varying(16),
        "description" text,
        "geom" geometry(Geometry,4326),
        "created_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PK_route_tracks" PRIMARY KEY ("id"),
        CONSTRAINT "FK_route_tracks_route"
          FOREIGN KEY ("route_id") REFERENCES "routes"("id")
          ON DELETE CASCADE ON UPDATE NO ACTION,
        CONSTRAINT "FK_route_tracks_author"
          FOREIGN KEY ("author_user_id") REFERENCES "users"("id")
          ON DELETE RESTRICT ON UPDATE NO ACTION,
        CONSTRAINT "chk_route_tracks_movement"
          CHECK ("movement_type" IN (
            'walk', 'raft', 'bike', 'ski', 'car', 'other'
          )),
        CONSTRAINT "chk_route_tracks_geom_type" CHECK (
          "geom" IS NULL OR GeometryType("geom") IN ('LINESTRING', 'MULTILINESTRING')
        )
      )
    `);
    await queryRunner.query(
      `CREATE INDEX "IDX_route_tracks_route"
        ON "route_tracks" ("route_id")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_route_tracks_geom"
        ON "route_tracks" USING GIST ("geom")`,
    );

    await queryRunner.query(`
      CREATE TABLE "route_votes" (
        "route_id" bigint NOT NULL,
        "user_id" uuid NOT NULL,
        "vote" smallint NOT NULL,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PK_route_votes" PRIMARY KEY ("route_id", "user_id"),
        CONSTRAINT "FK_route_votes_route"
          FOREIGN KEY ("route_id") REFERENCES "routes"("id")
          ON DELETE CASCADE ON UPDATE NO ACTION,
        CONSTRAINT "FK_route_votes_user"
          FOREIGN KEY ("user_id") REFERENCES "users"("id")
          ON DELETE CASCADE ON UPDATE NO ACTION,
        CONSTRAINT "chk_route_votes_vote" CHECK ("vote" IN (-1, 1))
      )
    `);
    await queryRunner.query(
      `CREATE INDEX "IDX_route_votes_user_id" ON "route_votes" ("user_id")`,
    );

    await queryRunner.query(`
      CREATE TABLE "route_visits" (
        "id" BIGSERIAL NOT NULL,
        "route_id" bigint NOT NULL,
        "user_id" uuid NOT NULL,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PK_route_visits" PRIMARY KEY ("id"),
        CONSTRAINT "UQ_route_visits_route_user"
          UNIQUE ("route_id", "user_id"),
        CONSTRAINT "FK_route_visits_route"
          FOREIGN KEY ("route_id") REFERENCES "routes"("id")
          ON DELETE CASCADE ON UPDATE NO ACTION,
        CONSTRAINT "FK_route_visits_user"
          FOREIGN KEY ("user_id") REFERENCES "users"("id")
          ON DELETE CASCADE ON UPDATE NO ACTION
      )
    `);
    await queryRunner.query(
      `CREATE INDEX "IDX_route_visits_user_id"
        ON "route_visits" ("user_id")`,
    );

    await queryRunner.query(
      `ALTER TABLE "trips" ADD COLUMN "route_id" bigint`,
    );
    await queryRunner.query(`
      ALTER TABLE "trips"
      ADD CONSTRAINT "FK_trips_route"
      FOREIGN KEY ("route_id") REFERENCES "routes"("id")
      ON DELETE SET NULL ON UPDATE NO ACTION
    `);
    await queryRunner.query(
      `CREATE INDEX "IDX_trips_route_id" ON "trips" ("route_id")`,
    );

    await queryRunner.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ph_app') THEN
          GRANT SELECT, INSERT, UPDATE, DELETE ON "routes" TO ph_app;
          GRANT USAGE, SELECT ON SEQUENCE "routes_id_seq" TO ph_app;
          GRANT SELECT, INSERT, UPDATE, DELETE ON "route_movement_types" TO ph_app;
          GRANT SELECT, INSERT, UPDATE, DELETE ON "route_tracks" TO ph_app;
          GRANT USAGE, SELECT ON SEQUENCE "route_tracks_id_seq" TO ph_app;
          GRANT SELECT, INSERT, UPDATE, DELETE ON "route_votes" TO ph_app;
          GRANT SELECT, INSERT, UPDATE, DELETE ON "route_visits" TO ph_app;
          GRANT USAGE, SELECT ON SEQUENCE "route_visits_id_seq" TO ph_app;
        END IF;
      END $$;
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_trips_route_id"`);
    await queryRunner.query(
      `ALTER TABLE "trips" DROP CONSTRAINT IF EXISTS "FK_trips_route"`,
    );
    await queryRunner.query(
      `ALTER TABLE "trips" DROP COLUMN IF EXISTS "route_id"`,
    );

    await queryRunner.query(
      `DROP INDEX IF EXISTS "IDX_route_visits_user_id"`,
    );
    await queryRunner.query(`DROP TABLE IF EXISTS "route_visits"`);
    await queryRunner.query(
      `DROP INDEX IF EXISTS "IDX_route_votes_user_id"`,
    );
    await queryRunner.query(`DROP TABLE IF EXISTS "route_votes"`);
    await queryRunner.query(
      `DROP INDEX IF EXISTS "IDX_route_tracks_geom"`,
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS "IDX_route_tracks_route"`,
    );
    await queryRunner.query(`DROP TABLE IF EXISTS "route_tracks"`);
    await queryRunner.query(
      `DROP INDEX IF EXISTS "IDX_route_movement_types_type"`,
    );
    await queryRunner.query(`DROP TABLE IF EXISTS "route_movement_types"`);
    await queryRunner.query(
      `DROP INDEX IF EXISTS "IDX_routes_author_user_id"`,
    );
    await queryRunner.query(`DROP TABLE IF EXISTS "routes"`);
  }
}

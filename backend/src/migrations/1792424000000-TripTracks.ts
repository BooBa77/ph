import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Треки похода (12.12.2026, миграция 130).
 *
 * Решение заказчика 07.12.2026: у похода может быть несколько треков —
 * пешая часть, сплав, только водная часть без заброски. Прежний план
 * «одно поле `trips.track_url`» отменён, поэтому таблица, а не колонка.
 *
 * - **`nakarte_url`** — ссылка на карту nakarte. Трек у нас не хранится:
 *   карту рисует nakarte, мы держим адрес, имя и описание;
 * - **`author_user_id`** — кто добавил. Добавляет любой участник, кроме
 *   отказавшегося и приглашённого;
 * - **`movement_type`** — способ перемещения, фиксированный список;
 *   `NULL` — не выбран. CHECK согласован с `TRACK_MOVEMENT_TYPES`;
 * - **`approved_at`/`approved_by`** — трек оставил автор похода. Гости
 *   видят только одобренные, участник — ещё и свой, пока он не одобрен.
 *
 * `approved_by` — `SET NULL`: аккаунт автора похода может исчезнуть,
 * а сам трек при этом остаётся одобренным.
 *
 * Индекс `(trip_id)` — список треков всегда читается по походу.
 * Гранты `ph_app` — как в соседних миграциях.
 */
export class TripTracks1792424000000 implements MigrationInterface {
  name = 'TripTracks1792424000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "trip_tracks" (
        "id" BIGSERIAL NOT NULL,
        "trip_id" bigint NOT NULL,
        "author_user_id" uuid NOT NULL,
        "name" character varying(120) NOT NULL,
        "nakarte_url" text NOT NULL,
        "movement_type" character varying(16),
        "description" text,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "approved_at" timestamptz,
        "approved_by" uuid,
        CONSTRAINT "PK_trip_tracks" PRIMARY KEY ("id"),
        CONSTRAINT "chk_trip_tracks_movement" CHECK (
          "movement_type" IN ('walk', 'raft', 'bike', 'ski', 'car', 'other')
        ),
        CONSTRAINT "FK_trip_tracks_trip" FOREIGN KEY ("trip_id")
          REFERENCES "trips"("id") ON DELETE CASCADE ON UPDATE NO ACTION,
        CONSTRAINT "FK_trip_tracks_author" FOREIGN KEY ("author_user_id")
          REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION,
        CONSTRAINT "FK_trip_tracks_approved_by" FOREIGN KEY ("approved_by")
          REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION
      )
    `);

    await queryRunner.query(
      `CREATE INDEX "IDX_trip_tracks_trip" ON "trip_tracks" ("trip_id")`,
    );

    await queryRunner.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ph_app') THEN
          GRANT SELECT, INSERT, UPDATE, DELETE ON "trip_tracks" TO ph_app;
          GRANT USAGE, SELECT ON SEQUENCE "trip_tracks_id_seq" TO ph_app;
        END IF;
      END $$;
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "trip_tracks"`);
  }
}

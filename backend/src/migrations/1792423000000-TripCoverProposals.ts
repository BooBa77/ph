import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Предложения обложки похода (12.12.2026).
 *
 * Раньше обложку `trips.photo_url` ставил только автор. Владелец решил:
 * предлагать фото может любой участник, а выбирает одно автор похода.
 * Отсюда таблица, а не ещё одна колонка: предложений много и они временные.
 *
 * - **`id` — UUID с устройства**: повторная отправка того же фото
 *   идемпотентна, а имя файла совпадает с id;
 * - **`chosen_at`** — метка «это обложка похода». Выбранное предложение
 *   остаётся в таблице (на него смотрит `trips.photo_url`), остальные
 *   удаляются в той же транзакции, что и выбор;
 * - **отдельный счётчик лимита.** Предложения не входят в «10 изображений
 *   на человека на поход»: они временные, автор всё равно оставит одну.
 *
 * Индекс `(trip_id)` — список предложений всегда читается по походу.
 * Гранты `ph_app` — как в соседних миграциях.
 */
export class TripCoverProposals1792423000000 implements MigrationInterface {
  name = 'TripCoverProposals1792423000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "trip_cover_proposals" (
        "id" uuid NOT NULL,
        "trip_id" bigint NOT NULL,
        "user_id" uuid NOT NULL,
        "url" text NOT NULL,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "chosen_at" timestamptz,
        CONSTRAINT "PK_trip_cover_proposals" PRIMARY KEY ("id"),
        CONSTRAINT "FK_trip_cover_proposals_trip" FOREIGN KEY ("trip_id")
          REFERENCES "trips"("id") ON DELETE CASCADE ON UPDATE NO ACTION,
        CONSTRAINT "FK_trip_cover_proposals_user" FOREIGN KEY ("user_id")
          REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION
      )
    `);

    await queryRunner.query(
      `CREATE INDEX "IDX_trip_cover_proposals_trip" ON "trip_cover_proposals" ("trip_id")`,
    );

    await queryRunner.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ph_app') THEN
          GRANT SELECT, INSERT, UPDATE, DELETE ON "trip_cover_proposals" TO ph_app;
        END IF;
      END $$;
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "trip_cover_proposals"`);
  }
}

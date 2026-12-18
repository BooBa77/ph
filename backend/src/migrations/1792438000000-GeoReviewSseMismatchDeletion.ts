import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * «Тропы», шаг 5 (18.12.2026, миграция 144).
 *
 * Три изменения схемы:
 *
 * 1. Запрос удаления утверждённого объекта теперь подтверждает не один
 *    утвердивший топограф, а любой из трёх случайных назначенных. Поэтому
 *    `geo_delete_requests` получает номер круга (`round`), а состав круга
 *    живёт в новой таблице `geo_delete_request_assignments` — так же, как
 *    приёмка хранит круги в `geo_review_assignments`. Старый столбец
 *    `approver_user_id` больше не нужен; прежние pending-запросы закрываем,
 *    чтобы они не повисли без ответственных.
 * 2. Сообщение с флагом <!> на утверждённом объекте уведомляет топографов:
 *    новый вид `geo_track_mismatch`. Переход автора в «Топографы» после
 *    38 км одобренных треков — новый вид `geo_topographer_promoted`.
 * 3. Отметка о том, что порог 38 км уже сработал для человека, живёт в
 *    `geo_topographer_promotions`: без неё сообщение показывалось бы при
 *    каждом следующем утверждении.
 */
export class GeoReviewSseMismatchDeletion1792438000000
  implements MigrationInterface
{
  name = 'GeoReviewSseMismatchDeletion1792438000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      UPDATE "geo_delete_requests"
         SET "status" = 'expired', "resolved_at" = now()
       WHERE "status" = 'pending'
    `);
    await queryRunner.query(
      `DELETE FROM "notifications" WHERE "kind" = 'geo_track_delete_request'`,
    );

    await queryRunner.query(
      `ALTER TABLE "geo_delete_requests" DROP CONSTRAINT IF EXISTS "FK_geo_delete_requests_approver"`,
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS "IDX_geo_delete_requests_approver"`,
    );
    await queryRunner.query(
      `ALTER TABLE "geo_delete_requests" DROP COLUMN "approver_user_id"`,
    );
    await queryRunner.query(`
      ALTER TABLE "geo_delete_requests"
        ADD "round" integer NOT NULL DEFAULT 1
    `);

    await queryRunner.query(`
      CREATE TABLE "geo_delete_request_assignments" (
        "id" BIGSERIAL NOT NULL,
        "request_id" bigint NOT NULL,
        "round" integer NOT NULL,
        "user_id" uuid NOT NULL,
        "assigned_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PK_geo_delete_request_assignments" PRIMARY KEY ("id"),
        CONSTRAINT "UQ_geo_delete_request_assignments_round"
          UNIQUE ("request_id", "round", "user_id"),
        CONSTRAINT "FK_geo_delete_request_assignments_request"
          FOREIGN KEY ("request_id") REFERENCES "geo_delete_requests"("id")
          ON DELETE CASCADE ON UPDATE NO ACTION,
        CONSTRAINT "FK_geo_delete_request_assignments_user"
          FOREIGN KEY ("user_id") REFERENCES "users"("id")
          ON DELETE CASCADE ON UPDATE NO ACTION
      )
    `);
    await queryRunner.query(
      `CREATE INDEX "IDX_geo_delete_request_assignments_request_round"
        ON "geo_delete_request_assignments" ("request_id", "round")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_geo_delete_request_assignments_user"
        ON "geo_delete_request_assignments" ("user_id")`,
    );

    await queryRunner.query(`
      CREATE TABLE "geo_topographer_promotions" (
        "user_id" uuid NOT NULL,
        "promoted_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PK_geo_topographer_promotions" PRIMARY KEY ("user_id"),
        CONSTRAINT "FK_geo_topographer_promotions_user"
          FOREIGN KEY ("user_id") REFERENCES "users"("id")
          ON DELETE CASCADE ON UPDATE NO ACTION
      )
    `);

    await queryRunner.query(
      `ALTER TABLE "notifications" DROP CONSTRAINT IF EXISTS "chk_notifications_kind"`,
    );
    await queryRunner.query(`
      ALTER TABLE "notifications"
      ADD CONSTRAINT "chk_notifications_kind"
      CHECK ("kind" IN (
        'money_transfer', 'trip_dates', 'trip_cancelled', 'trip_goal',
        'trip_route', 'payment_request', 'trip_deposit', 'participant_joined',
        'participant_left', 'participant_request', 'trip_invite',
        'invite_declined', 'transfer_seat', 'transfer_lost',
        'transfer_changed', 'tent_lost', 'meals_layout', 'meals_purchase',
        'role_assigned', 'role_removed', 'trip_expense', 'almanac_created',
        'almanac_changed', 'trip_chat', 'direct_chat',
        'geo_track_review', 'geo_track_approved', 'geo_track_rejected',
        'geo_track_delete_request', 'geo_track_delete_requested',
        'geo_track_deleted', 'geo_track_delete_declined',
        'geo_track_delete_expired', 'geo_track_attention',
        'geo_riddle_solved', 'geo_track_mismatch',
        'geo_topographer_promoted'
      ))
    `);

    await queryRunner.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ph_app') THEN
          GRANT SELECT, INSERT, UPDATE, DELETE ON "geo_delete_request_assignments" TO ph_app;
          GRANT USAGE, SELECT ON SEQUENCE "geo_delete_request_assignments_id_seq" TO ph_app;
          GRANT SELECT, INSERT, UPDATE, DELETE ON "geo_topographer_promotions" TO ph_app;
        END IF;
      END $$;
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DELETE FROM "notifications" WHERE "kind" IN ('geo_track_mismatch', 'geo_topographer_promoted')`,
    );
    await queryRunner.query(
      `ALTER TABLE "notifications" DROP CONSTRAINT IF EXISTS "chk_notifications_kind"`,
    );
    await queryRunner.query(`
      ALTER TABLE "notifications"
      ADD CONSTRAINT "chk_notifications_kind"
      CHECK ("kind" IN (
        'money_transfer', 'trip_dates', 'trip_cancelled', 'trip_goal',
        'trip_route', 'payment_request', 'trip_deposit', 'participant_joined',
        'participant_left', 'participant_request', 'trip_invite',
        'invite_declined', 'transfer_seat', 'transfer_lost',
        'transfer_changed', 'tent_lost', 'meals_layout', 'meals_purchase',
        'role_assigned', 'role_removed', 'trip_expense', 'almanac_created',
        'almanac_changed', 'trip_chat', 'direct_chat',
        'geo_track_review', 'geo_track_approved', 'geo_track_rejected',
        'geo_track_delete_request', 'geo_track_delete_requested',
        'geo_track_deleted', 'geo_track_delete_declined',
        'geo_track_delete_expired', 'geo_track_attention',
        'geo_riddle_solved'
      ))
    `);

    await queryRunner.query(`DROP TABLE IF EXISTS "geo_topographer_promotions"`);
    await queryRunner.query(
      `DROP TABLE IF EXISTS "geo_delete_request_assignments"`,
    );
    await queryRunner.query(
      `ALTER TABLE "geo_delete_requests" DROP COLUMN IF EXISTS "round"`,
    );
    await queryRunner.query(`
      ALTER TABLE "geo_delete_requests"
        ADD COLUMN "approver_user_id" uuid,
        ADD CONSTRAINT "FK_geo_delete_requests_approver"
          FOREIGN KEY ("approver_user_id") REFERENCES "users"("id")
          ON DELETE CASCADE ON UPDATE NO ACTION
    `);
    await queryRunner.query(
      `CREATE INDEX "IDX_geo_delete_requests_approver"
        ON "geo_delete_requests" ("approver_user_id", "status", "due_at")`,
    );
  }
}

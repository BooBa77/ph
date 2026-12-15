import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Приёмка треков исследователей картографами (15.12.2026, миграция 137).
 *
 * Исследователь публикует трек сразу; случайные (до трёх) картографы
 * получают уведомление и должны утвердить его или снять с публикации.
 * Один картограф решает — этого достаточно. Через неделю без решения
 * назначается новый круг.
 *
 * В `geo_objects` появляются поля приёмки (`approved_at`,
 * `approved_by_user_id`, `review_round`, `review_due_at`), в
 * `geo_review_assignments` — состав текущего и прошлых кругов. Линии теперь
 * могут быть `MULTILINESTRING`: GPX из поля часто разбит на сегменты.
 *
 * `project_history` получает цель-трек (`geo_object_id`/`geo_object_name`):
 * так назначения, утверждения и отказы остаются в общей ленте проекта;
 * прежняя цель `object_id` (справочник `objects`) не трогается.
 *
 * `notifications` получает ссылку на трек (`geo_object_id`) и три новых вида:
 * `geo_track_review` — запрос картографу, `geo_track_approved` и
 * `geo_track_rejected` — информация автору. Внутренние переназначения
 * автору не сообщаются.
 */
export class GeoReviewWorkflow1792431000000 implements MigrationInterface {
  name = 'GeoReviewWorkflow1792431000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "geo_objects"
        ADD "approved_at" timestamptz,
        ADD "approved_by_user_id" uuid,
        ADD "review_round" integer NOT NULL DEFAULT 0,
        ADD "review_due_at" timestamptz,
        ADD CONSTRAINT "FK_geo_objects_approved_by" FOREIGN KEY ("approved_by_user_id")
          REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION,
        DROP CONSTRAINT "chk_geo_objects_geom_type",
        ADD CONSTRAINT "chk_geo_objects_geom_type" CHECK (
          GeometryType("geom") IN ('POINT', 'LINESTRING', 'MULTILINESTRING')
        )
    `);

    await queryRunner.query(`
      CREATE TABLE "geo_review_assignments" (
        "id" BIGSERIAL NOT NULL,
        "geo_object_id" bigint NOT NULL,
        "round" integer NOT NULL,
        "user_id" uuid NOT NULL,
        "assigned_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PK_geo_review_assignments" PRIMARY KEY ("id"),
        CONSTRAINT "UQ_geo_review_assignments_round" UNIQUE ("geo_object_id", "round", "user_id"),
        CONSTRAINT "FK_geo_review_assignments_object" FOREIGN KEY ("geo_object_id")
          REFERENCES "geo_objects"("id") ON DELETE CASCADE ON UPDATE NO ACTION,
        CONSTRAINT "FK_geo_review_assignments_user" FOREIGN KEY ("user_id")
          REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION
      )
    `);
    await queryRunner.query(
      `CREATE INDEX "IDX_geo_review_assignments_object_round" ON "geo_review_assignments" ("geo_object_id", "round")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_geo_review_assignments_user" ON "geo_review_assignments" ("user_id")`,
    );

    await queryRunner.query(`
      ALTER TABLE "project_history"
        ADD "geo_object_id" bigint,
        ADD "geo_object_name" character varying(200),
        ADD CONSTRAINT "FK_project_history_geo_object" FOREIGN KEY ("geo_object_id")
          REFERENCES "geo_objects"("id") ON DELETE SET NULL ON UPDATE NO ACTION
    `);
    await queryRunner.query(
      `CREATE INDEX "IDX_project_history_geo_object" ON "project_history" ("geo_object_id")`,
    );

    await queryRunner.query(`
      ALTER TABLE "notifications"
        ADD "geo_object_id" bigint,
        ADD CONSTRAINT "FK_notifications_geo_object" FOREIGN KEY ("geo_object_id")
          REFERENCES "geo_objects"("id") ON DELETE SET NULL ON UPDATE NO ACTION
    `);
    await queryRunner.query(
      `CREATE INDEX "IDX_notifications_geo_object" ON "notifications" ("geo_object_id")`,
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
          'geo_track_review', 'geo_track_approved', 'geo_track_rejected'
        ))
    `);

    await queryRunner.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ph_app') THEN
          GRANT SELECT, INSERT, UPDATE, DELETE ON "geo_review_assignments" TO ph_app;
          GRANT USAGE, SELECT ON SEQUENCE "geo_review_assignments_id_seq" TO ph_app;
        END IF;
      END $$;
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DELETE FROM "notifications" WHERE "kind" IN ('geo_track_review', 'geo_track_approved', 'geo_track_rejected')`,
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
          'almanac_changed', 'trip_chat', 'direct_chat'
        ))
    `);
    await queryRunner.query(
      `ALTER TABLE "notifications" DROP CONSTRAINT IF EXISTS "FK_notifications_geo_object"`,
    );
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_notifications_geo_object"`);
    await queryRunner.query(`ALTER TABLE "notifications" DROP COLUMN IF EXISTS "geo_object_id"`);

    await queryRunner.query(
      `ALTER TABLE "project_history" DROP CONSTRAINT IF EXISTS "FK_project_history_geo_object"`,
    );
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_project_history_geo_object"`);
    await queryRunner.query(
      `ALTER TABLE "project_history" DROP COLUMN IF EXISTS "geo_object_id", DROP COLUMN IF EXISTS "geo_object_name"`,
    );

    await queryRunner.query(`DROP TABLE IF EXISTS "geo_review_assignments"`);

    await queryRunner.query(
      `ALTER TABLE "geo_objects" DROP CONSTRAINT IF EXISTS "FK_geo_objects_approved_by"`,
    );
    await queryRunner.query(
      `ALTER TABLE "geo_objects" DROP CONSTRAINT IF EXISTS "chk_geo_objects_geom_type"`,
    );
    await queryRunner.query(`
      ALTER TABLE "geo_objects"
        ADD CONSTRAINT "chk_geo_objects_geom_type" CHECK (
          GeometryType("geom") IN ('POINT', 'LINESTRING')
        ),
        DROP COLUMN IF EXISTS "approved_at",
        DROP COLUMN IF EXISTS "approved_by_user_id",
        DROP COLUMN IF EXISTS "review_round",
        DROP COLUMN IF EXISTS "review_due_at"
    `);
  }
}

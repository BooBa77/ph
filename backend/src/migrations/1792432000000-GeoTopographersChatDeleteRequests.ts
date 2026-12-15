import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Топографы вместо исследователей и картографов, чат трека и запросы
 * удаления утверждённого трека (15.12.2026, миграция 138).
 *
 * Роли: заказчик отказался от пары «исследователь/картограф» в новом
 * гео-слое. Появляется одна группа `topographers` («Топографы»): треки
 * добавляют все, а проверяют их назначенные топографы. Старые группы
 * `researchers`/`cartographers` не удаляются: на них ещё держится
 * существующий раздел «Объекты» (`objects`), который в этом шаге не
 * трогали. Членство прежних картографов копируется в `topographers`, чтобы
 * на dev и на проде (если там когда-то появятся картографы) проверяющие не
 * остались без прав.
 *
 * Чат трека — простые текстовые сообщения под фото, без вложений и
 * инструментов: отдельная таблица `geo_object_messages`, чтобы не смешивать
 * с общей перепиской (`messages`). При удалении трека сообщения уходят
 * каскадом.
 *
 * Запрос удаления утверждённого трека: топограф не удаляет старый трек
 * сразу, а отправляет запрос топографу, который его утвердил. Тому даётся
 * неделя на ответ. В `geo_delete_requests` лежит сам запрос и его судьба
 * (`pending`, `approved`, `declined`, `expired`), в `project_history` —
 * события, в `notifications` — новые виды карточек.
 *
 * Новые виды уведомлений:
 * - `geo_track_delete_request` — запрос утвердившему топографу (с кнопками);
 * - `geo_track_delete_requested` — автору: запрошено удаление его трека;
 * - `geo_track_deleted` — автору: трек удалён;
 * - `geo_track_delete_declined` — запрос на удаление отклонён;
 * - `geo_track_delete_expired` — неделя прошла без ответа, трек остался.
 */
export class GeoTopographersChatDeleteRequests1792432000000
  implements MigrationInterface
{
  name = 'GeoTopographersChatDeleteRequests1792432000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      INSERT INTO "user_groups" ("code", "title")
      VALUES ('topographers', 'Топографы')
      ON CONFLICT ("code") DO UPDATE SET "title" = EXCLUDED."title"
    `);
    await queryRunner.query(`
      INSERT INTO "user_group_members" ("group_code", "user_id")
      SELECT 'topographers', "user_id"
        FROM "user_group_members"
       WHERE "group_code" = 'cartographers'
      ON CONFLICT DO NOTHING
    `);

    await queryRunner.query(`
      CREATE TABLE "geo_object_messages" (
        "id" BIGSERIAL NOT NULL,
        "geo_object_id" bigint NOT NULL,
        "author_user_id" uuid NOT NULL,
        "body" text NOT NULL,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PK_geo_object_messages" PRIMARY KEY ("id"),
        CONSTRAINT "chk_geo_object_messages_body" CHECK (
          char_length("body") BETWEEN 1 AND 2000
        ),
        CONSTRAINT "FK_geo_object_messages_object" FOREIGN KEY ("geo_object_id")
          REFERENCES "geo_objects"("id") ON DELETE CASCADE ON UPDATE NO ACTION,
        CONSTRAINT "FK_geo_object_messages_author" FOREIGN KEY ("author_user_id")
          REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION
      )
    `);
    await queryRunner.query(
      `CREATE INDEX "IDX_geo_object_messages_object" ON "geo_object_messages" ("geo_object_id", "created_at", "id")`,
    );

    await queryRunner.query(`
      CREATE TABLE "geo_delete_requests" (
        "id" BIGSERIAL NOT NULL,
        "geo_object_id" bigint NOT NULL,
        "requested_by_user_id" uuid NOT NULL,
        "approver_user_id" uuid NOT NULL,
        "status" varchar(16) NOT NULL DEFAULT 'pending',
        "due_at" timestamptz NOT NULL,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "resolved_at" timestamptz,
        CONSTRAINT "PK_geo_delete_requests" PRIMARY KEY ("id"),
        CONSTRAINT "chk_geo_delete_requests_status" CHECK (
          "status" IN ('pending', 'approved', 'declined', 'expired')
        ),
        CONSTRAINT "FK_geo_delete_requests_object" FOREIGN KEY ("geo_object_id")
          REFERENCES "geo_objects"("id") ON DELETE CASCADE ON UPDATE NO ACTION,
        CONSTRAINT "FK_geo_delete_requests_requester" FOREIGN KEY ("requested_by_user_id")
          REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION,
        CONSTRAINT "FK_geo_delete_requests_approver" FOREIGN KEY ("approver_user_id")
          REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION
      )
    `);
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_geo_delete_requests_pending" ON "geo_delete_requests" ("geo_object_id") WHERE "status" = 'pending'`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_geo_delete_requests_approver" ON "geo_delete_requests" ("approver_user_id", "status", "due_at")`,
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
          'geo_track_delete_expired'
        ))
    `);

    await queryRunner.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ph_app') THEN
          GRANT SELECT, INSERT, UPDATE, DELETE ON "geo_object_messages" TO ph_app;
          GRANT USAGE, SELECT ON SEQUENCE "geo_object_messages_id_seq" TO ph_app;
          GRANT SELECT, INSERT, UPDATE, DELETE ON "geo_delete_requests" TO ph_app;
          GRANT USAGE, SELECT ON SEQUENCE "geo_delete_requests_id_seq" TO ph_app;
          GRANT SELECT, INSERT, DELETE ON "user_group_members" TO ph_app;
        END IF;
      END $$;
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DELETE FROM "notifications" WHERE "kind" IN (
        'geo_track_delete_request', 'geo_track_delete_requested',
        'geo_track_deleted', 'geo_track_delete_declined',
        'geo_track_delete_expired')`,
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

    await queryRunner.query(`DROP TABLE IF EXISTS "geo_delete_requests"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "geo_object_messages"`);
    await queryRunner.query(
      `DELETE FROM "user_group_members" WHERE "group_code" = 'topographers'`,
    );
    await queryRunner.query(
      `DELETE FROM "user_groups" WHERE "code" = 'topographers'`,
    );
  }
}

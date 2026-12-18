import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * «Тропы», шаг 6 (18.12.2026, миграция 145).
 *
 * Два новых доменных хранилища и два вида уведомлений:
 *
 * 1. `geo_photo_proposals` — предложение заменить фото объекта. Пользователь
 *    загружает одно фото, в чат ложится сообщение «предложил новое фото»;
 *    само предложение связано с этим сообщением, чтобы при выборе заменить
 *    текст на «заменил фото», а при отказе удалить и сообщение, и фото.
 *    Предложений на объект может быть несколько.
 * 2. `geo_author_dislikes` — накопительные дизлайки автора. Строка заводится
 *    при отклонении объекта с ответом топографа «конченый»; `geo_object_id`
 *    уникален, чтобы один и тот же отклонённый объект не дал двух дизлайков.
 *    Объект при этом удаляется, поэтому внешнего ключа на `geo_objects` нет:
 *    id остаётся в истории дизлайка. Порог 38 считается по числу строк.
 * 3. Уведомления `geo_photo_proposal` (трём случайным топографам) и
 *    `geo_author_banned` (админу сайта по вопросу членства).
 *
 * Права `ph_app` на новые таблицы выдаются здесь же: на проде роль отделена
 * от владельца схемы, и без грантов приложение не увидит таблицы.
 */
export class GeoPhotoProposalsDislikes1792439000000
  implements MigrationInterface
{
  name = 'GeoPhotoProposalsDislikes1792439000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "geo_photo_proposals" (
        "id" BIGSERIAL NOT NULL,
        "geo_object_id" bigint NOT NULL,
        "message_id" bigint NOT NULL,
        "author_user_id" uuid NOT NULL,
        "photo_id" uuid NOT NULL,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PK_geo_photo_proposals" PRIMARY KEY ("id"),
        CONSTRAINT "UQ_geo_photo_proposals_message" UNIQUE ("message_id"),
        CONSTRAINT "FK_geo_photo_proposals_object"
          FOREIGN KEY ("geo_object_id") REFERENCES "geo_objects"("id")
          ON DELETE CASCADE ON UPDATE NO ACTION,
        CONSTRAINT "FK_geo_photo_proposals_author"
          FOREIGN KEY ("author_user_id") REFERENCES "users"("id")
          ON DELETE CASCADE ON UPDATE NO ACTION,
        CONSTRAINT "FK_geo_photo_proposals_photo"
          FOREIGN KEY ("photo_id") REFERENCES "photos"("id")
          ON DELETE CASCADE ON UPDATE NO ACTION
      )
    `);
    await queryRunner.query(
      `CREATE INDEX "IDX_geo_photo_proposals_object"
        ON "geo_photo_proposals" ("geo_object_id")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_geo_photo_proposals_author"
        ON "geo_photo_proposals" ("author_user_id")`,
    );

    await queryRunner.query(`
      CREATE TABLE "geo_author_dislikes" (
        "id" BIGSERIAL NOT NULL,
        "author_user_id" uuid NOT NULL,
        "geo_object_id" bigint NOT NULL,
        "topographer_user_id" uuid NOT NULL,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PK_geo_author_dislikes" PRIMARY KEY ("id"),
        CONSTRAINT "UQ_geo_author_dislikes_object" UNIQUE ("geo_object_id"),
        CONSTRAINT "FK_geo_author_dislikes_author"
          FOREIGN KEY ("author_user_id") REFERENCES "users"("id")
          ON DELETE CASCADE ON UPDATE NO ACTION,
        CONSTRAINT "FK_geo_author_dislikes_topographer"
          FOREIGN KEY ("topographer_user_id") REFERENCES "users"("id")
          ON DELETE CASCADE ON UPDATE NO ACTION
      )
    `);
    await queryRunner.query(
      `CREATE INDEX "IDX_geo_author_dislikes_author"
        ON "geo_author_dislikes" ("author_user_id")`,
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
        'geo_riddle_solved', 'geo_track_mismatch',
        'geo_topographer_promoted', 'geo_photo_proposal',
        'geo_author_banned'
      ))
    `);

    await queryRunner.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ph_app') THEN
          GRANT SELECT, INSERT, UPDATE, DELETE ON "geo_photo_proposals" TO ph_app;
          GRANT USAGE, SELECT ON SEQUENCE "geo_photo_proposals_id_seq" TO ph_app;
          GRANT SELECT, INSERT, UPDATE, DELETE ON "geo_author_dislikes" TO ph_app;
          GRANT USAGE, SELECT ON SEQUENCE "geo_author_dislikes_id_seq" TO ph_app;
        END IF;
      END $$;
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DELETE FROM "notifications" WHERE "kind" IN ('geo_photo_proposal', 'geo_author_banned')`,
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
        'geo_riddle_solved', 'geo_track_mismatch',
        'geo_topographer_promoted'
      ))
    `);

    await queryRunner.query(`DROP TABLE IF EXISTS "geo_author_dislikes"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "geo_photo_proposals"`);
  }
}

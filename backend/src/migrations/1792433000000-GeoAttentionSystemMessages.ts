import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Системные сообщения чата и уведомление «обратить внимание» (16.12.2026,
 * миграция 139).
 *
 * Чат трека раньше хранил только сообщения людей. Теперь топограф может
 * править утверждённый трек, и каждая правка (название, тип, описание,
 * фото) ложится в чат системной строкой: `kind = 'system'`. Для обычных
 * сообщений `kind = 'user'` по умолчанию — старые строки миграция
 * заполняет сама через DEFAULT.
 *
 * Новый вид уведомления `geo_track_attention` — кнопка «обратить внимание»
 * в чате трека. Карточка живёт в общей секции `geo`, приоритет задаётся
 * на сервере (`notification-text.ts`), а повторное нажатие обновляет ту же
 * карточку получателя по `dedup_key`, а не плодит дубли.
 */
export class GeoAttentionSystemMessages1792433000000 implements MigrationInterface {
  name = 'GeoAttentionSystemMessages1792433000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "geo_object_messages"
        ADD COLUMN "kind" varchar(16) NOT NULL DEFAULT 'user'
    `);
    await queryRunner.query(`
      ALTER TABLE "geo_object_messages"
        ADD CONSTRAINT "chk_geo_object_messages_kind"
        CHECK ("kind" IN ('user', 'system'))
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
          'geo_track_delete_expired', 'geo_track_attention'
        ))
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DELETE FROM "notifications" WHERE "kind" = 'geo_track_attention'`,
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

    await queryRunner.query(
      `ALTER TABLE "geo_object_messages" DROP CONSTRAINT IF EXISTS "chk_geo_object_messages_kind"`,
    );
    await queryRunner.query(
      `ALTER TABLE "geo_object_messages" DROP COLUMN IF EXISTS "kind"`,
    );
  }
}

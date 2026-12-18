import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Точки и загадки «Тропов» (18.12.2026, миграция 143).
 *
 * Новых таблиц и колонок нет: точки живут в `geo_objects` с
 * `geometry_kind = 'point'`, а загадка — это тип `riddle` из справочника.
 * Меняется только CHECK видов уведомлений: появляется `geo_riddle_solved`
 * — карточка автору о первом сообщении в чате его загадки.
 *
 * Заодно в CHECK явно перечислен `geo_track_attention`: миграция 139 уже
 * добавила его в базу, но сущность `Notification` отставала от схемы.
 */
export class GeoPointsRiddles1792437000000 implements MigrationInterface {
  name = 'GeoPointsRiddles1792437000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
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
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DELETE FROM "notifications" WHERE "kind" = 'geo_riddle_solved'`,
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
        'geo_track_delete_expired', 'geo_track_attention'
      ))
    `);
  }
}

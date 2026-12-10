import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * «Трансфер: произошли изменения» — новый вид уведомления (10.12.2026).
 *
 * Заказчик после живой проверки похода «Порожистый» (5298): в «Трансфере»
 * нет живых обновлений между окнами, а кроме личного «остался без места»
 * нужна общая карточка на прочие правки раздела — изменение рейсов,
 * посадку, уход пассажира, — с кнопкой «Перейти в раздел».
 *
 * **Почему новый вид, а не `transfer_lost`.** У них разный адресат и разный
 * текст: «проблемы с транспортом» — лично потерявшему место, а «произошли
 * изменения» — всему составу, кроме автора правки. Смешать их значило бы
 * либо врать про потерю места, либо не сообщать о рейсах вовсе.
 *
 * Задним числом строк не заводим: изменения — событие, а не состояние;
 * после выкатки первая же правка раздела даст карточку.
 *
 * Вниз — строки нового вида и прежний CHECK (состав из миграции 126).
 */
export class TransferChangedNotifications1792421000000
  implements MigrationInterface
{
  name = 'TransferChangedNotifications1792421000000';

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
          'almanac_changed', 'trip_chat', 'direct_chat'
        ))
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DELETE FROM "notifications" WHERE "kind" = 'transfer_changed'`,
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
          'invite_declined', 'transfer_seat', 'transfer_lost', 'tent_lost',
          'meals_layout', 'meals_purchase', 'role_assigned', 'role_removed',
          'trip_expense', 'almanac_created', 'almanac_changed', 'trip_chat',
          'direct_chat'
        ))
    `);
  }
}

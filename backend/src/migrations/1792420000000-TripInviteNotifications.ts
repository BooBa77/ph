import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Приглашение и отказ от приглашения — два новых вида уведомлений
 * (08.12.2026).
 *
 * Заказчик прогнал тестовый поход «Идол» и нашёл дыру в уведомлениях:
 * **приглашённому не пришло приглашение**, а **пригласивший не узнал
 * об отказе**. Раньше и то, и другое жило только в базе и в системной
 * строке чата участников: приглашённый видел поход в «Моих походах»,
 * если сам догадывался туда зайти, а отказавшийся исчезал из списка
 * приглашённых молча.
 *
 * **Почему два вида, а не один.** У них разные получатели (приглашённый /
 * пригласивший и организатор), разные тексты и разный момент жизни:
 * `trip_invite` закрывается вместе с приглашением, `invite_declined`
 * живёт своей карточкой. Смешать их в `participant_joined` значило бы
 * получить «нового участника», которого в походе нет.
 *
 * **Задним числом — только висящие приглашения.** На dev в походе 4937
 * приглашение 9bd2e553 висело без карточки; иначе приглашённый увидел бы
 * новую ручку только на следующем приглашении. На проде походов нет,
 * перенос ничего не задевает.
 *
 * Вниз — строки обоих видов и прежний CHECK.
 */
export class TripInviteNotifications1792420000000
  implements MigrationInterface
{
  name = 'TripInviteNotifications1792420000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // Старый CHECK не пропустит новые виды — снимаем до вставки строк.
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

    /**
     * Висящие приглашения получают карточку сразу. Пригласивший — автор
     * тикета (`created_by_user_id`), а не обязательно организатор: с
     * открытым участием приглашать может любой идущий (13.11.2026).
     */
    await queryRunner.query(`
      INSERT INTO "notifications" (
        "recipient_user_id", "kind", "title", "announce", "body",
        "dedup_key", "trip_id"
      )
      SELECT p."user_id",
             'trip_invite',
             'Приглашение в поход',
             o."name",
             COALESCE(creator."display_name", org."display_name")
               || ' приглашает тебя в поход «' || o."name" || '»',
             'trip_invite:' || p."trip_id" || ':' || p."user_id",
             p."trip_id"
        FROM "trip_participants" p
        JOIN "trips" t ON t."id" = p."trip_id"
        JOIN "objects" o ON o."id" = t."goal_object_id"
        JOIN "trip_membership_requests" r
          ON r."trip_id" = p."trip_id"
         AND r."user_id" = p."user_id"
         AND r."direction" = 'invite'
        LEFT JOIN "users" creator ON creator."id" = r."created_by_user_id"
        JOIN "users" org ON org."id" = t."organizer_user_id"
       WHERE p."status" = 'invited'
      ON CONFLICT ("recipient_user_id", "dedup_key") DO NOTHING
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DELETE FROM "notifications" WHERE "kind" IN ('trip_invite', 'invite_declined')`,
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
          'participant_left', 'participant_request', 'transfer_seat',
          'transfer_lost', 'tent_lost', 'meals_layout', 'meals_purchase',
          'role_assigned', 'role_removed', 'trip_expense', 'almanac_created',
          'almanac_changed', 'trip_chat', 'direct_chat'
        ))
    `);
  }
}

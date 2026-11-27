import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * «Запрос на участие» — новый вид уведомления (28.11.2026).
 *
 * Заказчик: «забыли уведомление». Когда человек подаёт заявку, организатор
 * должен узнать об этом сразу, а не после перезагрузки «Участников».
 * Поэтому у карточки свой вид `participant_request`, а не текст в
 * `participant_joined`: у неё другой получатель (организаторы), другие
 * кнопки («Принять», «Чат», «Отклонить») и другой момент жизни — карточка
 * исчезает вместе с тикетом.
 *
 * **Ждёт решения — значит, не закрывается случайно.** Вид входит в список
 * `READ_ALL_KEEPS` рядом с деньгами: двойная галочка не должна стирать
 * уведомление о заявке, которое ещё не разобрали.
 *
 * **Ссылка на кандидата — колонкой.** Кнопки «Принять»/«Отклонить» —
 * это `POST`/`DELETE /trips/:id/requests/:userId`, а имя и аватарка для
 * содержимого карточки приходят из той же строки `users`. Хранить это
 * в тексте `body` значило бы разбирать имя обратно и потерять аватарку.
 * `subject_user_id` — тот же приём, что `conversation_id` и `trip_id`.
 *
 * **Существующие заявки получают карточку сразу.** На dev-стенде в походе
 * 1674 висели две заявки без уведомлений; без переноса организатор увидел бы
 * новую ручку только на следующей заявке. На проде походов нет, поэтому
 * перенос ничего не задевает.
 *
 * Вниз — строки нового вида, колонка, ссылка и прежний CHECK.
 */
export class ParticipantRequestNotification1792399000000
  implements MigrationInterface
{
  name = 'ParticipantRequestNotification1792399000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "notifications" ADD COLUMN "subject_user_id" uuid`,
    );

    await queryRunner.query(`
      ALTER TABLE "notifications"
        ADD CONSTRAINT "FK_notifications_subject"
        FOREIGN KEY ("subject_user_id") REFERENCES "users"("id")
        ON DELETE CASCADE
    `);

    // Старый CHECK не пропустит новый вид — снимаем до вставки строк.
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

    /**
     * Перенос уже висящих заявок. Получатели — организатор и соорганизаторы:
     * те же, кому их показывает вкладка «Участники» (`listRequests`).
     * `UNION` (а не `UNION ALL`) убирает случай, когда организатор ещё и
     * носит роль соорганизатора.
     */
    await queryRunner.query(`
      INSERT INTO "notifications" (
        "recipient_user_id", "kind", "title", "announce", "body",
        "dedup_key", "trip_id", "subject_user_id"
      )
      SELECT o."user_id",
             'participant_request',
             'Запрос на участие',
             u."display_name",
             u."display_name" || ' желает принять участие',
             'participant_request:' || r."trip_id" || ':' || r."user_id",
             r."trip_id",
             r."user_id"
        FROM "trip_membership_requests" r
        JOIN "users" u ON u."id" = r."user_id"
        JOIN (
          SELECT t."id" AS trip_id, t."organizer_user_id" AS user_id
            FROM "trips" t
          UNION
          SELECT p."trip_id", p."user_id"
            FROM "trip_participants" p
            JOIN "trip_participant_roles" tpr
              ON tpr."trip_id" = p."trip_id" AND tpr."user_id" = p."user_id"
            JOIN "roles" role
              ON role."id" = tpr."role_id" AND role."code" = 'coOrganizer'
        ) o ON o."trip_id" = r."trip_id"
       WHERE r."direction" = 'apply'
         AND o."user_id" <> r."user_id"
      ON CONFLICT ("recipient_user_id", "dedup_key") DO NOTHING
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DELETE FROM "notifications" WHERE "kind" = 'participant_request'`,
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
          'participant_left', 'transfer_seat', 'transfer_lost', 'tent_lost',
          'meals_layout', 'meals_purchase', 'role_assigned', 'role_removed',
          'trip_expense', 'almanac_created', 'almanac_changed', 'trip_chat',
          'direct_chat'
        ))
    `);

    await queryRunner.query(
      `ALTER TABLE "notifications" DROP CONSTRAINT IF EXISTS "FK_notifications_subject"`,
    );

    await queryRunner.query(
      `ALTER TABLE "notifications" DROP COLUMN "subject_user_id"`,
    );
  }
}

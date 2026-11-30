import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Передача истории человека без аккаунта настоящему аккаунту (30.11.2026).
 *
 * Заказчик: «Люди без аккаунта могут завести свой аккаунт… нужно
 * сопоставить эти аккаунты, передать историю нашего виртуального аккаунта
 * в реальный. Лучше всего в плашке этого аккаунта добавить текстовую
 * ссылку „Завёл аккаунт“; появляется поле для выбора аккаунта, ему
 * отправляется в личку запрос… В случае подтверждения сканируются все
 * походы пользователя и в них виртуальный участник заменяется на реального».
 *
 * ## Одна таблица на запрос
 *
 * `virtual_account_claims` — кто просит (`owner_user_id`), какую запись
 * передаёт (`virtual_user_id`), какому аккаунту (`target_user_id`) и чем
 * закончилось (`state`, `decided_at`). Кнопки ответа живут в
 * `message_actions` (`kind = 'virtual_claim'`), ссылка на действие —
 * `action_id`.
 *
 * ## Частичный уникальный индекс
 *
 * `(virtual_user_id) WHERE state = 'pending'` — один активный запрос на
 * запись. Повторный запрос после отказа разрешён: `declined` в индекс
 * не входит, и человек может попробовать другой аккаунт.
 *
 * ## Слияние истории — не в миграции
 *
 * Миграция только заводит таблицу: перенос данных делает сервис при
 * подтверждении запроса, и он же отвечает за конфликты составов
 * (`trip_participants` и таблицы с уникальными ключами «поход + человек»).
 * В SQL-миграции это было бы непроверяемо и необратимо.
 */
export class VirtualAccountClaims1792405000000 implements MigrationInterface {
  name = 'VirtualAccountClaims1792405000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "virtual_account_claims" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "owner_user_id" uuid NOT NULL,
        "virtual_user_id" uuid NOT NULL,
        "target_user_id" uuid NOT NULL,
        "action_id" bigint,
        "state" varchar(20) NOT NULL DEFAULT 'pending',
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "decided_at" timestamptz,
        CONSTRAINT "chk_virtual_account_claims_state"
          CHECK ("state" IN ('pending', 'accepted', 'declined')),
        CONSTRAINT "chk_virtual_account_claims_people"
          CHECK ("owner_user_id" <> "virtual_user_id"
             AND "owner_user_id" <> "target_user_id"
             AND "virtual_user_id" <> "target_user_id"),
        CONSTRAINT "FK_virtual_account_claims_owner"
          FOREIGN KEY ("owner_user_id") REFERENCES "users"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_virtual_account_claims_virtual"
          FOREIGN KEY ("virtual_user_id") REFERENCES "users"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_virtual_account_claims_target"
          FOREIGN KEY ("target_user_id") REFERENCES "users"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_virtual_account_claims_action"
          FOREIGN KEY ("action_id") REFERENCES "message_actions"("id") ON DELETE SET NULL
      )
    `);

    await queryRunner.query(`
      CREATE UNIQUE INDEX "UQ_virtual_account_claims_pending"
        ON "virtual_account_claims" ("virtual_user_id")
        WHERE "state" = 'pending'
    `);

    await queryRunner.query(`
      CREATE INDEX "IDX_virtual_account_claims_owner"
        ON "virtual_account_claims" ("owner_user_id", "state")
    `);

    await queryRunner.query(`
      CREATE INDEX "IDX_virtual_account_claims_target"
        ON "virtual_account_claims" ("target_user_id", "state")
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP INDEX IF EXISTS "IDX_virtual_account_claims_target"`,
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS "IDX_virtual_account_claims_owner"`,
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS "UQ_virtual_account_claims_pending"`,
    );
    await queryRunner.query(`DROP TABLE IF EXISTS "virtual_account_claims"`);
  }
}

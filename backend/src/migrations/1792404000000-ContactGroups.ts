import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * «Одногруппники» и кастомные группы контактов (30.11.2026).
 *
 * Заказчик: «Добавляем встроенную секцию „Одногруппники“. В эту группу
 * попадают участники, с которыми пользователь сходил в поход… В эту группу
 * нельзя добавлять вручную, но можно исключить. И если исключить кого-то,
 * а потом сходить с ним в поход, он опять добавится. Добавляем функционал
 * создания/редактирования/удаления кастомных групп — наименование группы,
 * добавление/удаление участников. Родню пропускаем».
 *
 * ## Одногруппники не хранятся списком, а считаются
 *
 * Состав «Одногруппников» выводится из походов: оба `going`, поход завершён
 * (`completed_at`), не отменён. Хранить копию списка значило бы заводить
 * вторую правду рядом с `trip_participants` и чинить её на каждом
 * завершении, отмене и исключении.
 *
 * `contact_exclusions` хранит **только исключения** и момент исключения.
 * Этого достаточно для правила «исключил, потом сходил — вернулся»: человек
 * остаётся исключённым, пока у пары нет общего завершённого похода **позже
 * исключения** (`trips.completed_at > contact_exclusions.created_at`).
 * Поэтому отметка не удаляется и не переписывается — она просто перестаёт
 * действовать, а новая не нужна.
 *
 * ## Кастомные группы — две таблицы
 *
 * `contact_groups` (имя, владелец) и `contact_group_members` (состав).
 * Группа личная: `owner_user_id` с `ON DELETE CASCADE`, чужую не видно
 * и не править. Имя уникально у владельца без учёта регистра — это правило
 * сервиса (`lower(name)`), а в базе стоит обычный уникальный индекс:
 * функциональный индекс TypeORM не умеет описывать в сущности, и
 * `schema:log` показывал бы расхождение на пустом месте.
 *
 * ## Почему `contact_group_members.user_id` ссылается на `users`, а не на
 * `trip_participants`
 *
 * Группа — про людей, а не про участие: человек может быть добавлен
 * в группу, даже если вы вместе пока никуда не ходили. Ссылка на `users`
 * ещё и чистит состав при физическом удалении человека.
 */
export class ContactGroups1792404000000 implements MigrationInterface {
  name = 'ContactGroups1792404000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "contact_groups" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "owner_user_id" uuid NOT NULL,
        "name" varchar(60) NOT NULL,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "FK_contact_groups_owner"
          FOREIGN KEY ("owner_user_id") REFERENCES "users"("id") ON DELETE CASCADE
      )
    `);

    await queryRunner.query(`
      CREATE UNIQUE INDEX "UQ_contact_groups_owner_name"
        ON "contact_groups" ("owner_user_id", "name")
    `);

    await queryRunner.query(`
      CREATE TABLE "contact_group_members" (
        "group_id" uuid NOT NULL,
        "user_id" uuid NOT NULL,
        "added_at" timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY ("group_id", "user_id"),
        CONSTRAINT "FK_contact_group_members_group"
          FOREIGN KEY ("group_id") REFERENCES "contact_groups"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_contact_group_members_user"
          FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE
      )
    `);

    await queryRunner.query(`
      CREATE INDEX "IDX_contact_group_members_user"
        ON "contact_group_members" ("user_id")
    `);

    await queryRunner.query(`
      CREATE TABLE "contact_exclusions" (
        "owner_user_id" uuid NOT NULL,
        "user_id" uuid NOT NULL,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY ("owner_user_id", "user_id"),
        CONSTRAINT "chk_contact_exclusions_self"
          CHECK ("owner_user_id" <> "user_id"),
        CONSTRAINT "FK_contact_exclusions_owner"
          FOREIGN KEY ("owner_user_id") REFERENCES "users"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_contact_exclusions_user"
          FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE
      )
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "contact_exclusions"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_contact_group_members_user"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "contact_group_members"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "UQ_contact_groups_owner_name"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "contact_groups"`);
  }
}

import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Группы пользователей и история проекта (05.12.2026).
 *
 * Заказчик отделил два узких права от админского: картограф уточняет
 * координаты объекта ссылкой nakarte.me, исследователь добавляет новые
 * объекты. Это не «роль» в походе (`roles`) и не админ: человек может быть
 * и тем, и другим, а права выдаются по группе, а не по одному UUID.
 *
 * `user_groups` — сам справочник групп (код + название), `user_group_members`
 * — членство. Группы создаются здесь, потому что это часть схемы: код группы
 * (`cartographers`, `researchers`) читает бэкенд, и опечатка в нём должна
 * ломать миграцию, а не тихо отнимать доступ. Членство в dev заводится
 * отдельно — это данные стенда, а не схема.
 *
 * `project_history` — общая лента изменений проекта. Пишется в той же
 * транзакции, что и само изменение: строка «исследователь Борис добавил
 * объект «Пик Черского»» не должна появляться, если объект не создался.
 * Имена актора и объекта лежат рядом с id: история остаётся читаемой после
 * переименования или удаления пользователя, а FK обнуляется, а не уносит
 * событие за собой.
 *
 * Гранты `ph_app` — как в соседних миграциях: рантайм ходит под DML-ролью,
 * и без них новые таблицы для приложения просто не существуют.
 */
export class UserGroupsAndProjectHistory1792414000000
  implements MigrationInterface
{
  name = 'UserGroupsAndProjectHistory1792414000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "user_groups" (
        "code" varchar(30) NOT NULL,
        "title" varchar(100) NOT NULL,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PK_user_groups" PRIMARY KEY ("code")
      )
    `);

    await queryRunner.query(`
      INSERT INTO "user_groups" ("code", "title") VALUES
        ('cartographers', 'Картографы'),
        ('researchers', 'Исследователи')
    `);

    await queryRunner.query(`
      CREATE TABLE "user_group_members" (
        "group_code" varchar(30) NOT NULL,
        "user_id" uuid NOT NULL,
        "added_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PK_user_group_members" PRIMARY KEY ("group_code", "user_id"),
        CONSTRAINT "FK_user_group_members_group" FOREIGN KEY ("group_code")
          REFERENCES "user_groups"("code") ON DELETE CASCADE ON UPDATE NO ACTION,
        CONSTRAINT "FK_user_group_members_user" FOREIGN KEY ("user_id")
          REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION
      )
    `);
    await queryRunner.query(
      `CREATE INDEX "IDX_user_group_members_user" ON "user_group_members" ("user_id")`,
    );

    await queryRunner.query(`
      CREATE TABLE "project_history" (
        "id" bigserial NOT NULL,
        "event" varchar(60) NOT NULL,
        "actor_user_id" uuid,
        "actor_name" varchar(50) NOT NULL,
        "object_id" bigint,
        "object_name" varchar(200),
        "details" jsonb,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PK_project_history" PRIMARY KEY ("id"),
        CONSTRAINT "FK_project_history_actor" FOREIGN KEY ("actor_user_id")
          REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION,
        CONSTRAINT "FK_project_history_object" FOREIGN KEY ("object_id")
          REFERENCES "objects"("id") ON DELETE SET NULL ON UPDATE NO ACTION
      )
    `);
    await queryRunner.query(
      `CREATE INDEX "IDX_project_history_created_at" ON "project_history" ("created_at")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_project_history_object" ON "project_history" ("object_id")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_project_history_actor" ON "project_history" ("actor_user_id")`,
    );

    await queryRunner.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ph_app') THEN
          GRANT SELECT ON "user_groups" TO ph_app;
          GRANT SELECT, INSERT, UPDATE, DELETE ON "user_group_members" TO ph_app;
          GRANT SELECT, INSERT, UPDATE, DELETE ON "project_history" TO ph_app;
          GRANT USAGE, SELECT ON SEQUENCE "project_history_id_seq" TO ph_app;
        END IF;
      END $$;
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "project_history"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "user_group_members"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "user_groups"`);
  }
}

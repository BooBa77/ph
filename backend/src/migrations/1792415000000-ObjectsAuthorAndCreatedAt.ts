import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Автор объекта и дата создания (05.12.2026).
 *
 * Заказчик: объект, заведённый исследователем, принадлежит ему — править
 * и удалять его может только автор, даже если автор не картограф. У объектов,
 * пришедших с nature.baikal.ru, автора-пользователя нет: `author_user_id`
 * остаётся `NULL`, и это не «неизвестно кто», а признак импорта. По нему
 * картограф и получает право уточнять координаты.
 *
 * `created_at` — дата появления объекта в проекте. У четырёх с половиной
 * тысяч импортированных объектов её нет и быть не может: сайт такой даты
 * не отдаёт, а выдуманная дата в карточке хуже пустого места. Новым объектам
 * дату ставит приложение в той же транзакции, что и вставку.
 *
 * FK на `users` — `ON DELETE SET NULL`: физическое удаление человека
 * превращает его объект в импортированный (NULL), а не уносит объект
 * из справочника. Мягкое удаление пользователя (`users.deleted_at`) поле
 * не трогает.
 *
 * Индекс по `author_user_id` нужен не для красоты: по нему проверяется
 * авторство при `PATCH`/`DELETE` и будущий список «мои объекты».
 */
export class ObjectsAuthorAndCreatedAt1792415000000
  implements MigrationInterface
{
  name = 'ObjectsAuthorAndCreatedAt1792415000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "objects" ADD COLUMN "author_user_id" uuid`,
    );
    await queryRunner.query(
      `ALTER TABLE "objects" ADD COLUMN "created_at" timestamptz`,
    );

    await queryRunner.query(
      `ALTER TABLE "objects" ADD CONSTRAINT "FK_objects_author" FOREIGN KEY ("author_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_objects_author_user_id" ON "objects" ("author_user_id")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_objects_author_user_id"`);
    await queryRunner.query(
      `ALTER TABLE "objects" DROP CONSTRAINT IF EXISTS "FK_objects_author"`,
    );
    await queryRunner.query(`ALTER TABLE "objects" DROP COLUMN "created_at"`);
    await queryRunner.query(
      `ALTER TABLE "objects" DROP COLUMN "author_user_id"`,
    );
  }
}

import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Вернуть автора объектам, созданным до появления колонки (06.12.2026).
 *
 * Между миграцией `UserGroupsAndProjectHistory` (автор ещё не хранился,
 * но событие `object_created` уже писало актора) и `ObjectsAuthorAndCreatedAt`
 * прошло несколько часов. Всё, что исследователи успели завести в этот
 * промежуток, легло в `objects` без `author_user_id` и без `created_at`:
 * в карточке такой объект выглядел импортированным, картограф мог менять
 * ему координаты, а сам автор не мог ни править, ни удалить.
 *
 * Так и остался `DEV Ушаковская пещера` (4862): его создал Борис, а в базе
 * автора не было. Факт создания при этом записан — берём автора и дату
 * оттуда. Дата создания — время события, а не время миграции: это
 * единственный честный источник.
 *
 * Идемпотентно и без потерь: трогаем только строки, где `author_user_id`
 * ещё `NULL`, и только при наличии события создания с живым актором.
 * Если человек удалён, `project_history.actor_user_id` уже `NULL`
 * (`ON DELETE SET NULL`), и объект остаётся импортированным — выдумывать
 * автора нельзя.
 *
 * `down` — no-op: обратная операция стёрла бы и настоящих авторов, которых
 * приложение записало после миграции 121. Откат этого шага — восстановление
 * из дампа, а не обнуление поля.
 */
export class ObjectsAuthorBackfill1792416000000 implements MigrationInterface {
  name = 'ObjectsAuthorBackfill1792416000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      UPDATE "objects" AS object
      SET
        "author_user_id" = creation."actor_user_id",
        "created_at" = creation."created_at"
      FROM (
        SELECT DISTINCT ON ("object_id")
          "object_id",
          "actor_user_id",
          "created_at"
        FROM "project_history"
        WHERE "event" = 'object_created'
          AND "object_id" IS NOT NULL
          AND "actor_user_id" IS NOT NULL
        ORDER BY "object_id", "created_at" ASC
      ) AS creation
      WHERE object."id" = creation."object_id"
        AND object."author_user_id" IS NULL
    `);
  }

  public async down(): Promise<void> {
    // Намеренно пусто: см. комментарий к классу.
  }
}

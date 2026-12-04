import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * «Новые объекты сайта» больше не нужны (05.12.2026).
 *
 * Заказчик: админский экран «Новые объекты» убран, достаточно обмена
 * книгой — новый объект сайта и так появляется в книге строкой «создать»,
 * и человек сам решает, заводить ли его. Сторож `nature-watch.mjs`,
 * который писал сюда, удалён вместе с экраном; таблица осталась без
 * читателей и писателей.
 *
 * Удаление безопасно: строки служебные (факт «на сайте есть объект,
 * которого нет в справочнике»), на проде таблицы нет — образ от
 * 16.10.2026 эту миграцию не применял. В dev 345 старых строк не нужны:
 * книга завела 342 объекта, остальное — вторые страницы.
 *
 * `down` возвращает таблицу в том виде, в каком её создала миграция
 * `ObjectSiteNews`, — откат схемы не должен терять структуру.
 */
export class DropObjectSiteNews1792413000000 implements MigrationInterface {
  name = 'DropObjectSiteNews1792413000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "object_site_news"`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "object_site_news" (
        "id" bigserial PRIMARY KEY,
        "object_key" varchar(300) NOT NULL,
        "name" varchar(200) NOT NULL,
        "type" varchar(50) NOT NULL,
        "region" varchar(50) NOT NULL,
        "url" varchar(500) NOT NULL,
        "first_seen_at" timestamptz NOT NULL DEFAULT now(),
        "last_seen_at" timestamptz NOT NULL DEFAULT now(),
        "acknowledged_at" timestamptz,
        CONSTRAINT "UQ_object_site_news_key" UNIQUE ("object_key")
      )
    `);
  }
}

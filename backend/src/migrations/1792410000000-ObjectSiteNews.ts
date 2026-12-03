import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Новые объекты «Природы Байкала» — сообщение в админку (04.12.2026).
 *
 * Заказчик: cron периодически проверяет сайт и «выдаёт сообщение в админку»
 * о новых объектах. Это не очередь импорта и не данные заказчика: строка —
 * факт «на сайте появился объект, которого нет в нашем справочнике»,
 * и админ либо заводит его сидом, либо отмечает просмотренным.
 *
 * **Почему отдельная таблица, а не `notifications`.** Уведомления в проекте
 * привязаны к походу и раскладываются по секциям походов; сообщение «на
 * сайте новая вершина» туда не помещается ни по смыслу, ни по схеме.
 *
 * **`object_key` уникален.** Это `<район>|<раздел>|<слаг>` — тот же ключ,
 * по которому снимок сайта отличается от справочника. Повторный прогон
 * cron обновляет `last_seen_at`, а не плодит строки; `first_seen_at`
 * остаётся первым днём, когда объект увидели.
 *
 * **`acknowledged_at`** — админ посмотрел. Такие строки в списке не
 * показываются, но остаются в таблице: история полезна, а места она
 * не занимает. Если объект заведут в справочник, `nature-watch.mjs`
 * отметит строку сам.
 */
export class ObjectSiteNews1792410000000 implements MigrationInterface {
  name = 'ObjectSiteNews1792410000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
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

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "object_site_news"`);
  }
}

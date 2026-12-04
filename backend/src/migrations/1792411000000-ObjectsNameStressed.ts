import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Имя с ударением — отдельная колонка (04.12.2026).
 *
 * Заказчик: у бурятских названий ударение имеет смысл, и сайт передаёт его
 * HTML-сущностью `&#769;` (U+0301). В основном имени ударение хранить
 * неудобно: поиск по «турка» перестаёт находить «турка́», а сопоставление
 * с сайтом и Excel ломается на каждом имени.
 *
 * Поэтому рабочее имя (`objects.name`) остаётся чистым, а ударение живёт
 * здесь и показывается ровно в одном месте — в карточке объекта:
 * «Хабарай (Хабара́й)». Почти всегда `NULL`.
 *
 * В колонке — **символ** U+0301, а не HTML-сущность: сущность в базе
 * уже один раз привела к именам вида «Турка&#769;».
 */
export class ObjectsNameStressed1792411000000 implements MigrationInterface {
  name = 'ObjectsNameStressed1792411000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "objects" ADD "name_stressed" varchar(200)`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "objects" DROP COLUMN "name_stressed"`);
  }
}

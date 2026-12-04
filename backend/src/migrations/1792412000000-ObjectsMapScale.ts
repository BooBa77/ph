import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Масштаб карты объекта (04.12.2026).
 *
 * Карта — `iframe` nakarte.me; зум задаётся в адресе (`m=зум/широта/долгота`).
 * Для точечных объектов он вычислялся из источника координат: `exact` — 13,
 * `scheme` — 12. Озёра — площадные объекты: точка на карте у них одна, но
 * в масштабе 13 видно само озеро, а не окрестности. Заказчик просил колонку
 * «Масштаб» и значение по умолчанию 13; храним его здесь, чтобы правка из
 * книги обмена переживала выгрузку.
 *
 * `NULL` — масштаб не задан: карточка берёт прежнее правило (13 для точных,
 * 12 для приближённых). Ограничение 1…19 — диапазон тайлов nakarte.
 */
export class ObjectsMapScale1792412000000 implements MigrationInterface {
  name = 'ObjectsMapScale1792412000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "objects" ADD "map_scale" smallint`,
    );
    await queryRunner.query(
      `ALTER TABLE "objects" ADD CONSTRAINT "chk_objects_map_scale" ` +
        `CHECK ("map_scale" IS NULL OR ("map_scale" >= 1 AND "map_scale" <= 19))`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "objects" DROP CONSTRAINT "chk_objects_map_scale"`,
    );
    await queryRunner.query(`ALTER TABLE "objects" DROP COLUMN "map_scale"`);
  }
}

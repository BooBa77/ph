import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * «Маршруты»: флаг «с палатками» (21.12.2026, миграция 150).
 *
 * Замечание владельца после фронтенда «Маршрутов»: у маршрута должен быть
 * признак ночёвок в палатках. Это свойство самого маршрута, а не похода:
 * маршрут описывает путь («три дня на Витязь, ночёвки в палатках»), и по
 * нему человек решает, подходит ли он ему. Поход, созданный на основе
 * маршрута, флаг не копирует — у похода свои «Ночёвки» и «Палатки».
 *
 * Колонка `has_tents` логическая и по умолчанию `false`: старые маршруты
 * (как и новые без выбранного флага) считаются «без палаток», а не
 * «неизвестно» — признак необязательный.
 */
export class RouteTents1792444000000 implements MigrationInterface {
  name = 'RouteTents1792444000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "routes" ADD COLUMN "has_tents" boolean NOT NULL DEFAULT false`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "routes" DROP COLUMN "has_tents"`);
  }
}

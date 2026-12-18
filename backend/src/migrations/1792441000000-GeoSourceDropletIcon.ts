import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Значок «Источника» — капля (18.12.2026, миграция 147).
 *
 * Шаг 1 «Троп» заменил каплю бутылкой (`bottle`) по заказанному набору,
 * владелец попросил вернуть каплю. Фронтенд понимает и `bottle` как
 * синоним `droplet`, но справочник должен хранить актуальное имя, чтобы
 * новым клиентам и выгрузкам не доставалось устаревшее. Остальные типы
 * не трогаем.
 */
export class GeoSourceDropletIcon1792441000000
  implements MigrationInterface
{
  name = 'GeoSourceDropletIcon1792441000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `UPDATE "geo_types" SET "icon" = 'droplet' WHERE "code" = 'spring'`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `UPDATE "geo_types" SET "icon" = 'bottle' WHERE "code" = 'spring'`,
    );
  }
}

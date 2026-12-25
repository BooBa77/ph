import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * «Тропы», шаг «Показ развилок» — пять лучей у развилки (25.12.2026,
 * миграция 154).
 *
 * Развилка в `geo_track_forks` (миграция 152) хранит ожидаемую степень узла
 * `arms`: 3 — Y/У, 4 — X/Х, 6 — Ж. Форма «Новый трек» разрешила и
 * пятилучевой вариант (5), поэтому CHECK расширяется до `3, 4, 5, 6`.
 * Имя ограничения оставляем прежним — его знает entity и миграция 152.
 *
 * `down` сначала убирает строки с `arms = 5`: иначе старая CHECK `(3, 4, 6)`
 * не встанет и откат упадёт. Остальные лучи не трогаем.
 *
 * Миграция только на dev; на прод не выкатывается.
 */
export class GeoTrackForkFiveArms1792448000000 implements MigrationInterface {
  name = 'GeoTrackForkFiveArms1792448000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "geo_track_forks"
         DROP CONSTRAINT "chk_geo_track_forks_arms"`,
    );
    await queryRunner.query(
      `ALTER TABLE "geo_track_forks"
         ADD CONSTRAINT "chk_geo_track_forks_arms"
         CHECK ("arms" IN (3, 4, 5, 6))`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DELETE FROM "geo_track_forks" WHERE "arms" = 5`);
    await queryRunner.query(
      `ALTER TABLE "geo_track_forks"
         DROP CONSTRAINT "chk_geo_track_forks_arms"`,
    );
    await queryRunner.query(
      `ALTER TABLE "geo_track_forks"
         ADD CONSTRAINT "chk_geo_track_forks_arms"
         CHECK ("arms" IN (3, 4, 6))`,
    );
  }
}

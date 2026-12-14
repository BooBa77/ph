import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Треки планируемого похода (14.12.2026, миграция 135).
 *
 * Заказчик: организатор публикует треки планируемого похода теми же
 * механизмами, что и после похода; при завершении похода планируемые
 * треки удаляются, показывается существующая секция результатов.
 * Модель та же таблица `trip_tracks` с фазой `planned`/`result`:
 * существующие строки — результаты, поэтому `DEFAULT 'result'` и NOT NULL
 * ничего не переписывают.
 *
 * CHECK — как у способа перемещения: список закрытый, новая фаза
 * приходит миграцией, а не опечаткой.
 */
export class TripTrackPhase1792429000000 implements MigrationInterface {
  name = 'TripTrackPhase1792429000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "trip_tracks"
        ADD "phase" varchar(16) NOT NULL DEFAULT 'result',
        ADD CONSTRAINT "chk_trip_tracks_phase" CHECK (
          "phase" IN ('planned', 'result')
        )
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "trip_tracks" DROP CONSTRAINT "chk_trip_tracks_phase"`,
    );
    await queryRunner.query(`ALTER TABLE "trip_tracks" DROP COLUMN "phase"`);
  }
}

import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Фото записи дневника: до десяти (06.12.2026).
 *
 * Заказчик после живой проверки уточнил лимит: было «до 9» (сетка 3×3),
 * стало «до 10». Меняется только потолок слота `position`; сама таблица,
 * индексы, каскады и порядок выдачи остаются прежними.
 *
 * **Миграцию 123 не правим.** Она уже применена в dev (и уедет на прод
 * как есть): менять применённую миграцию — значит разойтись с историей
 * схемы. Поэтому расширение CHECK идёт отдельной миграцией 124, а
 * `MAX_DIARY_PHOTOS` в коде поднят до 10 — entity и схема совпадают,
 * `schema:log` чист.
 */
export class TripDiaryPhotosTen1792418000000 implements MigrationInterface {
  name = 'TripDiaryPhotosTen1792418000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "trip_diary_photos"
         DROP CONSTRAINT "chk_trip_diary_photos_position"`,
    );

    await queryRunner.query(
      `ALTER TABLE "trip_diary_photos"
         ADD CONSTRAINT "chk_trip_diary_photos_position"
         CHECK ("position" BETWEEN 0 AND 9)`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // Откат к девяти: десятый слот (position = 9) в старую схему не влезает.
    // Удаляем такие строки до возврата CHECK — иначе откат упадёт на
    // существующих данных. Файлы останутся сиротами в томе: это откат
    // схемы, а не пользовательская операция.
    await queryRunner.query(
      `DELETE FROM "trip_diary_photos" WHERE "position" = 9`,
    );

    await queryRunner.query(
      `ALTER TABLE "trip_diary_photos"
         DROP CONSTRAINT "chk_trip_diary_photos_position"`,
    );

    await queryRunner.query(
      `ALTER TABLE "trip_diary_photos"
         ADD CONSTRAINT "chk_trip_diary_photos_position"
         CHECK ("position" BETWEEN 0 AND 8)`,
    );
  }
}

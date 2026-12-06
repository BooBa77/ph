import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Фото дневника — часть текста записи (07.12.2026).
 *
 * Заказчик после выкатки уточнил модель: «фото — часть текста записи,
 * а не отдельная сетка». Значит, фото вставляется в текст кнопкой
 * «Изображение» **до того, как запись сохранена**, и в этот момент записи
 * на сервере ещё нет. Привязывать фото к записи в момент загрузки больше
 * нельзя: `trip_diary_photos.entry_id` был `NOT NULL`.
 *
 * Отсюда ровно две правки схемы и ни одной лишней:
 *
 * - **`entry_id` становится nullable.** `NULL` — фото загружено, но ещё
 *   не привязано к записи (лежит в тексте черновика). Привязка происходит
 *   при сохранении записи: сервер разбирает текст и выставляет `entry_id`
 *   тем фото, которые в тексте остались. Файл при этом уже лежит по
 *   адресу `/photos/diary/<tripId>/<entryId>/<photoId>.webp`: id записи
 *   устройство выдаёт заранее, поэтому URL не меняется.
 * - **`user_id` — автор фото.** Лимит заказчика считается «10 фото
 *   на участника похода по всем его записям», а не на запись, поэтому
 *   автор должен быть виден у строки сразу, ещё до привязки: иначе
 *   одиннадцатое фото можно было бы загрузить как непривязанное.
 *   Уже существующие строки заполняются из записи, к которой привязаны.
 *
 * `position` не трогаем: слоты остаются служебными (0…9, CHECK из
 * миграции 124), порядок в тексте задаёт сам текст. Для непривязанного
 * фото слот 0 — временный; при сохранении записи слоты выдаются заново
 * по порядку блоков в тексте.
 *
 * Индексов не добавляем: строк фото у человека не больше десяти, а
 * таблица целиком — это дневники одного похода. Миграции 123 и 124
 * не правятся: они уже применены.
 */
export class TripDiaryPhotosInline1792419000000 implements MigrationInterface {
  name = 'TripDiaryPhotosInline1792419000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "trip_diary_photos" ALTER COLUMN "entry_id" DROP NOT NULL`,
    );

    await queryRunner.query(
      `ALTER TABLE "trip_diary_photos" ADD COLUMN "user_id" uuid`,
    );

    // Автор фото — автор записи: загружать фото мог только он.
    await queryRunner.query(`
      UPDATE "trip_diary_photos" AS photo
         SET "user_id" = entry."user_id"
        FROM "trip_diary_entries" AS entry
       WHERE photo."entry_id" = entry."id"
    `);

    // Строка без записи и без автора — мусор от прежних экспериментов:
    // у неё нет ни владельца, ни текста, в котором она могла бы жить.
    await queryRunner.query(
      `DELETE FROM "trip_diary_photos" WHERE "user_id" IS NULL`,
    );

    await queryRunner.query(
      `ALTER TABLE "trip_diary_photos" ALTER COLUMN "user_id" SET NOT NULL`,
    );

    await queryRunner.query(`
      ALTER TABLE "trip_diary_photos"
        ADD CONSTRAINT "FK_trip_diary_photos_user" FOREIGN KEY ("user_id")
        REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // Непривязанные фото в старую схему не влезают: `entry_id` там NOT NULL.
    // Удаляем их до возврата ограничения — иначе откат упадёт на данных.
    // Файлы останутся в томе: это откат схемы, а не операция пользователя.
    await queryRunner.query(
      `DELETE FROM "trip_diary_photos" WHERE "entry_id" IS NULL`,
    );

    await queryRunner.query(
      `ALTER TABLE "trip_diary_photos" DROP CONSTRAINT "FK_trip_diary_photos_user"`,
    );

    await queryRunner.query(
      `ALTER TABLE "trip_diary_photos" DROP COLUMN "user_id"`,
    );

    await queryRunner.query(
      `ALTER TABLE "trip_diary_photos" ALTER COLUMN "entry_id" SET NOT NULL`,
    );
  }
}

import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Текущий фильтр «Анонсов» в БД (30.11.2026).
 *
 * Заказчик с живой проверки: «Система должна работать именно с этим
 * текущим шаблоном и, учитывая, что пользователь может работать с разных
 * устройств, проще хранить текущий фильтр в БД со ссылкой на исходный
 * шаблон. При переключении на другой шаблон нужно спрашивать, сохранить
 * ли изменения или сбросить».
 *
 * До этой миграции применённый фильтр жил в памяти устройства
 * (`localStorage ph.trips.filter.last`), поэтому правка, не сохранённая
 * в шаблон, на другом устройстве не появлялась, а «Сбросить значения»
 * не знало, к какому шаблону возвращать.
 *
 * **Одна строка на человека.** `base_filter_id` — шаблон-исходник,
 * `ON DELETE SET NULL`: удалили шаблон — значения остаются. `values`
 * и `notify` — сам текущий фильтр.
 *
 * Бэкфилл: каждому существующему человеку в текущий фильтр кладётся его
 * самый ранний шаблон (у всех это «Следующие выходные»), чтобы после
 * выкатки «Анонсы» выглядели как до неё. Виртуальным людям и удалённым
 * строка не нужна: своей ленты у них нет.
 *
 * Вниз — таблица целиком: текущий фильтр восстанавливается из шаблона,
 * исторических данных в нём нет.
 */
export class TripFilterStates1792402000000 implements MigrationInterface {
  name = 'TripFilterStates1792402000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "trip_filter_states" (
        "user_id" uuid PRIMARY KEY,
        "base_filter_id" uuid,
        "values" jsonb NOT NULL,
        "notify" boolean NOT NULL DEFAULT false,
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "FK_trip_filter_states_user"
          FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_trip_filter_states_base"
          FOREIGN KEY ("base_filter_id") REFERENCES "trip_filters"("id")
          ON DELETE SET NULL
      )
    `);

    /**
     * Первым шаблоном человека считаем самый ранний: у нового человека
     * он один — «Следующие выходные», у остальных порядок тот же, что
     * показывает список фильтров.
     */
    await queryRunner.query(`
      INSERT INTO "trip_filter_states" ("user_id", "base_filter_id", "values", "notify")
      SELECT u."id", f."id", COALESCE(f."values", '{}'::jsonb), COALESCE(f."notify", false)
        FROM "users" u
        LEFT JOIN LATERAL (
          SELECT tf."id", tf."values", tf."notify"
            FROM "trip_filters" tf
           WHERE tf."user_id" = u."id"
           ORDER BY tf."created_at" ASC, tf."id" ASC
           LIMIT 1
        ) f ON true
       WHERE u."is_virtual" = false AND u."deleted_at" IS NULL
    `);

    await queryRunner.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ph_app') THEN
          GRANT SELECT, INSERT, UPDATE, DELETE ON "trip_filter_states" TO ph_app;
        END IF;
      END $$;
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "trip_filter_states"`);
  }
}

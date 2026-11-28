import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Шаблоны фильтра ленты походов (28.11.2026).
 *
 * Заказчик: «Всё уже есть, наша цель — Фильтр. Нам нужны шаблоны. Зададим
 * пару встроенных и возможность создавать/редактировать». Разделения
 * «встроенный / свой» в итоге нет: шаблон — обычная строка человека, его
 * можно править и удалять. Поэтому таблица одна, без флага `builtin`.
 *
 * **Значения — `jsonb`, а не колонка на свойство.** Набор свойств будет
 * расти («другие пресеты добавим позже»), а искать по значениям в SQL
 * не нужно: шаблон читается целиком и превращается в параметры запроса
 * ленты. Колонка на свойство означала бы миграцию на каждое новое
 * значение фильтра.
 *
 * **Шаблон по умолчанию — каждому.** Миграция заводит «Следующие
 * выходные» всем существующим невиртуальным людям; новым его создаёт
 * регистрация. Люди без аккаунта пропущены: у них нет своей ленты
 * и своего входа, а строка `users` у них та же, что у обычных.
 *
 * `name` уникально в пределах человека, но без учёта регистра это
 * контролирует сервис (внятная 400), а индекс — точное совпадение:
 * выражение `lower(name)` в индексе разошлось бы со схемой entity.
 *
 * Вниз — таблица целиком; шаблоны не исторические данные, терять нечего.
 */
export class UserTripFilters1792401000000 implements MigrationInterface {
  name = 'UserTripFilters1792401000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "trip_filters" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "user_id" uuid NOT NULL,
        "name" character varying(60) NOT NULL,
        "values" jsonb NOT NULL,
        "notify" boolean NOT NULL DEFAULT false,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "FK_trip_filters_user"
          FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE,
        CONSTRAINT "chk_trip_filters_name"
          CHECK (char_length(btrim("name")) BETWEEN 1 AND 60)
      )
    `);

    await queryRunner.query(`
      CREATE UNIQUE INDEX "UQ_trip_filters_user_name"
          ON "trip_filters" ("user_id", "name")
    `);

    /**
     * Шаблон по умолчанию. Дата — единственное значение: «Следующие
     * выходные» отвечает на вопрос «куда пойти в ближайшие выходные»,
     * а остальные свойства оставлены «любыми» намеренно — человек
     * сузит их сам.
     */
    await queryRunner.query(`
      INSERT INTO "trip_filters" ("user_id", "name", "values")
      SELECT "id", 'Следующие выходные', '{"dates":[{"kind":"weekend"}]}'::jsonb
        FROM "users"
       WHERE "is_virtual" = false AND "deleted_at" IS NULL
    `);

    await queryRunner.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ph_app') THEN
          GRANT SELECT, INSERT, UPDATE, DELETE ON "trip_filters" TO ph_app;
        END IF;
      END $$;
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "trip_filters"`);
  }
}

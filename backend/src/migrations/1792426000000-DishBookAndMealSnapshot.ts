import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Кулинарная книга (группы, публикация, рейтинг) и полный снимок рецепта
 * в раскладке похода (14.12.2026, миграция 132).
 *
 * Решения заказчика 14.12.2026:
 *
 * 1. **Группы — один уровень.** У каждого человека пять системных разделов
 *    (`porridge`, `soup`, `salad`, `drink`, `other`) с фиксированными
 *    названиями и порядком; личные группы стоят между «Напитки» и
 *    «Прочее», «Прочее» всегда последнее. Поэтому `sort_order` системных
 *    групп — 0..3, у «Прочего» — 1000000, личные получают значения между
 *    (сервис выдаёт `max(личных)+1`, начиная с 4).
 *
 * 2. **Публикация — только в четырёх системных группах.** Флаг живёт
 *    у блюда (`is_published` + `published_at`), а ограничение проверяет
 *    сервис: CHECK на группу потребовал бы соединения с `dish_groups`,
 *    которого в PostgreSQL в CHECK нет.
 *
 * 3. **Рейтинг — кортежи id на блюде, а не таблица событий.**
 *    `downloaded_by` — кто взял копию (один id на человека, сколько бы
 *    копий он ни сделал), `disliked_by` — кому не понравилось. Рейтинг
 *    считается на чтении: `cardinality(a) - cardinality(b)`. Числом не
 *    хранится, чтобы не расходиться с массивами.
 *
 * 4. **Снимок рецепта в раскладке.** `trip_meal_dishes` больше не ссылается
 *    на блюдо: в приёме живут `title`, `note` и состав
 *    (`trip_meal_dish_ingredients`) — копия на момент добавления. Правка
 *    или удаление рецепта в книге не меняет ни план, ни прошедший поход.
 *    `source_dish_id` остаётся только происхождением: по нему личная еда
 *    узнаёт, что рецепт стоит в общей раскладке, и он же обнуляется
 *    (`SET NULL`) при удалении блюда из книги.
 *
 * 5. **Старым книгам стартовые не выдаются.** `dish_book_state` — отметка
 *    «книга инициализирована»; миграция заполняет её всем существующим
 *    пользователям, поэтому стартовые рецепты приедут только новым.
 *    Системные группы при этом получают все, а старые блюда ложатся
 *    в «Прочее».
 *
 * Продукты для стартовых рецептов вставляются здесь идемпотентно
 * (`ON CONFLICT (name) DO NOTHING`) и дублируются в `seed-products`.
 */
export class DishBookAndMealSnapshot1792426000000
  implements MigrationInterface
{
  name = 'DishBookAndMealSnapshot1792426000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // ─────────────────────────── группы книги ───────────────────────────

    await queryRunner.query(`
      CREATE TABLE "dish_groups" (
        "id" serial NOT NULL,
        "owner_user_id" uuid NOT NULL,
        "template_code" text,
        "name" text NOT NULL,
        "sort_order" int NOT NULL,
        CONSTRAINT "PK_dish_groups" PRIMARY KEY ("id"),
        CONSTRAINT "chk_dish_groups_name" CHECK (
          char_length(btrim("name")) BETWEEN 1 AND 100
        ),
        CONSTRAINT "chk_dish_groups_sort" CHECK ("sort_order" >= 0),
        CONSTRAINT "chk_dish_groups_template" CHECK (
          "template_code" IS NULL OR "template_code" IN
            ('porridge', 'soup', 'salad', 'drink', 'other')
        ),
        CONSTRAINT "FK_dish_groups_owner" FOREIGN KEY ("owner_user_id")
          REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION
      )
    `);

    await queryRunner.query(`
      CREATE UNIQUE INDEX "UQ_dish_groups_template"
        ON "dish_groups" ("owner_user_id", "template_code")
        WHERE "template_code" IS NOT NULL
    `);

    await queryRunner.query(`
      CREATE INDEX "IDX_dish_groups_owner_sort"
        ON "dish_groups" ("owner_user_id", "sort_order", "id")
    `);

    await queryRunner.query(`
      INSERT INTO "dish_groups" ("owner_user_id", "template_code", "name", "sort_order")
      SELECT u.id, v.code, v.name, v.sort_order
        FROM "users" u
        CROSS JOIN (VALUES
          ('porridge', 'Каши', 0),
          ('soup', 'Супы', 1),
          ('salad', 'Салаты', 2),
          ('drink', 'Напитки', 3),
          ('other', 'Прочее', 1000000)
        ) AS v(code, name, sort_order)
    `);

    // ─────────────────────── отметка инициализации книги ───────────────────────

    await queryRunner.query(`
      CREATE TABLE "dish_book_state" (
        "user_id" uuid NOT NULL,
        "starters_granted_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PK_dish_book_state" PRIMARY KEY ("user_id"),
        CONSTRAINT "FK_dish_book_state_user" FOREIGN KEY ("user_id")
          REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION
      )
    `);

    // Существующие книги стартовых рецептов не получают: отметка есть
    // у всех, кто был в базе до миграции.
    await queryRunner.query(
      `INSERT INTO "dish_book_state" ("user_id") SELECT "id" FROM "users"`,
    );

    // ───────────────────────────── блюда ─────────────────────────────

    await queryRunner.query(`ALTER TABLE "dishes" ADD "group_id" int`);
    await queryRunner.query(`
      UPDATE "dishes" d
         SET "group_id" = g.id
        FROM "dish_groups" g
       WHERE g.owner_user_id = d.owner_user_id AND g.template_code = 'other'
    `);
    await queryRunner.query(
      `ALTER TABLE "dishes" ALTER COLUMN "group_id" SET NOT NULL`,
    );
    await queryRunner.query(`
      ALTER TABLE "dishes"
        ADD CONSTRAINT "FK_dishes_group" FOREIGN KEY ("group_id")
          REFERENCES "dish_groups"("id") ON DELETE RESTRICT ON UPDATE NO ACTION
    `);

    await queryRunner.query(
      `ALTER TABLE "dishes" ADD "is_published" boolean NOT NULL DEFAULT false`,
    );
    await queryRunner.query(
      `ALTER TABLE "dishes" ADD "published_at" timestamptz`,
    );
    await queryRunner.query(
      `ALTER TABLE "dishes" ADD "downloaded_by" uuid[] NOT NULL DEFAULT '{}'`,
    );
    await queryRunner.query(
      `ALTER TABLE "dishes" ADD "disliked_by" uuid[] NOT NULL DEFAULT '{}'`,
    );

    await queryRunner.query(
      `CREATE INDEX "IDX_dishes_owner_group" ON "dishes" ("owner_user_id", "group_id")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_dishes_published" ON "dishes" ("is_published", "published_at")`,
    );

    // ───────────────────────────── продукты ─────────────────────────────

    await queryRunner.query(
      `ALTER TABLE "products" ADD "is_active" boolean NOT NULL DEFAULT true`,
    );

    // Продукты стартовых рецептов. В проде справочник заливается сидом,
    // но стартовые рецепты не должны зависеть от того, запускали ли его.
    await queryRunner.query(`
      INSERT INTO "products" ("name", "unit", "weight_per_unit_grams")
      VALUES
        ('Сушёный лук', 'g', 1),
        ('Кириешки', 'pack', 40),
        ('Фасоль консервированная', 'can', 400),
        ('Майонез', 'g', 1)
      ON CONFLICT ("name") DO NOTHING
    `);

    // ─────────────────────── снимок рецепта в раскладке ───────────────────────

    await queryRunner.query(
      `ALTER TABLE "trip_meal_dishes" ADD "source_dish_id" bigint`,
    );
    await queryRunner.query(`ALTER TABLE "trip_meal_dishes" ADD "title" text`);
    await queryRunner.query(`ALTER TABLE "trip_meal_dishes" ADD "note" text`);

    await queryRunner.query(`
      UPDATE "trip_meal_dishes" tmd
         SET "source_dish_id" = d.id,
             "title" = d.title,
             "note" = d.note
        FROM "dishes" d
       WHERE d.id = tmd.dish_id
    `);

    await queryRunner.query(`
      CREATE TABLE "trip_meal_dish_ingredients" (
        "id" bigserial NOT NULL,
        "meal_dish_id" bigint NOT NULL,
        "trip_product_id" int NOT NULL,
        "amount" numeric(10,3) NOT NULL,
        "is_meat" boolean NOT NULL DEFAULT false,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PK_trip_meal_dish_ingredients" PRIMARY KEY ("id"),
        CONSTRAINT "UQ_trip_meal_dish_ingredients"
          UNIQUE ("meal_dish_id", "trip_product_id"),
        CONSTRAINT "chk_trip_meal_dish_ingredients_amount" CHECK ("amount" > 0),
        CONSTRAINT "FK_trip_meal_dish_ingredients_dish" FOREIGN KEY ("meal_dish_id")
          REFERENCES "trip_meal_dishes"("id") ON DELETE CASCADE ON UPDATE NO ACTION,
        CONSTRAINT "FK_trip_meal_dish_ingredients_product" FOREIGN KEY ("trip_product_id")
          REFERENCES "trip_products"("id") ON DELETE RESTRICT ON UPDATE NO ACTION
      )
    `);

    // Недостающие копии продуктов создаются в слое приёма: `owner_user_id`
    // NULL — общие, uuid — личные (`trip_meals.eater_user_id`).
    await queryRunner.query(`
      INSERT INTO "trip_products"
        ("trip_id", "owner_user_id", "name", "unit", "weight_per_unit_grams")
      SELECT DISTINCT
             tm.trip_id,
             tm.eater_user_id,
             p.name,
             p.unit,
             p.weight_per_unit_grams
        FROM "trip_meal_dishes" tmd
        JOIN "trip_meals" tm ON tm.id = tmd.meal_id
        JOIN "dish_ingredients" di ON di.dish_id = tmd.dish_id
        JOIN "products" p ON p.id = di.product_id
       WHERE NOT EXISTS (
         SELECT 1
           FROM "trip_products" tp
          WHERE tp.trip_id = tm.trip_id
            AND tp.owner_user_id IS NOT DISTINCT FROM tm.eater_user_id
            AND tp.name = p.name
       )
    `);

    await queryRunner.query(`
      INSERT INTO "trip_meal_dish_ingredients"
        ("meal_dish_id", "trip_product_id", "amount", "is_meat", "created_at")
      SELECT tmd.id, tp.id, di.amount, di.is_meat, tmd.created_at
        FROM "trip_meal_dishes" tmd
        JOIN "trip_meals" tm ON tm.id = tmd.meal_id
        JOIN "dish_ingredients" di ON di.dish_id = tmd.dish_id
        JOIN "products" p ON p.id = di.product_id
        JOIN "trip_products" tp
          ON tp.trip_id = tm.trip_id
         AND tp.owner_user_id IS NOT DISTINCT FROM tm.eater_user_id
         AND tp.name = p.name
    `);

    await queryRunner.query(
      `ALTER TABLE "trip_meal_dishes" ALTER COLUMN "title" SET NOT NULL`,
    );

    await queryRunner.query(
      `ALTER TABLE "trip_meal_dishes" DROP CONSTRAINT IF EXISTS "FK_trip_meal_dishes_dish"`,
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS "UQ_trip_meal_dishes"`,
    );
    await queryRunner.query(
      `ALTER TABLE "trip_meal_dishes" DROP COLUMN "dish_id"`,
    );

    await queryRunner.query(`
      ALTER TABLE "trip_meal_dishes"
        ADD CONSTRAINT "FK_trip_meal_dishes_source_dish" FOREIGN KEY ("source_dish_id")
          REFERENCES "dishes"("id") ON DELETE SET NULL ON UPDATE NO ACTION
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX "UQ_trip_meal_dishes_source"
        ON "trip_meal_dishes" ("meal_id", "source_dish_id")
        WHERE "source_dish_id" IS NOT NULL
    `);

    // ───────────────────────────── гранты ─────────────────────────────

    await queryRunner.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ph_app') THEN
          GRANT SELECT, INSERT, UPDATE, DELETE ON "dish_groups" TO ph_app;
          GRANT USAGE, SELECT ON SEQUENCE "dish_groups_id_seq" TO ph_app;

          GRANT SELECT, INSERT, UPDATE, DELETE ON "dish_book_state" TO ph_app;

          GRANT SELECT, INSERT, UPDATE, DELETE ON "trip_meal_dish_ingredients" TO ph_app;
          GRANT USAGE, SELECT ON SEQUENCE "trip_meal_dish_ingredients_id_seq" TO ph_app;

          -- Админка продуктов: создание и правка. DELETE не выдаём —
          -- физического удаления нет, архив это is_active = false.
          GRANT INSERT, UPDATE ON "products" TO ph_app;
        END IF;
      END $$;
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "trip_meal_dishes" DROP CONSTRAINT IF EXISTS "FK_trip_meal_dishes_source_dish"`,
    );
    await queryRunner.query(`DROP INDEX IF EXISTS "UQ_trip_meal_dishes_source"`);

    await queryRunner.query(`ALTER TABLE "trip_meal_dishes" ADD "dish_id" bigint`);
    await queryRunner.query(`
      UPDATE "trip_meal_dishes"
         SET "dish_id" = "source_dish_id"
    `);
    await queryRunner.query(`
      ALTER TABLE "trip_meal_dishes"
        ADD CONSTRAINT "FK_trip_meal_dishes_dish" FOREIGN KEY ("dish_id")
          REFERENCES "dishes"("id") ON DELETE RESTRICT ON UPDATE NO ACTION
    `);
    // `dish_id` остаётся NULL там, где рецепт уже удалён из книги:
    // исходное значение потеряно вместе с блюдом (снимок это пережил).
    await queryRunner.query(`
      CREATE UNIQUE INDEX "UQ_trip_meal_dishes"
        ON "trip_meal_dishes" ("meal_id", "dish_id")
    `);

    await queryRunner.query(`DROP TABLE IF EXISTS "trip_meal_dish_ingredients"`);

    await queryRunner.query(
      `ALTER TABLE "trip_meal_dishes" DROP COLUMN "note"`,
    );
    await queryRunner.query(
      `ALTER TABLE "trip_meal_dishes" DROP COLUMN "title"`,
    );
    await queryRunner.query(
      `ALTER TABLE "trip_meal_dishes" DROP COLUMN "source_dish_id"`,
    );

    await queryRunner.query(`ALTER TABLE "products" DROP COLUMN "is_active"`);

    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_dishes_published"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_dishes_owner_group"`);
    await queryRunner.query(`ALTER TABLE "dishes" DROP COLUMN "disliked_by"`);
    await queryRunner.query(`ALTER TABLE "dishes" DROP COLUMN "downloaded_by"`);
    await queryRunner.query(`ALTER TABLE "dishes" DROP COLUMN "published_at"`);
    await queryRunner.query(`ALTER TABLE "dishes" DROP COLUMN "is_published"`);
    await queryRunner.query(
      `ALTER TABLE "dishes" DROP CONSTRAINT IF EXISTS "FK_dishes_group"`,
    );
    await queryRunner.query(`ALTER TABLE "dishes" DROP COLUMN "group_id"`);

    await queryRunner.query(`DROP TABLE IF EXISTS "dish_book_state"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "dish_groups"`);
  }
}

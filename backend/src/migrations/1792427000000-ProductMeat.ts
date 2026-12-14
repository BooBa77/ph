import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Мясность продукта: `products.is_meat` (14.12.2026, миграция 133).
 *
 * Заказчик 14.12.2026: мясной чекбокс у каждого ингредиента рецепта не нужен,
 * мясность определяется на уровне продукта в админке. До этого флаг жил
 * в `dish_ingredients.is_meat`, то есть у строки состава, и один и тот же
 * продукт мог быть мясным в одном рецепте и немясным в другом.
 *
 * **Бэкфилл из старых данных.** Продукт считается мясным, если хотя бы одна
 * строка состава с ним была мясной. Это осознанный выбор: спорный продукт
 * («тушёнка в немясном салате») становится мясным везде, зато мясное нигде
 * не теряется — потерять мясо в походе дороже, чем перестраховаться.
 *
 * **Затем `dish_ingredients.is_meat` выравнивается по продукту.** Колонка
 * остаётся для совместимости и снимков, но источником истины больше не
 * является: книга и раскладка читают `products.is_meat`. Снимки в походах
 * (`trip_meal_dish_ingredients.is_meat`) миграция **не трогает** — прошлые
 * походы не должны меняться задним числом.
 *
 * Откат удаляет колонку. Значения `dish_ingredients.is_meat`, выровненные
 * по продукту, обратно не восстанавливаются: исходного «на строку» состояния
 * после бэкфилла уже нет, а выдумывать его откат не должен.
 */
export class ProductMeat1792427000000 implements MigrationInterface {
  name = 'ProductMeat1792427000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "products" ADD "is_meat" boolean NOT NULL DEFAULT false`,
    );

    // Продукт мясной, если мясной был хоть один его ингредиент.
    await queryRunner.query(`
      UPDATE "products" p
         SET "is_meat" = true
       WHERE EXISTS (
         SELECT 1
           FROM "dish_ingredients" di
          WHERE di."product_id" = p."id"
            AND di."is_meat" = true
       )
    `);

    // Строки состава выравниваются по продукту: колонка остаётся, но
    // единственным источником мясности становится справочник.
    await queryRunner.query(`
      UPDATE "dish_ingredients" di
         SET "is_meat" = p."is_meat"
        FROM "products" p
       WHERE p."id" = di."product_id"
         AND di."is_meat" IS DISTINCT FROM p."is_meat"
    `);

    // Базовый справочник знает, что мясное, а что нет. До этой миграции
    // продуктового флага не было, поэтому «переклассифицировать» здесь
    // нечего: это первый и единственный раз, когда сид задаёт флаг.
    // Дальше его правит только админка.
    await queryRunner.query(`
      UPDATE "products"
         SET "is_meat" = true
       WHERE "name" IN (
         'Тушёнка',
         'Рыба консервированная',
         'Колбаса сырокопчёная'
       )
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "products" DROP COLUMN "is_meat"`);
  }
}

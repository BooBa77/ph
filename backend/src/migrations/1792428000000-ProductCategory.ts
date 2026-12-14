import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Категория продукта для сворачиваемых секций админки (14.12.2026,
 * миграция 134).
 *
 * Заказчик: «сгруппируй в сворачиваемые секции продукты в админке —
 * крупы, мясное, сыр, рыбное, овощи и т.д.». Категория хранится у продукта,
 * а не угадывается по названию: новый продукт «Киноа» должен попасть
 * в «Крупы», а переименование — не ломать админку.
 *
 * **Бэкфилл по именам базового справочника.** Это не бизнес-логика, а
 * разового разнесения 32 стартовых продуктов по полкам; дальше категорию
 * задаёт только админка. Новые продукты без категории попадают в «Прочее».
 *
 * CHECK на список категорий — как у единицы продукта: список закрытый,
 * новая категория приходит миграцией, а не опечаткой в DTO.
 */
export class ProductCategory1792428000000 implements MigrationInterface {
  name = 'ProductCategory1792428000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "products"
        ADD "category" varchar(20) NOT NULL DEFAULT 'other',
        ADD CONSTRAINT "chk_products_category" CHECK ("category" IN (
          'grain', 'meat', 'fish', 'dairy', 'bakery',
          'vegetable', 'sweet', 'drink', 'spice', 'other'
        ))
    `);

    await queryRunner.query(`
      UPDATE "products"
         SET "category" = CASE
           WHEN "name" IN ('Гречка', 'Рис', 'Макароны', 'Овсянка', 'Пшено', 'Кускус')
             THEN 'grain'
           WHEN "name" IN ('Тушёнка', 'Колбаса сырокопчёная')
             THEN 'meat'
           WHEN "name" = 'Рыба консервированная'
             THEN 'fish'
           WHEN "name" IN ('Сгущёнка', 'Сыр', 'Сухое молоко')
             THEN 'dairy'
           WHEN "name" = 'Хлеб'
             THEN 'bakery'
           WHEN "name" IN ('Картофель', 'Лук', 'Морковь', 'Сушёный лук', 'Фасоль консервированная')
             THEN 'vegetable'
           WHEN "name" IN ('Сахар', 'Сухофрукты', 'Орехи', 'Шоколад', 'Печенье', 'Халва')
             THEN 'sweet'
           WHEN "name" IN ('Чай', 'Кофе', 'Кисель')
             THEN 'drink'
           WHEN "name" IN ('Соль', 'Специи', 'Масло растительное')
             THEN 'spice'
           ELSE 'other'
         END
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "products" DROP CONSTRAINT "chk_products_category"`,
    );
    await queryRunner.query(`ALTER TABLE "products" DROP COLUMN "category"`);
  }
}

import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Особые достижения в спортивном опыте (02.12.2026).
 *
 * Заказчик: в обеих секциях вкладки «Достижения» — «Альпинизм и скайраннинг»
 * и «Спортивный туризм» — можно добавить произвольное число текстовых полей
 * («Чемпион мира», «Участник забега на Эверест», «Золотой ледоруб»). Значения
 * не из словаря, поэтому CHECK-ом по списку их не проверить; ограничение —
 * количество строк и длина каждой (длину держит DTO: `@MaxLength` на элемент
 * массива, в базе CHECK на длину каждого элемента потребовал бы подзапроса,
 * а подзапросы в CHECK PostgreSQL не разрешает).
 *
 * **Почему `text[]`, а не таблица.** Строк в списке единицы, порядок задаёт
 * человек, и читаются они всегда вместе со всей строкой опыта. Отдельная
 * таблица добавила бы join на каждый профиль и порядок через `position`.
 *
 * **NOT NULL DEFAULT '{}'.** Строка опыта уже может существовать, и у неё
 * должен быть пустой список, а не NULL: «достижений нет» — это пустой массив,
 * ровно как «список не выбран» — NULL. Пустой массив при этом считается
 * пустым значением: строка с одними только пустыми достижениями удаляется
 * (см. `isSportExperienceEmpty`).
 *
 * Число 20 записано здесь литералом намеренно: миграция — исторический факт,
 * и её не должно менять изменение константы в коде (там же лежит предел
 * длины строки, который держит DTO).
 */
export class SportAchievements1792407000000 implements MigrationInterface {
  name = 'SportAchievements1792407000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "user_sport_experience"
        ADD COLUMN "alpinism_achievements" text[] NOT NULL DEFAULT '{}',
        ADD COLUMN "tourism_achievements" text[] NOT NULL DEFAULT '{}'
    `);

    await queryRunner.query(`
      ALTER TABLE "user_sport_experience"
        ADD CONSTRAINT "chk_sport_experience_alpinism_achievements_count"
        CHECK (cardinality("alpinism_achievements") <= 20)
    `);

    await queryRunner.query(`
      ALTER TABLE "user_sport_experience"
        ADD CONSTRAINT "chk_sport_experience_tourism_achievements_count"
        CHECK (cardinality("tourism_achievements") <= 20)
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "user_sport_experience"
        DROP CONSTRAINT "chk_sport_experience_alpinism_achievements_count",
        DROP CONSTRAINT "chk_sport_experience_tourism_achievements_count"
    `);

    await queryRunner.query(`
      ALTER TABLE "user_sport_experience"
        DROP COLUMN "alpinism_achievements",
        DROP COLUMN "tourism_achievements"
    `);
  }
}

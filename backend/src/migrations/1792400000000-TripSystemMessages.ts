import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Системные сообщения чатов похода стали структурными (28.11.2026).
 *
 * Заказчик с живой проверки похода 1674: имена в системных строках должны
 * быть кликабельными с аватаркой при наведении, а приглашения — одной
 * записью на приглашающего («Сергей пригласил Владимир, Юлия, Степан»).
 * Из плоского `body` этого не сделать: в походе бывают две Анны, а список
 * приглашённых приходится дополнять и сокращать.
 *
 * Поэтому у сообщения появляются `system_kind` (вид события) и `system_data`
 * (снимок людей, actor и готовые куски текста). `body` остаётся читаемым:
 * его показывают лента уведомлений и старые сообщения без структуры.
 *
 * Миграция ничего не переписывает: старые системные строки читаются как
 * раньше — плоским текстом. На проде походов нет, а на dev историю трогать
 * незачем: новые события пишутся уже структурно.
 *
 * Вниз — обе колонки.
 */
export class TripSystemMessages1792400000000 implements MigrationInterface {
  name = 'TripSystemMessages1792400000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "messages" ADD COLUMN "system_kind" text`,
    );
    await queryRunner.query(
      `ALTER TABLE "messages" ADD COLUMN "system_data" jsonb`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "messages" DROP COLUMN "system_data"`);
    await queryRunner.query(`ALTER TABLE "messages" DROP COLUMN "system_kind"`);
  }
}

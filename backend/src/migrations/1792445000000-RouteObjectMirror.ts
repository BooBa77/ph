import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * «Маршруты» как цель похода: объект-зеркало и мягкое удаление
 * (22.12.2026, миграция 151).
 *
 * Цель похода — всегда объект справочника (`trips.goal_object_id NOT NULL`).
 * Чтобы поход по маршруту мог называться маршрутом, у каждого маршрута
 * появляется своя строка в `objects` с типом «маршрут»; поход ссылается на
 * неё как на обычную цель. Зеркало создаётся, переименовывается и
 * удаляется вместе с маршрутом (`routes.object_id`).
 *
 * `objects.deleted_at` и `routes.deleted_at` — мягкое удаление: объект или
 * маршрут, на который ссылаются походы, нельзя убирать физически, иначе у
 * похода пропало бы имя цели. Записи без ссылок сервисы удаляют по-прежнему
 * физически. `deleted_at` не `DeleteDateColumn`: исторические чтения должны
 * видеть удалённые строки, а витрины сами добавляют `IS NULL`.
 */
export class RouteObjectMirror1792445000000 implements MigrationInterface {
  name = 'RouteObjectMirror1792445000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "objects" ADD COLUMN "deleted_at" timestamptz`,
    );
    await queryRunner.query(
      `ALTER TABLE "routes" ADD COLUMN "deleted_at" timestamptz`,
    );
    await queryRunner.query(
      `ALTER TABLE "routes" ADD COLUMN "object_id" bigint`,
    );

    // Существующие маршруты получают зеркало до того, как колонка станет
    // обязательной. Маршрутов на проде ещё нет, на dev — единицы, но цикл
    // нужен, чтобы миграция не зависела от числа строк.
    const routes = (await queryRunner.query(
      `SELECT id, name, author_user_id, created_at
         FROM "routes"
        WHERE "object_id" IS NULL
        ORDER BY id`,
    )) as {
      id: string;
      name: string;
      author_user_id: string;
      created_at: Date | string;
    }[];

    for (const route of routes) {
      const inserted = (await queryRunner.query(
        `INSERT INTO "objects" ("name", "type", "author_user_id", "created_at")
         VALUES ($1, 'маршрут', $2, $3)
         RETURNING id`,
        [route.name, route.author_user_id, route.created_at],
      )) as { id: string }[];

      await queryRunner.query(
        `UPDATE "routes" SET "object_id" = $1 WHERE "id" = $2`,
        [inserted[0]!.id, route.id],
      );
    }

    await queryRunner.query(
      `ALTER TABLE "routes" ALTER COLUMN "object_id" SET NOT NULL`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_routes_object_id" ON "routes" ("object_id")`,
    );
    await queryRunner.query(
      `ALTER TABLE "routes"
         ADD CONSTRAINT "FK_routes_object" FOREIGN KEY ("object_id")
         REFERENCES "objects"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "routes" DROP CONSTRAINT "FK_routes_object"`,
    );
    await queryRunner.query(`DROP INDEX "UQ_routes_object_id"`);

    // Убираем хотя бы те зеркала, на которые не ссылаются походы: остальные
    // после отката остаются объектами с типом «маршрут» — их нельзя удалить,
    // не тронув цель похода. Откат миграции на рабочем стенде не штатный
    // путь, поэтому историю здесь не переписываем.
    await queryRunner.query(
      `DELETE FROM "objects" o
        USING "routes" r
        WHERE r."object_id" = o."id"
          AND NOT EXISTS (
            SELECT 1 FROM "trips" t WHERE t."goal_object_id" = o."id"
          )
          AND NOT EXISTS (
            SELECT 1 FROM "trip_route_elements" e WHERE e."object_id" = o."id"
          )
          AND NOT EXISTS (
            SELECT 1 FROM "objects" child WHERE child."parent_id" = o."id"
          )`,
    );

    await queryRunner.query(`ALTER TABLE "routes" DROP COLUMN "object_id"`);
    await queryRunner.query(`ALTER TABLE "routes" DROP COLUMN "deleted_at"`);
    await queryRunner.query(`ALTER TABLE "objects" DROP COLUMN "deleted_at"`);
  }
}

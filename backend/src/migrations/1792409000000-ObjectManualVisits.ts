import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Ручные отметки «я здесь был» под объектом (04.12.2026).
 *
 * Заказчик: для точечных объектов (вершина, перевал, водопад, скальник,
 * пещера) человек, который там ещё не был по походу, может поставить
 * отметку сам. Дата необязательна: можно помнить только год, год и месяц
 * или полную дату, а можно не помнить вовсе.
 *
 * **Почему отдельная таблица, а не отметка в `objects`.** Отметка
 * принадлежит паре «человек + объект», и у человека она одна на объект:
 * в списке бывалых он показывается одной строкой, последним посещением.
 * Поэтому `UNIQUE (object_id, user_id)` — это и есть правило «одно
 * последнее посещение», а не проверка в коде.
 *
 * **Дата — тремя колонками, а не `date`.** «Помню только год» и «помню
 * год и месяц» — законные ответы; `date` заставил бы выдумать число
 * и месяц, а выдуманная дата в горах хуже пустой. Поэтому `visit_year`,
 * `visit_month`, `visit_day`, и CHECK держит их согласованность:
 * месяц без года и день без месяца невозможны. Все три `NULL` — «дату
 * не помнит»; такие строки в списке идут в конце.
 *
 * **Связь с походом.** Если человек сходил на объект завершённым походом,
 * ручная отметка ему больше не нужна: поход — факт, отметка — воспоминание.
 * Удаляет её `TripsService.complete` и `ObjectsService.visit` (повторная
 * попытка отметиться при наличии похода), а список бывалых в любом случае
 * показывает поход, а не ручную строку — она отбрасывается в SQL.
 *
 * `ON DELETE CASCADE` с обеих сторон: удалили объект или аккаунт — отметки
 * уходят вместе с ними, это не данные заказчика, а личный след.
 */
export class ObjectManualVisits1792409000000 implements MigrationInterface {
  name = 'ObjectManualVisits1792409000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "object_visits" (
        "id" bigserial PRIMARY KEY,
        "object_id" bigint NOT NULL,
        "user_id" uuid NOT NULL,
        "visit_year" smallint,
        "visit_month" smallint,
        "visit_day" smallint,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "FK_object_visits_object"
          FOREIGN KEY ("object_id") REFERENCES "objects"("id")
          ON DELETE CASCADE,
        CONSTRAINT "FK_object_visits_user"
          FOREIGN KEY ("user_id") REFERENCES "users"("id")
          ON DELETE CASCADE,
        CONSTRAINT "UQ_object_visits_object_user"
          UNIQUE ("object_id", "user_id"),
        CONSTRAINT "chk_object_visits_year"
          CHECK ("visit_year" IS NULL OR ("visit_year" BETWEEN 1900 AND 2100)),
        CONSTRAINT "chk_object_visits_month"
          CHECK ("visit_month" IS NULL OR ("visit_month" BETWEEN 1 AND 12)),
        CONSTRAINT "chk_object_visits_day"
          CHECK ("visit_day" IS NULL OR ("visit_day" BETWEEN 1 AND 31)),
        CONSTRAINT "chk_object_visits_date_parts"
          CHECK (
            ("visit_month" IS NULL OR "visit_year" IS NOT NULL)
            AND ("visit_day" IS NULL OR "visit_month" IS NOT NULL)
          )
      )
    `);

    // FK не индексируется автоматически, а удаление пользователя должно
    // находить его отметки быстро.
    await queryRunner.query(`
      CREATE INDEX "IDX_object_visits_user_id" ON "object_visits" ("user_id")
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX "IDX_object_visits_user_id"`);
    await queryRunner.query(`DROP TABLE "object_visits"`);
  }
}

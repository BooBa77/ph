import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * «Последнее редактирование» похода для сортировки ленты (30.11.2026).
 *
 * Заказчик: «У походов нужно свойство — последнее редактирование, это про
 * изменения свойств, наблюдаемых в фильтрах шаблонов. По этому полю
 * и сортируем результаты и в Походы/Анонсы и в уведомлениях».
 *
 * Колонка `filter_updated_at` двигается **только** на наблюдаемое фильтрами:
 * цель, маршрут, даты, готовность, коммерцию, официальность, открытое
 * участие, типы активности, появление/исчезновение ночёвок, смену состава
 * и итоги `completed_at`/`cancelled_at`. Правка питания, снаряжения, денег
 * или чата её не трогает — иначе сообщение в чате поднимало бы поход
 * в анонсах, хотя в фильтрах этого свойства нет.
 *
 * **Почему триггеры, а не вызовы в сервисах.** Свойства меняют больше
 * десяти ручек в разных сервисах (шапка, типы, состав, ночёвки, завершение,
 * отмена), и пропущенная строчка `touch…` не видна ни тесту, ни глазу —
 * поход просто перестаёт подниматься. Правило в базе срабатывает на любую
 * запись, включая скрипт и миграцию, — тот же выбор, что у
 * `trg_gear_items_unlink_checklists` (31.10.2026).
 *
 * **`updated_at` и `content_updated_at` не годятся.** Первое двигает только
 * правка шапки через TypeORM, второе — любая правка похода, включая чаты
 * (чаты исключены из `touchTrip`, но питание и деньги — нет). Для сортировки
 * анонсов нужно ровно третье: «когда изменилось то, что видно в фильтре».
 *
 * Старые строки получают последнюю известную правку содержимого: у них
 * ещё нет истории «что именно менялось», и `content_updated_at` — ближайшее
 * честное приближение.
 */
export class TripFilterUpdatedAt1792403000000 implements MigrationInterface {
  name = 'TripFilterUpdatedAt1792403000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "trips"
        ADD COLUMN "filter_updated_at" timestamptz NOT NULL DEFAULT now()
    `);

    await queryRunner.query(`
      UPDATE "trips"
         SET "filter_updated_at" = COALESCE("content_updated_at", "updated_at", "created_at", now())
    `);

    await queryRunner.query(`
      CREATE INDEX "IDX_trips_filter_updated_at"
        ON "trips" ("filter_updated_at")
    `);

    /**
     * Отметка на правку самой строки похода.
     *
     * `BEFORE UPDATE OF <колонки>` — триггер не просыпается на запись
     * `content_revision`/`content_updated_at`, которую делает `touchTrip`
     * на каждую правку похода. `WHEN ... IS DISTINCT FROM` отсекает
     * пересохранение тех же значений: TypeORM при `save` пишет только
     * изменённые колонки, но `PATCH` с прежней целью не должен поднимать
     * поход в ленте.
     */
    await queryRunner.query(`
      CREATE FUNCTION "set_trip_filter_updated_at"() RETURNS trigger AS $$
      BEGIN
        NEW."filter_updated_at" = now();
        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql
    `);

    await queryRunner.query(`
      CREATE TRIGGER "trg_trips_filter_updated_at"
        BEFORE UPDATE OF
          "goal_object_id",
          "route_text",
          "status",
          "starts_at",
          "ends_at",
          "is_commercial",
          "is_official",
          "open_participation",
          "completed_at",
          "cancelled_at"
        ON "trips"
        FOR EACH ROW
        WHEN (
          OLD."goal_object_id" IS DISTINCT FROM NEW."goal_object_id"
          OR OLD."route_text" IS DISTINCT FROM NEW."route_text"
          OR OLD."status" IS DISTINCT FROM NEW."status"
          OR OLD."starts_at" IS DISTINCT FROM NEW."starts_at"
          OR OLD."ends_at" IS DISTINCT FROM NEW."ends_at"
          OR OLD."is_commercial" IS DISTINCT FROM NEW."is_commercial"
          OR OLD."is_official" IS DISTINCT FROM NEW."is_official"
          OR OLD."open_participation" IS DISTINCT FROM NEW."open_participation"
          OR OLD."completed_at" IS DISTINCT FROM NEW."completed_at"
          OR OLD."cancelled_at" IS DISTINCT FROM NEW."cancelled_at"
        )
        EXECUTE FUNCTION "set_trip_filter_updated_at"()
    `);

    /**
     * Отметка на правку связанных свойств.
     *
     * Типы активности (`trip_types`), ночёвки (`trip_route_nights`) и состав
     * (`trip_participants`) живут отдельными таблицами. Для фильтра важен
     * сам факт: есть ли тип, есть ли хоть одна ночёвка, кто идёт, — поэтому
     * ловятся вставка и удаление, а у состава ещё и смена статуса участия
     * (`going`/`maybe`/`helping`/`invited`/`declined`): роль завхоза или
     * время отметки «вернулся» порядок не меняют.
     *
     * `UPDATE "trips"` внутри триггера не зацикливается: у триггера самой
     * строки в списке `UPDATE OF` нет `filter_updated_at`.
     */
    await queryRunner.query(`
      CREATE FUNCTION "touch_trip_filter_updated_at"() RETURNS trigger AS $$
      DECLARE
        target_trip_id bigint;
      BEGIN
        IF TG_OP = 'DELETE' THEN
          target_trip_id := OLD."trip_id";
        ELSE
          target_trip_id := NEW."trip_id";
        END IF;

        UPDATE "trips"
           SET "filter_updated_at" = now()
         WHERE "id" = target_trip_id;

        RETURN NULL;
      END;
      $$ LANGUAGE plpgsql
    `);

    await queryRunner.query(`
      CREATE TRIGGER "trg_trip_participants_filter_updated_at"
        AFTER INSERT OR DELETE ON "trip_participants"
        FOR EACH ROW
        EXECUTE FUNCTION "touch_trip_filter_updated_at"()
    `);

    await queryRunner.query(`
      CREATE TRIGGER "trg_trip_participants_filter_updated_status"
        AFTER UPDATE OF "status" ON "trip_participants"
        FOR EACH ROW
        WHEN (OLD."status" IS DISTINCT FROM NEW."status")
        EXECUTE FUNCTION "touch_trip_filter_updated_at"()
    `);

    await queryRunner.query(`
      CREATE TRIGGER "trg_trip_types_filter_updated_at"
        AFTER INSERT OR DELETE ON "trip_types"
        FOR EACH ROW
        EXECUTE FUNCTION "touch_trip_filter_updated_at"()
    `);

    await queryRunner.query(`
      CREATE TRIGGER "trg_trip_route_nights_filter_updated_at"
        AFTER INSERT OR DELETE ON "trip_route_nights"
        FOR EACH ROW
        EXECUTE FUNCTION "touch_trip_filter_updated_at"()
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DROP TRIGGER IF EXISTS "trg_trip_route_nights_filter_updated_at" ON "trip_route_nights"
    `);
    await queryRunner.query(`
      DROP TRIGGER IF EXISTS "trg_trip_types_filter_updated_at" ON "trip_types"
    `);
    await queryRunner.query(`
      DROP TRIGGER IF EXISTS "trg_trip_participants_filter_updated_status" ON "trip_participants"
    `);
    await queryRunner.query(`
      DROP TRIGGER IF EXISTS "trg_trip_participants_filter_updated_at" ON "trip_participants"
    `);
    await queryRunner.query(`
      DROP TRIGGER IF EXISTS "trg_trips_filter_updated_at" ON "trips"
    `);
    await queryRunner.query(`DROP FUNCTION IF EXISTS "touch_trip_filter_updated_at"()`);
    await queryRunner.query(`DROP FUNCTION IF EXISTS "set_trip_filter_updated_at"()`);
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_trips_filter_updated_at"`);
    await queryRunner.query(`
      ALTER TABLE "trips" DROP COLUMN "filter_updated_at"
    `);
  }
}

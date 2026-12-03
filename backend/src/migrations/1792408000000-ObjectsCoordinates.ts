import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Координаты объектов справочника (03.12.2026).
 *
 * Заказчик: в разделе «Объекты» главное — GPS-координаты, насколько их
 * отдаёт «Природа Байкала». Источник данных — тот же сайт, что и у
 * остального справочника, поэтому схема растёт **только колонками
 * координат**, без новых таблиц: тип, имя, район и ссылка уже лежат
 * в `objects`.
 *
 * **`coord_source` — происхождение пары, а не украшение.** У сайта два
 * разных источника: точные GPS-точки со страницы объекта (`gpsfile.shtml`)
 * и пересчёт `x,y` схемы района через константы `mapg`. Второе — приближение
 * в сотни метров, и в интерфейсе оно обязано выглядеть иначе. Без отдельной
 * колонки отличить одно от другого было бы нельзя, а «примерно» и «точно»
 * в одном поле — это неправда, на которую человек положится в горах.
 *
 * **`numeric(9,6)`.** Шесть знаков после запятой — это ~0.1 м по широте,
 * с запасом покрывает и точные точки, и приближение; девять знаков до
 * запятой вмещают широту/долготу целиком. `double precision` дал бы
 * двоичный шум в последнем знаке и нечитаемый `schema:log`.
 *
 * **CHECK на диапазоны и на согласованность.** Координата без пары
 * бессмысленна (широта без долготы), а `coord_source` без координат —
 * это запись о происхождении того, чего нет. Проверки в базе, а не только
 * в импортёре: импортёр — один из способов записи, а не единственный.
 *
 * Значения источника: `exact` — GPS-точка со страницы объекта, `scheme` —
 * пересчёт со схемы района. Список закрытый: новый источник должен
 * приходить миграцией, иначе интерфейс снова начнёт угадывать точность.
 */
export class ObjectsCoordinates1792408000000 implements MigrationInterface {
  name = 'ObjectsCoordinates1792408000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "objects"
        ADD COLUMN "latitude" numeric(9,6),
        ADD COLUMN "longitude" numeric(9,6),
        ADD COLUMN "coord_source" varchar(10)
    `);

    await queryRunner.query(`
      ALTER TABLE "objects"
        ADD CONSTRAINT "chk_objects_latitude"
        CHECK ("latitude" IS NULL OR ("latitude" >= -90 AND "latitude" <= 90)),
        ADD CONSTRAINT "chk_objects_longitude"
        CHECK ("longitude" IS NULL OR ("longitude" >= -180 AND "longitude" <= 180)),
        ADD CONSTRAINT "chk_objects_coord_source"
        CHECK ("coord_source" IS NULL OR "coord_source" IN ('exact', 'scheme')),
        ADD CONSTRAINT "chk_objects_coords_pair"
        CHECK (
          ("latitude" IS NULL) = ("longitude" IS NULL)
          AND ("coord_source" IS NULL OR "latitude" IS NOT NULL)
        )
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "objects"
        DROP CONSTRAINT "chk_objects_coords_pair",
        DROP CONSTRAINT "chk_objects_coord_source",
        DROP CONSTRAINT "chk_objects_longitude",
        DROP CONSTRAINT "chk_objects_latitude"
    `);

    await queryRunner.query(`
      ALTER TABLE "objects"
        DROP COLUMN "coord_source",
        DROP COLUMN "longitude",
        DROP COLUMN "latitude"
    `);
  }
}

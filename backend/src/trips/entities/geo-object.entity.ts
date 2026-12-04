import {
  Check,
  Column,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';

/**
 * Географический объект — справочник целей и точек маршрута.
 *
 * Плоский список с иерархией через `parent_id`: «горная система → хребет →
 * вершина». Отдельной таблицы типов нет, `type` — свободный текст:
 * типы (вершина, перевал, озеро, скальник) растут быстрее, чем мы успевали
 * бы править справочник, а заполняет его админ.
 *
 * `name` **не уникально** намеренно: «семь рек Осиновка» — норма, и
 * различаются они родителем и уточнением в имени («Осиновка (левая)»).
 * Глобальный UNIQUE здесь только мешал бы.
 *
 * Удалить объект, у которого есть дети, не даст `ON DELETE RESTRICT`:
 * админ сначала разбирается с потомками. Прочие ссылки (цель похода,
 * упоминание в тексте маршрута) защищены отдельно — см. миграцию
 * `TripsDomain`: там триггер, который ловит ссылки `[[object:N]]`
 * в `trips.route_text`, недоступные для внешнего ключа.
 */
@Entity('objects')
@Check(
  'chk_objects_no_self_parent',
  `"parent_id" IS NULL OR "parent_id" <> "id"`,
)
// Проверки координат объявлены и здесь, и в миграции `ObjectsCoordinates`:
// TypeORM при `schema:log` считает constraint, которого нет в метаданных,
// лишним и предлагает его удалить. Текст обязан совпадать с миграцией —
// иначе `schema:log` начнёт предлагать пересоздание на каждом прогоне.
@Check(
  'chk_objects_latitude',
  `"latitude" IS NULL OR ("latitude" >= -90 AND "latitude" <= 90)`,
)
@Check(
  'chk_objects_longitude',
  `"longitude" IS NULL OR ("longitude" >= -180 AND "longitude" <= 180)`,
)
@Check(
  'chk_objects_coord_source',
  `"coord_source" IS NULL OR "coord_source" IN ('exact', 'scheme')`,
)
@Check(
  'chk_objects_coords_pair',
  `("latitude" IS NULL) = ("longitude" IS NULL) AND ("coord_source" IS NULL OR "latitude" IS NOT NULL)`,
)
// Ограничение объявлено и здесь, и в миграции `ObjectsMapScale` — по той же
// причине, что и проверки координат: иначе `schema:log` предложит его удалить.
@Check(
  'chk_objects_map_scale',
  `"map_scale" IS NULL OR ("map_scale" >= 1 AND "map_scale" <= 19)`,
)
export class GeoObject {
  @PrimaryGeneratedColumn({ type: 'bigint' })
  id: string;

  @Column({ type: 'varchar', length: 200 })
  name: string;

  /**
   * Имя с ударением для показа (04.12.2026).
   *
   * У бурятских названий ударение — часть произношения, и сайт передаёт его
   * комбинирующим знаком U+0301. В основном имени его держать нельзя: поиск
   * по «турка» перестал бы находить «турка́», а сверка с сайтом и Excel
   * ломалась бы на каждом имени. Поэтому рабочее имя чистое, а здесь —
   * вариант для карточки: «Хабарай (Хабара́й)». Почти всегда `NULL`.
   */
  @Column({ name: 'name_stressed', type: 'varchar', length: 200, nullable: true })
  nameStressed: string | null;

  /** Тип объекта: 'вершина', 'перевал', 'озеро', 'горная система'. */
  @Column({ type: 'varchar', length: 50 })
  type: string;

  /**
   * Ссылка на внешнюю страницу объекта — сейчас это «Природа Байкала»
   * (nature.baikal.ru), откуда справочник и наполняется.
   *
   * Необязательна: объект без описания — норма, а не недоделка. Ссылку
   * **не угадывают**: у сайта свои слаги (`?obj=skala&id=vityaz`),
   * и выдуманный адрес хуже пустого — по нему уйдёт человек и ничего
   * не найдёт. Пустое поле заполняет сид или админ.
   */
  @Column({ type: 'varchar', length: 500, nullable: true })
  url: string | null;

  /**
   * Координаты объекта (03.12.2026).
   *
   * Пара всегда заполняется целиком или не заполняется вовсе — это держит
   * CHECK `chk_objects_coords_pair` в миграции `ObjectsCoordinates`.
   * `numeric` в PostgreSQL приходит строкой, поэтому трансформер приводит
   * значение к числу: наружу и в JSON должна уходить координата, а не
   * «51.719281» в кавычках.
   */
  @Column({
    type: 'numeric',
    precision: 9,
    scale: 6,
    nullable: true,
    transformer: {
      to: (value: number | null) => value,
      from: (value: string | null) => (value === null ? null : Number(value)),
    },
  })
  latitude: number | null;

  @Column({
    type: 'numeric',
    precision: 9,
    scale: 6,
    nullable: true,
    transformer: {
      to: (value: number | null) => value,
      from: (value: string | null) => (value === null ? null : Number(value)),
    },
  })
  longitude: number | null;

  /**
   * Откуда взялась пара координат: `exact` — GPS-точка со страницы объекта,
   * `scheme` — пересчёт со схемы района (приближение в сотни метров).
   *
   * `null` — координат нет. Список закрыт CHECK-ом: интерфейс обязан
   * показывать точность честно, и «неизвестно откуда» он показывать не умеет.
   */
  @Column({ name: 'coord_source', type: 'varchar', length: 10, nullable: true })
  coordSource: 'exact' | 'scheme' | null;

  /**
   * Зум карты nakarte.me (04.12.2026). `NULL` — старое правило: 13 для
   * `exact`, 12 для `scheme`. У озёр — площадных объектов — по умолчанию 13,
   * чтобы в кадр попадало само озеро, а не точка на его берегу.
   */
  @Column({ name: 'map_scale', type: 'smallint', nullable: true })
  mapScale: number | null;

  /**
   * Родитель в иерархии. Индекс нужен не для красоты: без него проверка
   * `RESTRICT` при удалении родителя и выборка детей идут по всему
   * справочнику.
   */
  @Index('IDX_objects_parent_id')
  @Column({ name: 'parent_id', type: 'bigint', nullable: true })
  parentId: string | null;

  @ManyToOne(() => GeoObject, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'parent_id' })
  parent: GeoObject | null;
}

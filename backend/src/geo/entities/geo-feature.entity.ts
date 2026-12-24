import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

import { Photo } from '../../storage/entities/photo.entity';
import { User } from '../../users/entities/user.entity';
import { GeoType } from './geo-type.entity';

/**
 * Гео-объект «Тропов» (15.12.2026, миграция 136; одно фото — миграция 142).
 *
 * Отдельная таблица, а не `objects`: тот справочник пришёл с nature.baikal.ru
 * и живёт по своим правилам. Здесь — точка или линия в PostGIS (SRID 4326),
 * тип из `geo_types`, обязательные автор и дата создания. Описание у линии
 * может отсутствовать (`NULL`), у точки в демо-данных оно есть вместе с
 * фото.
 *
 * **Фото одно или ноль** (18.12.2026): ссылка `photo_id` ведёт в общий
 * фотосклад. Раньше была таблица `geo_object_photos` «одно-много», но
 * заказчик решил оставить у объекта ровно одно выбранное фото; связь
 * перенесена сюда миграцией 142. При удалении фотографии объект остаётся
 * без неё (`ON DELETE SET NULL`), при удалении объекта строка склада и
 * файл убираются сервисом.
 *
 * `geom` — `geometry(Geometry,4326)`, но CHECK допускает только `POINT` и
 * `LINESTRING`: остальные виды на карте и в GPX этого шага не рисуются.
 * GiST-индекс нужен для выборки по bbox (`ST_Intersects` с конвертом).
 *
 * `author_user_id` — `ON DELETE RESTRICT`: автор обязателен, а удаление
 * человека не должно молча обезличивать его объекты. В приложении люди
 * удаляются мягко (`users.deleted_at`), так что ограничение не мешает.
 */
@Entity('geo_objects')
@Index('IDX_geo_objects_geom', ['geom'], { spatial: true })
@Check(
  'chk_geo_objects_geom_type',
  `GeometryType("geom") IN ('POINT', 'LINESTRING', 'MULTILINESTRING')`,
)
export class GeoFeature {
  @PrimaryGeneratedColumn({ type: 'bigint' })
  id: string;

  @Column({ name: 'type_id', type: 'bigint' })
  typeId: string;

  @ManyToOne(() => GeoType, { onDelete: 'RESTRICT' })
  @JoinColumn({
    name: 'type_id',
    foreignKeyConstraintName: 'FK_geo_objects_type',
  })
  type: GeoType;

  @Column({ type: 'varchar', length: 200 })
  name: string;

  /** Имя собрано сервером (`<тип> YYYYMMDDHHmm`), а не введено человеком. */
  @Column({ name: 'name_is_auto', type: 'boolean', default: false })
  nameIsAuto: boolean;

  /**
   * Геометрия в WGS 84. TypeORM читает её как WKB-строку, но API берёт
   * готовый GeoJSON через `ST_AsGeoJSON`, поэтому наружу сырой WKB не уходит.
   */
  @Column({
    type: 'geometry',
    spatialFeatureType: 'Geometry',
    srid: 4326,
  })
  geom: string;

  /**
   * Высоты по вершинам геометрии (22.12.2026, миграция 152).
   *
   * Массив компонентов геометрии; каждый компонент — массив высот по
   * вершинам в том же порядке: Point — `[[z]]`, LineString — `[[z1,z2,…]]`,
   * MultiLineString — по массиву на линию. Пропущенная высота — `null`,
   * высот нет — SQL `NULL`. Заполнение из KML/GPX — следующей сессией;
   * топология при этом остаётся двумерной.
   */
  @Column({ name: 'elevation_profile', type: 'jsonb', nullable: true })
  elevationProfile: (number | null)[][] | null;

  @Column({ type: 'text', nullable: true })
  description: string | null;

  @Column({ name: 'author_user_id', type: 'uuid' })
  authorUserId: string;

  @ManyToOne(() => User, { onDelete: 'RESTRICT' })
  @JoinColumn({
    name: 'author_user_id',
    foreignKeyConstraintName: 'FK_geo_objects_author',
  })
  author: User;

  /** Когда трек утверждён топографом; `NULL` — ещё ждёт решения. */
  @Column({ name: 'approved_at', type: 'timestamptz', nullable: true })
  approvedAt: Date | null;

  /** Кто утвердил; `SET NULL` — человек удалён, факт утверждения остался. */
  @Column({ name: 'approved_by_user_id', type: 'uuid', nullable: true })
  approvedByUserId: string | null;

  @ManyToOne(() => User, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({
    name: 'approved_by_user_id',
    foreignKeyConstraintName: 'FK_geo_objects_approved_by',
  })
  approvedBy: User | null;

  /** Номер круга проверки; 0 — объект вне приёмки (демо и старые линии). */
  @Column({ name: 'review_round', type: 'integer', default: 0 })
  reviewRound: number;

  /** Когда истекает неделя текущего круга; `NULL` — приёмка не идёт. */
  @Column({ name: 'review_due_at', type: 'timestamptz', nullable: true })
  reviewDueAt: Date | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;

  /**
   * Линейный трек, из точки которого опубликован объект (25.12.2026,
   * миграция 153). У обычных точек `NULL`. При удалении трека связь
   * обнуляется: точка остаётся самостоятельным объектом карты.
   */
  @Index('IDX_geo_objects_track_id')
  @Column({ name: 'track_id', type: 'bigint', nullable: true })
  trackId: string | null;

  @ManyToOne(() => GeoFeature, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({
    name: 'track_id',
    foreignKeyConstraintName: 'FK_geo_objects_track',
  })
  track: GeoFeature | null;

  /** Выбранное фото из общего склада; `NULL` — фото нет. */
  @Index('IDX_geo_objects_photo')
  @Column({ name: 'photo_id', type: 'uuid', nullable: true })
  photoId: string | null;

  @ManyToOne(() => Photo, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({
    name: 'photo_id',
    foreignKeyConstraintName: 'FK_geo_objects_photo',
  })
  photo: Photo | null;
}

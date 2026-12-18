import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  OneToMany,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

import { User } from '../../users/entities/user.entity';
import { GeoPhoto } from './geo-photo.entity';
import { GeoType } from './geo-type.entity';

/**
 * Гео-объект «Треков и маршрутов» (15.12.2026, миграция 136).
 *
 * Отдельная таблица, а не `objects`: тот справочник пришёл с nature.baikal.ru
 * и живёт по своим правилам. Здесь — точка или линия в PostGIS (SRID 4326),
 * тип из `geo_types`, обязательные автор и дата создания. Описание у линии
 * может отсутствовать (`NULL`), у точки в демо-данных оно есть вместе с
 * фото; отдельного CHECK на фото в SQL нет — один объект = несколько строк
 * `geo_object_photos`, и «фото обязательно» проверяется там, где объект
 * создаётся, а не здесь.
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

  @OneToMany(() => GeoPhoto, (photo) => photo.object)
  photos: GeoPhoto[];
}

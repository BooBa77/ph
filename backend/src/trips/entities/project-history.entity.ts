import {
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
} from 'typeorm';

import { GeoObject } from './geo-object.entity';
import { GeoFeature } from '../../geo/entities/geo-feature.entity';
import { User } from '../../users/entities/user.entity';

/**
 * История проекта (05.12.2026).
 *
 * Не аудит ради аудита, а лента того, что изменилось в справочнике руками
 * людей: «исследователь Борис добавил объект «Пик Черского»». Пишется в той
 * же транзакции, что и изменение, иначе история начнёт врать.
 *
 * `actor_name` и `object_name` — снимки на момент события. `actor_user_id`
 * и `object_id` нужны для переходов, но обнуляются при удалении: событие
 * остаётся, даже если человека или объекта в базе больше нет. Поэтому имена
 * лежат рядом, а не подтягиваются join-ом.
 */
@Entity('project_history')
@Index('IDX_project_history_created_at', ['createdAt'])
@Index('IDX_project_history_object', ['objectId'])
@Index('IDX_project_history_geo_object', ['geoObjectId'])
@Index('IDX_project_history_actor', ['actorUserId'])
export class ProjectHistoryEntry {
  @PrimaryGeneratedColumn({ type: 'bigint' })
  id: string;

  /**
   * Код события: `object_created`, `object_coordinates_refined`,
   * `object_updated`, `object_deleted`.
   */
  @Column({ type: 'varchar', length: 60 })
  event: string;

  @Column({ name: 'actor_user_id', type: 'uuid', nullable: true })
  actorUserId: string | null;

  @Column({ name: 'actor_name', type: 'varchar', length: 50 })
  actorName: string;

  @Column({ name: 'object_id', type: 'bigint', nullable: true })
  objectId: string | null;

  @Column({ name: 'object_name', type: 'varchar', length: 200, nullable: true })
  objectName: string | null;

  /** Подробности события: что именно изменилось. Почти всегда небольшой JSON. */
  @Column({ type: 'jsonb', nullable: true })
  details: Record<string, unknown> | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @ManyToOne(() => User, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({
    name: 'actor_user_id',
    foreignKeyConstraintName: 'FK_project_history_actor',
  })
  actor: User | null;

  @ManyToOne(() => GeoObject, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({
    name: 'object_id',
    foreignKeyConstraintName: 'FK_project_history_object',
  })
  object: GeoObject | null;

  /** Цель-трек из слоя «Треки и маршруты» (15.12.2026). */
  @Column({ name: 'geo_object_id', type: 'bigint', nullable: true })
  geoObjectId: string | null;

  @Column({ name: 'geo_object_name', type: 'varchar', length: 200, nullable: true })
  geoObjectName: string | null;

  @ManyToOne(() => GeoFeature, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({
    name: 'geo_object_id',
    foreignKeyConstraintName: 'FK_project_history_geo_object',
  })
  geoObject: GeoFeature | null;
}

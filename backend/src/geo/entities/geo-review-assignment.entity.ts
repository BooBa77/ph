import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
} from 'typeorm';

import { User } from '../../users/entities/user.entity';
import { GeoFeature } from './geo-feature.entity';

/**
 * Назначение картографа на проверку трека (15.12.2026, миграция 137).
 *
 * Круг проверки (`round`) растёт при переназначении через неделю; старые
 * строки остаются историей состава. Решение хранится не здесь, а в
 * `geo_objects` (`approved_at`/`approved_by_user_id`), потому что оно одно
 * на весь трек: достаточно решения любого одного картографа.
 */
@Entity('geo_review_assignments')
@Index('IDX_geo_review_assignments_object_round', ['geoObjectId', 'round'])
@Index('IDX_geo_review_assignments_user', ['userId'])
@Unique('UQ_geo_review_assignments_round', [
  'geoObjectId',
  'round',
  'userId',
])
export class GeoReviewAssignment {
  @PrimaryGeneratedColumn({ type: 'bigint' })
  id: string;

  @Column({ name: 'geo_object_id', type: 'bigint' })
  geoObjectId: string;

  @ManyToOne(() => GeoFeature, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'geo_object_id',
    foreignKeyConstraintName: 'FK_geo_review_assignments_object',
  })
  object: GeoFeature;

  @Column({ type: 'integer' })
  round: number;

  @Column({ name: 'user_id', type: 'uuid' })
  userId: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'user_id',
    foreignKeyConstraintName: 'FK_geo_review_assignments_user',
  })
  user: User;

  @CreateDateColumn({ name: 'assigned_at', type: 'timestamptz' })
  assignedAt: Date;
}

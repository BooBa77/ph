import {
  Check,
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
import { MAX_DIARY_BODY_LENGTH } from '../trip-diary.types';
import { Trip } from './trip.entity';

/**
 * «Впечатления» участника (12.12.2026, `almanac.md` §7).
 *
 * Заказчик 07.12.2026: «впечатления» — одно сообщение на участника,
 * итоги и благодарности. Поле ввода живёт на «Гостевой» под альманахом,
 * подпись «твои впечатления», форма — чат без вставки картинок.
 *
 * - **Одна строка на человека на поход** (`UNIQUE (trip_id, user_id)`):
 *   не лента, а итоговая реплика. Правка — та же строка, нового сообщения
 *   не появляется.
 * - **`in_snapshot`** — «вошло в собранный снимок». У нового впечатления
 *   `false`; пересборка помечает `true` у всех вошедших. Гости видят только
 *   снимок, поэтому написанное после сборки им не показывается, пока автор
 *   не пересоберёт альманах. Текст в снимке при этом — копия: последующая
 *   правка признак не снимает, но и снимок не меняет.
 * - **Форма без картинок** — поэтому фото у впечатлений нет вовсе,
 *   в отличие от воспоминаний (`trip_almanac_photos`).
 */
@Entity('trip_impressions')
@Unique('UQ_trip_impressions_person', ['tripId', 'userId'])
@Index('IDX_trip_impressions_trip', ['tripId'])
@Check(
  'chk_trip_impressions_body',
  `char_length(btrim("body")) BETWEEN 1 AND ${MAX_DIARY_BODY_LENGTH}`,
)
export class TripImpression {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'trip_id', type: 'bigint' })
  tripId: string;

  @ManyToOne(() => Trip, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'trip_id',
    foreignKeyConstraintName: 'FK_trip_impressions_trip',
  })
  trip: Trip;

  @Column({ name: 'user_id', type: 'uuid' })
  userId: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'user_id',
    foreignKeyConstraintName: 'FK_trip_impressions_user',
  })
  user: User;

  @Column({ type: 'text' })
  body: string;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @Column({ name: 'updated_at', type: 'timestamptz', default: () => 'now()' })
  updatedAt: Date;

  /** Впечатление вошло в собранный снимок альманаха. */
  @Column({ name: 'in_snapshot', type: 'boolean', default: false })
  inSnapshot: boolean;
}

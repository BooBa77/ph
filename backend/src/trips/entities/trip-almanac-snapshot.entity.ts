import {
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
} from 'typeorm';

import { User } from '../../users/entities/user.entity';
import type { AlmanacSnapshotItem } from '../trip-almanac-snapshot';
import { Trip } from './trip.entity';

/**
 * Собранный снимок Альманаха (12.12.2026).
 *
 * Один снимок на поход (`UNIQUE (trip_id)`): автор собрал — снимок лежит,
 * пересобрал — заменился. Истории редакций заказчик не просил, поэтому
 * строки снимка живут в `items` одной строки таблицы, а не отдельной
 * таблицей с датами: читается снимок всегда целиком, диффов по строкам
 * нет.
 *
 * **Строки — копия, а не ссылки.** Правка участника после сборки не
 * меняет уже собранный текст; удалённая запись не оставляет дыру
 * до пересборки. Что именно копируется — `AlmanacSnapshotItem`.
 *
 * `built_by` — автор похода, собравший снимок; `SET NULL`, чтобы снимок
 * пережил удаление аккаунта.
 */
@Entity('trip_almanac_snapshots')
@Unique('UQ_trip_almanac_snapshots_trip', ['tripId'])
export class TripAlmanacSnapshot {
  @PrimaryGeneratedColumn({ type: 'bigint' })
  id: string;

  @Column({ name: 'trip_id', type: 'bigint' })
  tripId: string;

  @ManyToOne(() => Trip, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'trip_id',
    foreignKeyConstraintName: 'FK_trip_almanac_snapshots_trip',
  })
  trip: Trip;

  /** Когда снимок собран; пересборка ставит новое время. */
  @CreateDateColumn({ name: 'built_at', type: 'timestamptz' })
  builtAt: Date;

  @Column({ name: 'built_by', type: 'uuid', nullable: true })
  builtBy: string | null;

  @ManyToOne(() => User, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({
    name: 'built_by',
    foreignKeyConstraintName: 'FK_trip_almanac_snapshots_built_by',
  })
  builtByUser: User | null;

  /** Строки снимка в том порядке, в котором их читает «Гостевая». */
  @Column({ type: 'jsonb' })
  items: AlmanacSnapshotItem[];
}

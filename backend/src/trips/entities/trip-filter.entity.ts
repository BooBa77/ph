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

import { User } from '../../users/entities/user.entity';
import type { TripFilterValues } from '../trip-filter.types';

/**
 * Шаблон фильтра ленты походов (28.11.2026).
 *
 * Один человек — сколько угодно шаблонов, у каждого имя и набор значений.
 * Отдельного признака «встроенный» нет: шаблон по умолчанию («Следующие
 * выходные») — такая же строка, его можно править и удалять, как решил
 * заказчик.
 *
 * `values` — `jsonb`: набор свойств фильтра растёт, а поиска по значениям
 * в SQL нет — шаблон читается целиком и превращается в параметры запроса
 * ленты. Подробности и правила разбора — `trip-filter.types.ts`.
 *
 * `notify` — будущий шаг «уведомлять о походах по этому фильтру»: флаг
 * хранится уже сейчас, рассылки пока нет.
 */
@Entity('trip_filters')
@Index('UQ_trip_filters_user_name', ['userId', 'name'], { unique: true })
@Check('chk_trip_filters_name', `char_length(btrim("name")) BETWEEN 1 AND 60`)
export class TripFilter {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'user_id', type: 'uuid' })
  userId: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'user_id',
    foreignKeyConstraintName: 'FK_trip_filters_user',
  })
  user: User;

  /** Имя шаблона: 1–60 символов, у одного человека не повторяется. */
  @Column({ type: 'varchar', length: 60 })
  name: string;

  @Column({ type: 'jsonb' })
  values: TripFilterValues;

  @Column({ type: 'boolean', default: false })
  notify: boolean;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}

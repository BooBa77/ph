import {
  Column,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
  UpdateDateColumn,
} from 'typeorm';

import { User } from '../../users/entities/user.entity';
import { TripFilter } from './trip-filter.entity';
import type { TripFilterValues } from '../trip-filter.types';

/**
 * Текущий фильтр «Анонсов» у человека (30.11.2026).
 *
 * Заказчик: «Система должна работать именно с этим текущим шаблоном
 * и, учитывая, что пользователь может работать с разных устройств,
 * проще хранить текущий фильтр в БД со ссылкой на исходный шаблон».
 *
 * Отсюда — **одна строка на человека** и два поля, которых нет у шаблона:
 *
 * - `values` — то, что сейчас применено к ленте. Это может быть шаблон
 *   целиком, а может — шаблон с правками, которые человек применил, но
 *   не сохранил. Раньше такие значения жили только в памяти устройства
 *   (`localStorage`), и второе устройство о них не знало.
 * - `base_filter_id` — шаблон, из которого пришли значения. Нужен, чтобы
 *   «Сбросить к шаблону» вернуло именно его значения, а при переключении
 *   на другой шаблон было что спросить «сохранить изменения или сбросить».
 *   `ON DELETE SET NULL`: шаблон удалили — значения остались, но исходника
 *   больше нет, и подпись честно становится «Новый фильтр».
 *
 * `notify` здесь повторяет флаг шаблона: он тоже часть текущего фильтра.
 * Схема таблицы — миграция 108 (`TripFilterStates`).
 */
@Entity('trip_filter_states')
export class TripFilterState {
  @PrimaryColumn({ name: 'user_id', type: 'uuid' })
  userId: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'user_id',
    foreignKeyConstraintName: 'FK_trip_filter_states_user',
  })
  user: User;

  /** Шаблон-исходник; `null` — текущий фильтр собран без шаблона. */
  @Column({ name: 'base_filter_id', type: 'uuid', nullable: true })
  baseFilterId: string | null;

  @ManyToOne(() => TripFilter, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({
    name: 'base_filter_id',
    foreignKeyConstraintName: 'FK_trip_filter_states_base',
  })
  baseFilter: TripFilter | null;

  @Column({ type: 'jsonb' })
  values: TripFilterValues;

  @Column({ type: 'boolean', default: false })
  notify: boolean;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}

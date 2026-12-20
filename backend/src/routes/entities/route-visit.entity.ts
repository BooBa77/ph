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
import { Route } from './route.entity';

/**
 * Ручная отметка «Я ходил этот маршрут» (21.12.2026, миграция 149).
 *
 * Это **прошлое** прохождение без дат: одно на пару «маршрут + пользователь»,
 * поэтому UNIQUE на пару. Прохождения в рамках проекта сюда не пишутся
 * и не дублируются: это участники в статусе `going` завершённых
 * неотменённых походов с `trips.route_id`, и один человек может иметь
 * сколько угодно таких прохождений. Ручная отметка нужна только для
 * того, что было до проекта или без похода.
 *
 * Дат нет намеренно (решение заказчика 21.12.2026): отметка отвечает
 * на вопрос «ходил ли», а не «когда». Снять её — удалить строку.
 * `ON DELETE CASCADE` у маршрута и пользователя: отметка не переживает
 * ни того, ни другого.
 */
@Entity('route_visits')
@Unique('UQ_route_visits_route_user', ['routeId', 'userId'])
@Index('IDX_route_visits_user_id', ['userId'])
export class RouteVisit {
  @PrimaryGeneratedColumn({ type: 'bigint' })
  id: string;

  @Column({ name: 'route_id', type: 'bigint' })
  routeId: string;

  @ManyToOne(() => Route, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'route_id',
    foreignKeyConstraintName: 'FK_route_visits_route',
  })
  route: Route;

  @Column({ name: 'user_id', type: 'uuid' })
  userId: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'user_id',
    foreignKeyConstraintName: 'FK_route_visits_user',
  })
  user: User;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}

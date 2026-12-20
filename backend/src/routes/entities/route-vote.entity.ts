import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
  UpdateDateColumn,
} from 'typeorm';

import { User } from '../../users/entities/user.entity';
import { Route } from './route.entity';

/**
 * Голос за маршрут (21.12.2026, миграция 149).
 *
 * Один голос на пару «маршрут + пользователь» — это составной ключ;
 * лайк `+1`, дизлайк `−1`, рейтинг маршрута — сумма голосов. Голос
 * можно поменять (строка обновляется) или снять (строка удаляется).
 * Отдельной колонки рейтинга у `routes` нет: сумма считается по этой
 * таблице, чтобы два места не разошлись. Индекс по `user_id` — на
 * удаление пользователя и его голоса.
 */
@Entity('route_votes')
@Index('IDX_route_votes_user_id', ['userId'])
@Check('chk_route_votes_vote', `"vote" IN (-1, 1)`)
export class RouteVote {
  @PrimaryColumn({ name: 'route_id', type: 'bigint' })
  routeId: string;

  @ManyToOne(() => Route, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'route_id',
    foreignKeyConstraintName: 'FK_route_votes_route',
  })
  route: Route;

  @PrimaryColumn({ name: 'user_id', type: 'uuid' })
  userId: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'user_id',
    foreignKeyConstraintName: 'FK_route_votes_user',
  })
  user: User;

  /** `+1` — лайк, `−1` — дизлайк; других значений CHECK не пускает. */
  @Column({ type: 'smallint' })
  vote: number;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}

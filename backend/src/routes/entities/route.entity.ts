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
import { sqlValues } from '../../users/sport-experience.types';
import {
  ROUTE_PACES,
  ROUTE_SEASONS,
  type RoutePace,
  type RouteSeason,
} from '../route.types';

/**
 * Маршрут движения (21.12.2026) — новый раздел «Маршруты».
 *
 * Это не географический объект справочника (`objects`), а описание пути:
 * «трёхдневный маршрут на вершину». Маршрут создаёт любой авторизованный
 * пользователь, статуса и черновиков нет — запись сразу публична.
 *
 * - **`author_user_id`** — автор маршрута, обязателен. Как у объектов
 *   «Тропов», `ON DELETE RESTRICT`: человек удаляется мягко
 *   (`users.deleted_at`), а физическое удаление не должно обезличивать
 *   чужие маршруты.
 * - **`description`** — markdown с токенами объектов `[[object:N]]`,
 *   как `trips.route_text`. Текст — источник правды, отдельной таблицы
 *   упомянутых объектов у маршрута пока нет.
 * - **`days_count`** — число ходовых дней, целое и не меньше одного.
 * - **`pace`** и **`season`** — закрытые списки из `route.types.ts`;
 *   тексты CHECK обязаны дословно совпадать с миграцией 149, иначе
 *   `schema:log` предложит пересоздавать ограничения.
 *
 * Типы движения — не колонки, а строки `route_movement_types`: у маршрута
 * их несколько, и справочник остаётся прежним (`TRACK_MOVEMENT_TYPES`).
 * GPS-треки, голоса и ручные прошлые прохождения живут в своих таблицах
 * и ссылаются сюда; рейтинг — сумма голосов, отдельной колонки нет.
 */
@Entity('routes')
@Check('chk_routes_pace', `"pace" IN (${sqlValues(ROUTE_PACES)})`)
@Check('chk_routes_season', `"season" IN (${sqlValues(ROUTE_SEASONS)})`)
@Check('chk_routes_days_count', `"days_count" >= 1`)
export class Route {
  @PrimaryGeneratedColumn({ type: 'bigint' })
  id: string;

  @Index('IDX_routes_author_user_id')
  @Column({ name: 'author_user_id', type: 'uuid' })
  authorUserId: string;

  @ManyToOne(() => User, { onDelete: 'RESTRICT' })
  @JoinColumn({
    name: 'author_user_id',
    foreignKeyConstraintName: 'FK_routes_author',
  })
  author: User;

  @Column({ type: 'varchar', length: 200 })
  name: string;

  @Column({ type: 'text', default: '' })
  description: string;

  @Column({ name: 'days_count', type: 'int' })
  daysCount: number;

  @Column({ type: 'varchar', length: 16 })
  pace: RoutePace;

  @Column({ type: 'varchar', length: 16 })
  season: RouteSeason;

  /** Флаг «с палатками» (миграция 150): ночёвки на маршруте в палатках. */
  @Column({ name: 'has_tents', type: 'boolean', default: false })
  hasTents: boolean;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}

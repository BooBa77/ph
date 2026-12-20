import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';

import { sqlValues } from '../../users/sport-experience.types';
import { User } from '../../users/entities/user.entity';
import {
  TRACK_MOVEMENT_TYPES,
  type TrackMovementType,
} from '../../trips/trip-tracks.types';
import { Route } from './route.entity';

/**
 * GPS-трек маршрута (21.12.2026, миграция 149).
 *
 * Устроен по образцу `trip_tracks` из «Троп»/«Походов»: несколько треков
 * на маршрут, геометрия в PostGIS (SRID 4326), `LINESTRING` или
 * `MULTILINESTRING`, GiST-индекс для выборки по окну карты. Ссылка
 * `nakarte_url` и своя копия GPX — те же механизмы, что у походных треков
 * (пустая строка, если трек пришёл файлом).
 *
 * В отличие от `trip_tracks`, у трека маршрута нет фазы, приёмки и
 * согласований: статуса у маршрута нет, его содержимое сразу публично.
 * `movement_type` необязателен — это способ перемещения именно этой части
 * (для цвета линии на карте), а типы всего маршрута живут в
 * `route_movement_types`.
 *
 * `approved_at`/`approved_by` сюда намеренно не перенесены: маршрут
 * не проходит проверку топографов. `geom` может быть `NULL` (старый трек
 * или nakarte не ответил), CHECK пропускает `NULL`, но не точку/полигон.
 */
@Entity('route_tracks')
@Index('IDX_route_tracks_route', ['routeId'])
@Index('IDX_route_tracks_geom', ['geom'], { spatial: true })
@Check(
  'chk_route_tracks_movement',
  `"movement_type" IN (${sqlValues(TRACK_MOVEMENT_TYPES)})`,
)
@Check(
  'chk_route_tracks_geom_type',
  `"geom" IS NULL OR GeometryType("geom") IN ('LINESTRING', 'MULTILINESTRING')`,
)
export class RouteTrack {
  @PrimaryGeneratedColumn({ type: 'bigint' })
  id: string;

  @Column({ name: 'route_id', type: 'bigint' })
  routeId: string;

  @ManyToOne(() => Route, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'route_id',
    foreignKeyConstraintName: 'FK_route_tracks_route',
  })
  route: Route;

  @Column({ name: 'author_user_id', type: 'uuid' })
  authorUserId: string;

  @ManyToOne(() => User, { onDelete: 'RESTRICT' })
  @JoinColumn({
    name: 'author_user_id',
    foreignKeyConstraintName: 'FK_route_tracks_author',
  })
  author: User;

  @Column({ type: 'varchar', length: 120 })
  name: string;

  /** Ссылка nakarte; пустая строка, если трек загружен файлом. */
  @Column({ name: 'nakarte_url', type: 'text' })
  nakarteUrl: string;

  @Column({
    name: 'movement_type',
    type: 'varchar',
    length: 16,
    nullable: true,
  })
  movementType: TrackMovementType | null;

  /** Объекты на треке токенами `[[object:N]]`; `null` — пусто. */
  @Column({ type: 'text', nullable: true })
  description: string | null;

  @Column({
    type: 'geometry',
    spatialFeatureType: 'Geometry',
    srid: 4326,
    nullable: true,
  })
  geom: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}

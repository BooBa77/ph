import {
  Check,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
} from 'typeorm';

import { sqlValues } from '../../users/sport-experience.types';
import {
  TRACK_MOVEMENT_TYPES,
  type TrackMovementType,
} from '../../trips/trip-tracks.types';
import { Route } from './route.entity';

/**
 * Тип движения маршрута (21.12.2026).
 *
 * У маршрута типов может быть несколько («пешком» + «сплав»), поэтому
 * связь — строки, а не колонка. Коды берутся из существующего
 * `TRACK_MOVEMENT_TYPES`: своего справочника «Маршруты» не заводят.
 * Составной ключ `(route_id, movement_type)` не даёт повторить тип
 * у одного маршрута; индекс по `movement_type` нужен фильтру списка
 * по типу движения.
 */
@Entity('route_movement_types')
@Index('IDX_route_movement_types_type', ['movementType'])
@Check(
  'chk_route_movement_types_type',
  `"movement_type" IN (${sqlValues(TRACK_MOVEMENT_TYPES)})`,
)
export class RouteMovementType {
  @PrimaryColumn({ name: 'route_id', type: 'bigint' })
  routeId: string;

  @ManyToOne(() => Route, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'route_id',
    foreignKeyConstraintName: 'FK_route_movement_types_route',
  })
  route: Route;

  @PrimaryColumn({ name: 'movement_type', type: 'varchar', length: 16 })
  movementType: TrackMovementType;
}

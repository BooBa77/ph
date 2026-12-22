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

import { GeoTrackFork } from '../../geo/entities/geo-track-fork.entity';
import { sqlValues } from '../../users/sport-experience.types';
import { TOPOLOGY_NETWORKS, type TopologyNetwork } from '../topology.types';

/**
 * Узел топологического графа «Троп» (22.12.2026, миграция 152).
 *
 * Узел не принадлежит треку-основателю: он остаётся, пока на него ссылаются
 * оставшиеся принятые треки, поэтому `track_id` у узла нет. Граф строится
 * только по принятым трекам (`geo_objects.approved_at IS NOT NULL`), но это
 * правило сборки, а не ограничение схемы. Совпавшие точки/концы треков и
 * пересечения становятся одним узлом; порядок подтверждения на итог не
 * влияет.
 *
 * `network` разделяет сети: `main` — все не-лыжные типы, `ski` — отдельная
 * лыжная сеть. Пересечение лыжни с обычной сетью общего узла не создаёт.
 * Сезонная очистка не реализована, поле нужно уже сейчас.
 *
 * `fork_id` ссылается на служебную развилку, если узел собран вокруг неё;
 * при удалении развилки ссылка обнуляется, узел живёт дальше. Геометрия —
 * точка в WGS 84; высоты у топологии нет, она остаётся двумерной.
 */
@Entity('topology_nodes')
@Index('IDX_topology_nodes_geom', ['geom'], { spatial: true })
@Index('IDX_topology_nodes_network', ['network'])
@Index('IDX_topology_nodes_fork_id', ['forkId'])
@Check(
  'chk_topology_nodes_network',
  `"network" IN (${sqlValues(TOPOLOGY_NETWORKS)})`,
)
export class TopologyNode {
  @PrimaryGeneratedColumn({ type: 'bigint' })
  id: string;

  @Column({ type: 'varchar', length: 8, default: 'main' })
  network: TopologyNetwork;

  @Column({
    type: 'geometry',
    spatialFeatureType: 'Point',
    srid: 4326,
  })
  geom: string;

  /** Служебная развилка, вокруг которой собран узел; `NULL` — обычный узел. */
  @Column({ name: 'fork_id', type: 'bigint', nullable: true })
  forkId: string | null;

  @ManyToOne(() => GeoTrackFork, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({
    name: 'fork_id',
    foreignKeyConstraintName: 'FK_topology_nodes_fork',
  })
  fork: GeoTrackFork | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}

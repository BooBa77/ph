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

import { GeoType } from '../../geo/entities/geo-type.entity';
import { sqlValues } from '../../users/sport-experience.types';
import { TOPOLOGY_NETWORKS, type TopologyNetwork } from '../topology.types';
import { TopologyNode } from './topology-node.entity';

/**
 * Ребро топологического графа «Троп» (22.12.2026, миграция 152).
 *
 * Прямой участок между двумя узлами одной сети. Геометрия — `LINESTRING`
 * в WGS 84; высоты в графе не участвуют, топология двумерная. Сеть у ребра
 * своя (`network`), как у узлов: `main` — все не-лыжные типы, `ski` —
 * отдельная лыжная сеть.
 *
 * `type_id` — тип линейного geo-объекта (тропа, лыжня, дорога и т. п.);
 * при удалении типа ребро не исчезает (`ON DELETE RESTRICT`). При удалении
 * любого из узлов его рёбра уходят (`ON DELETE CASCADE`).
 *
 * Ребро — всегда участок в `main` или в `ski`; пересечение лыжни с обычной
 * сетью общего узла не образует, и правило сети проверяется при сборке.
 */
@Entity('topology_edges')
@Index('IDX_topology_edges_geom', ['geom'], { spatial: true })
@Index('IDX_topology_edges_network', ['network'])
@Index('IDX_topology_edges_node_a_id', ['nodeAId'])
@Index('IDX_topology_edges_node_b_id', ['nodeBId'])
@Check(
  'chk_topology_edges_network',
  `"network" IN (${sqlValues(TOPOLOGY_NETWORKS)})`,
)
export class TopologyEdge {
  @PrimaryGeneratedColumn({ type: 'bigint' })
  id: string;

  @Column({ type: 'varchar', length: 8, default: 'main' })
  network: TopologyNetwork;

  @Column({
    type: 'geometry',
    spatialFeatureType: 'LineString',
    srid: 4326,
  })
  geom: string;

  @Column({ name: 'node_a_id', type: 'bigint' })
  nodeAId: string;

  @ManyToOne(() => TopologyNode, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'node_a_id',
    foreignKeyConstraintName: 'FK_topology_edges_node_a',
  })
  nodeA: TopologyNode;

  @Column({ name: 'node_b_id', type: 'bigint' })
  nodeBId: string;

  @ManyToOne(() => TopologyNode, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'node_b_id',
    foreignKeyConstraintName: 'FK_topology_edges_node_b',
  })
  nodeB: TopologyNode;

  @Column({ name: 'type_id', type: 'bigint' })
  typeId: string;

  @ManyToOne(() => GeoType, { onDelete: 'RESTRICT' })
  @JoinColumn({
    name: 'type_id',
    foreignKeyConstraintName: 'FK_topology_edges_type',
  })
  type: GeoType;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}

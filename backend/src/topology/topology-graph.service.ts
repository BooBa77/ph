import { ForbiddenException, Injectable } from '@nestjs/common';
import { DataSource, type EntityManager } from 'typeorm';

import type { GeoGeometryKind } from '../geo/geo.types';
import { USER_GROUP, UserGroupsService } from '../users/user-groups.service';
import { TopologyQueryDto } from './dto/topology-query.dto';
import { TopologyEventsService } from './topology-events.service';
import { TopologyService } from './topology.service';
import {
  parseTopologyBbox,
  parseTopologyNetworks,
  parseTopologyTypeCodes,
  summarizeTopologyGraph,
} from './topology-view';
import type {
  TopologyBbox,
  TopologyControlDto,
  TopologyEdgeDto,
  TopologyGraphDto,
  TopologyNetwork,
  TopologyNodeDto,
  TopologySummaryDto,
} from './topology.types';

interface EdgeRow {
  id: string;
  network: TopologyNetwork;
  node_a_id: string;
  node_b_id: string;
  geojson: string;
  length_m: string | number | null;
  type_code: string;
  type_name: string;
  geometry_kind: GeoGeometryKind;
  icon: string;
  color: string;
  sort_order: number | string;
  created_at: Date | string;
}

interface NodeRow {
  id: string;
  network: TopologyNetwork;
  lng: number | string;
  lat: number | string;
  degree: number | string | null;
  fork_id: string | null;
  created_at: Date | string;
}

interface GraphFilters {
  bbox: TopologyBbox | null;
  networks: TopologyNetwork[] | null;
  types: string[] | null;
}

const toIso = (value: Date | string): string =>
  value instanceof Date ? value.toISOString() : new Date(value).toISOString();

/**
 * Чтение графа топологии «Троп» и права автора/контролёра (22.12.2026).
 *
 * Граф — общий: он собран из всех принятых треков и не хранит привязки
 * ребра к треку, поэтому обычный автор видит тот же граф, что и контролёр.
 * Контролёр (топограф) дополнительно получает диагностику и может
 * пересобрать граф вручную; остальным эти ручки отвечают 403.
 *
 * Снимок читается в транзакции `REPEATABLE READ`: `rebuild` заменяет
 * таблицы целиком, и без общего снимка узлы и рёбра могли бы приехать из
 * разных сборок. Высоты и 5/10 м в API не участвуют — это чтение
 * двумерного графа, который уже лежит в таблицах.
 */
@Injectable()
export class TopologyGraphService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly topology: TopologyService,
    private readonly groups: UserGroupsService,
    private readonly events: TopologyEventsService,
  ) {}

  /** Граф для экрана автора (и контролёра) с фильтрами окна и сетей. */
  async getGraph(
    viewerId: string,
    query: TopologyQueryDto,
  ): Promise<TopologyGraphDto> {
    const filters: GraphFilters = {
      bbox: parseTopologyBbox(query.bbox),
      networks: parseTopologyNetworks(query.networks),
      types: parseTopologyTypeCodes(query.types),
    };
    const [isController, graph] = await Promise.all([
      this.groups.isMember(viewerId, USER_GROUP.topographers),
      this.readGraph(filters),
    ]);

    return {
      ...graph,
      summary: summarizeTopologyGraph(graph.nodes, graph.edges),
      viewer: {
        isController,
        canRebuild: isController,
      },
    };
  }

  /**
   * Диагностика экрана контролёра по всему графу без фильтров окна.
   * Право проверяется здесь, а не только во фронтенде: ручка отвечает 403.
   */
  async getControl(viewerId: string): Promise<TopologyControlDto> {
    await this.assertController(viewerId);

    const graph = await this.readGraph({
      bbox: null,
      networks: null,
      types: null,
    });
    return buildControl(graph.nodes, graph.edges);
  }

  /** Пересобрать граф вручную (контролёр) и сообщить подписчикам SSE. */
  async rebuildForController(
    viewerId: string,
  ): Promise<{ rebuilt: true }> {
    await this.assertController(viewerId);
    await this.topology.rebuild();
    this.events.emitGraphChanged(viewerId);
    return { rebuilt: true };
  }

  private async assertController(viewerId: string): Promise<void> {
    const isController = await this.groups.isMember(
      viewerId,
      USER_GROUP.topographers,
    );
    if (!isController) {
      throw new ForbiddenException(
        'Экран контролёра доступен только топографам',
      );
    }
  }

  private async readGraph(
    filters: GraphFilters,
  ): Promise<{ nodes: TopologyNodeDto[]; edges: TopologyEdgeDto[] }> {
    return this.dataSource.transaction('REPEATABLE READ', async (manager) => {
      const edges = await this.readEdges(manager, filters);
      if (edges.length === 0) return { nodes: [], edges: [] };

      const nodeIds = [
        ...new Set(
          edges.flatMap((edge) => [edge.nodeAId, edge.nodeBId]),
        ),
      ];
      const nodes = await this.readNodes(manager, nodeIds);
      return { nodes, edges };
    });
  }

  private async readEdges(
    manager: EntityManager,
    filters: GraphFilters,
  ): Promise<TopologyEdgeDto[]> {
    const conditions: string[] = [];
    const params: unknown[] = [];

    if (filters.networks !== null) {
      params.push(filters.networks);
      conditions.push(`e.network = ANY($${params.length}::varchar[])`);
    }
    if (filters.types !== null) {
      params.push(filters.types);
      conditions.push(`t.code = ANY($${params.length}::varchar[])`);
    }
    if (filters.bbox !== null) {
      params.push(
        filters.bbox.minLon,
        filters.bbox.minLat,
        filters.bbox.maxLon,
        filters.bbox.maxLat,
      );
      const index = params.length - 3;
      conditions.push(
        `ST_Intersects(e.geom, ST_MakeEnvelope($${index}, $${index + 1}, $${index + 2}, $${index + 3}, 4326))`,
      );
    }

    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const rows = await manager.query<EdgeRow[]>(
      `SELECT e.id::text AS id, e.network,
              e.node_a_id::text AS node_a_id,
              e.node_b_id::text AS node_b_id,
              ST_AsGeoJSON(e.geom) AS geojson,
              ST_Length(e.geom::geography) AS length_m,
              t.code AS type_code, t.name AS type_name,
              t.geometry_kind AS geometry_kind, t.icon AS icon,
              t.color AS color, t.sort_order AS sort_order,
              e.created_at AS created_at
         FROM topology_edges e
         JOIN geo_types t ON t.id = e.type_id
         ${where}
        ORDER BY e.id`,
      params,
    );

    return rows.map((row) => ({
      id: row.id,
      network: row.network,
      nodeAId: row.node_a_id,
      nodeBId: row.node_b_id,
      type: {
        code: row.type_code,
        name: row.type_name,
        geometryKind: row.geometry_kind,
        icon: row.icon,
        color: row.color,
        sortOrder: Number(row.sort_order),
      },
      lengthMeters: Number(row.length_m ?? 0),
      coordinates: lineCoordinates(row.geojson),
      createdAt: toIso(row.created_at),
    }));
  }

  private async readNodes(
    manager: EntityManager,
    nodeIds: string[],
  ): Promise<TopologyNodeDto[]> {
    const rows = await manager.query<NodeRow[]>(
      `SELECT n.id::text AS id, n.network,
              ST_X(n.geom) AS lng, ST_Y(n.geom) AS lat,
              COALESCE(d.degree, 0)::int AS degree,
              n.fork_id::text AS fork_id, n.created_at AS created_at
         FROM topology_nodes n
         LEFT JOIN (
           SELECT node_id, count(*)::int AS degree
             FROM (
               SELECT node_a_id AS node_id FROM topology_edges
               UNION ALL
               SELECT node_b_id AS node_id FROM topology_edges
             ) ends
            GROUP BY node_id
         ) d ON d.node_id = n.id
        WHERE n.id = ANY($1::bigint[])
        ORDER BY n.id`,
      [nodeIds],
    );

    return rows.map((row) => ({
      id: row.id,
      network: row.network,
      lng: Number(row.lng),
      lat: Number(row.lat),
      degree: Number(row.degree ?? 0),
      forkId: row.fork_id,
      createdAt: toIso(row.created_at),
    }));
  }
}

/** Координаты LineString из GeoJSON; битые данные пропускаем как пустую линию. */
function lineCoordinates(geojson: string): [number, number][] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(geojson);
  } catch {
    return [];
  }
  if (typeof parsed !== 'object' || parsed === null) return [];
  const geometry = parsed as { type?: unknown; coordinates?: unknown };
  if (geometry.type !== 'LineString' || !Array.isArray(geometry.coordinates)) {
    return [];
  }
  const coordinates: [number, number][] = [];
  for (const point of geometry.coordinates) {
    if (!Array.isArray(point) || point.length < 2) continue;
    const lng = Number(point[0]);
    const lat = Number(point[1]);
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) continue;
    coordinates.push([lng, lat]);
  }
  return coordinates;
}

/** Сводка контролёра: распределение степеней, петли, концы и ветвления. */
function buildControl(
  nodes: readonly TopologyNodeDto[],
  edges: readonly TopologyEdgeDto[],
): TopologyControlDto {
  const degreeCounts = new Map<number, number>();
  for (const node of nodes) {
    degreeCounts.set(node.degree, (degreeCounts.get(node.degree) ?? 0) + 1);
  }

  const summary: TopologySummaryDto = summarizeTopologyGraph(nodes, edges);
  return {
    generatedAt: new Date().toISOString(),
    summary,
    degrees: [...degreeCounts.entries()]
      .sort((left, right) => left[0] - right[0])
      .map(([degree, count]) => ({ degree, nodes: count })),
    selfLoopEdges: edges.filter((edge) => edge.nodeAId === edge.nodeBId).length,
    endNodes: nodes.filter((node) => node.degree === 1).length,
    branchNodes: nodes.filter((node) => node.degree >= 3).length,
  };
}

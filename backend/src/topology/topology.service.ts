import { Injectable } from '@nestjs/common';
import { DataSource, type EntityManager } from 'typeorm';

import {
  buildTopologyGraph,
  forkAltitudeAtCoordinate,
  topologyCoordinateKey,
  topologyNetworkForTypeCode,
  type TopologyPoint,
  type TopologyTrackInput,
} from './topology-build';
import type { TopologyNetwork } from './topology.types';

/**
 * Сборка топологии «Троп» по принятым трекам (22.12.2026).
 *
 * Граф — производная от `geo_objects` с `approved_at IS NOT NULL` и
 * линейным типом. Отдельной привязки рёбер к треку в схеме нет, поэтому
 * граф при каждом изменении состава принятых треков пересобирается целиком:
 * удаление принятого трека убирает его рёбра, а оставшиеся узлы и степени
 * пересчитываются. Сборка идёт в транзакции вызывающего (если передан
 * `manager`) и заменяет таблицы `topology_nodes`/`topology_edges` атомарно.
 *
 * Высоты в топологии не участвуют — она двумерная.
 */

interface TopologyObjectRow {
  id: string;
  type_id: string;
  type_code: string;
  geojson: string;
  elevation_profile: unknown;
  approved_at: string | Date;
}

interface TopologyForkRow {
  id: string;
  track_id: string;
  lng: number | string;
  lat: number | string;
}

interface TrackGeometry {
  network: TopologyNetwork;
  lines: TopologyPoint[][];
  profile: (number | null)[][] | null;
}

interface InsertedNodeRow {
  id: string;
  network: TopologyNetwork;
  lng: number | string;
  lat: number | string;
}

@Injectable()
export class TopologyService {
  constructor(private readonly dataSource: DataSource) {}

  /**
   * Пересобрать граф по всем принятым линейным geo-объектам.
   *
   * Без `manager` открывает собственную транзакцию; с `manager` работает
   * внутри уже открытой — чтобы утверждение трека и его попадание в граф
   * были одной операцией.
   */
  async rebuild(manager?: EntityManager): Promise<void> {
    if (manager !== undefined) {
      await this.rebuildWith(manager);
      return;
    }
    await this.dataSource.transaction((transactionManager) =>
      this.rebuildWith(transactionManager),
    );
  }

  private async rebuildWith(manager: EntityManager): Promise<void> {
    // Пересборка читает общий набор принятых треков и заменяет таблицы
    // целиком. Без блокировки два одновременных утверждения могли бы
    // перетереть результат друг друга; advisory-lock держится до коммита.
    await manager.query(
      `SELECT pg_advisory_xact_lock(hashtext('geo_topology_rebuild'))`,
    );

    const rows = await manager.query<TopologyObjectRow[]>(
      `SELECT g.id::text AS id, g.type_id::text AS type_id,
              t.code AS type_code, ST_AsGeoJSON(g.geom) AS geojson,
              g.elevation_profile AS elevation_profile,
              g.approved_at AS approved_at
         FROM geo_objects g
         JOIN geo_types t ON t.id = g.type_id
        WHERE g.approved_at IS NOT NULL
          AND t.geometry_kind = 'line'
        ORDER BY g.id`,
    );

    const tracks: TopologyTrackInput[] = [];
    const trackGeometries = new Map<string, TrackGeometry>();
    for (const row of rows) {
      const lines = geometryLines(row.geojson);
      if (lines.length === 0) continue;
      const network = topologyNetworkForTypeCode(row.type_code);
      trackGeometries.set(row.id, {
        network,
        lines,
        profile: parseElevationProfile(row.elevation_profile),
      });
      tracks.push({
        id: row.id,
        typeId: row.type_id,
        typeCode: row.type_code,
        lines,
        // Принятый раньше трек старше: наложившиеся вершины нового трека
        // не меняют уже собранную топологию.
        priority: new Date(row.approved_at).getTime(),
      });
    }

    // Развилки ищутся только на принятых линейных треках: у сырого или
    // отклонённого трека ни узла, ни высоты в топологии ещё нет.
    const forkRows = await manager.query<TopologyForkRow[]>(
      `SELECT f.id::text AS id, f.track_id::text AS track_id,
              ST_X(f.geom)::float8 AS lng, ST_Y(f.geom)::float8 AS lat
         FROM geo_track_forks f
         JOIN geo_objects g ON g.id = f.track_id
         JOIN geo_types t ON t.id = g.type_id
        WHERE g.approved_at IS NOT NULL
          AND t.geometry_kind = 'line'
        ORDER BY f.id`,
    );

    const graph = buildTopologyGraph(tracks);

    await manager.query('DELETE FROM topology_edges');
    await manager.query('DELETE FROM topology_nodes');

    const nodeIdByKey = new Map<string, string>();

    if (graph.nodes.length > 0) {
      const insertedNodes = await manager.query<InsertedNodeRow[]>(
        `INSERT INTO topology_nodes (network, geom)
         SELECT "network", ST_SetSRID(ST_MakePoint("lng", "lat"), 4326)
           FROM unnest($1::varchar[], $2::float8[], $3::float8[])
                AS t("network", "lng", "lat")
         RETURNING "id"::text AS "id", "network",
                   ST_X("geom") AS "lng", ST_Y("geom") AS "lat"`,
        [
          graph.nodes.map((node) => node.network),
          graph.nodes.map((node) => node.coordinate[0]),
          graph.nodes.map((node) => node.coordinate[1]),
        ],
      );

      for (const row of insertedNodes) {
        nodeIdByKey.set(
          topologyCoordinateKey(row.network, [
            Number(row.lng),
            Number(row.lat),
          ]),
          row.id,
        );
      }

      const nodeIds = graph.nodes.map((node) => {
        const key = topologyCoordinateKey(node.network, node.coordinate);
        const id = nodeIdByKey.get(key);
        if (id === undefined) {
          throw new Error(`Не найден узел топологии после вставки: ${key}`);
        }
        return id;
      });

      if (graph.edges.length > 0) {
        await manager.query(
          `INSERT INTO topology_edges
             ("network", "geom", "node_a_id", "node_b_id", "type_id")
           SELECT "network",
                  ST_SetSRID(ST_GeomFromGeoJSON("geojson"), 4326),
                  "node_a_id", "node_b_id", "type_id"
             FROM unnest($1::varchar[], $2::text[], $3::bigint[],
                         $4::bigint[], $5::bigint[])
                  AS t("network", "geojson", "node_a_id", "node_b_id", "type_id")`,
          [
            graph.edges.map((edge) => edge.network),
            graph.edges.map((edge) =>
              JSON.stringify({
                type: 'LineString',
                coordinates: edge.coordinates,
              }),
            ),
            graph.edges.map((edge) => nodeIds[edge.nodeA]!),
            graph.edges.map((edge) => nodeIds[edge.nodeB]!),
            graph.edges.map((edge) => edge.typeId),
          ],
        );
      }
    }

    // Высота развилки — из профиля её трека, по координате развилки.
    // Считаем для всех развилок принятых треков, даже если узла в этой
    // точке ещё нет: высота принадлежит развилке, а не узлу.
    const forkAltitudes = forkRows.map((row) => {
      const geometry = trackGeometries.get(row.track_id);
      return {
        id: row.id,
        altitude:
          geometry === undefined
            ? null
            : forkAltitudeAtCoordinate(
                geometry.lines,
                geometry.profile,
                [Number(row.lng), Number(row.lat)],
              ),
      };
    });
    if (forkAltitudes.length > 0) {
      await manager.query(
        `UPDATE geo_track_forks f
            SET altitude_m = t.altitude
           FROM unnest($1::bigint[], $2::float8[]) AS t(id, altitude)
          WHERE f.id = t.id`,
        [
          forkAltitudes.map((item) => item.id),
          forkAltitudes.map((item) => item.altitude),
        ],
      );
    }

    // Узел на координате развилки своей сети получает ссылку на неё.
    // Сети не смешиваются: ключ включает сеть родительского трека.
    // Если узла нет (развилка не на принятом треке или линия в этой точке
    // не ветвится), связь не выдумываем. На один узел — одна развилка,
    // из нескольких берём меньший id.
    const nodeForkUpdates: Array<{ nodeId: string; forkId: string }> = [];
    const usedNodeIds = new Set<string>();
    for (const row of forkRows) {
      const geometry = trackGeometries.get(row.track_id);
      if (geometry === undefined) continue;
      const key = topologyCoordinateKey(geometry.network, [
        Number(row.lng),
        Number(row.lat),
      ]);
      const nodeId = nodeIdByKey.get(key);
      if (nodeId === undefined || usedNodeIds.has(nodeId)) continue;
      usedNodeIds.add(nodeId);
      nodeForkUpdates.push({ nodeId, forkId: row.id });
    }
    if (nodeForkUpdates.length > 0) {
      await manager.query(
        `UPDATE topology_nodes n
            SET fork_id = t.fork_id
           FROM unnest($1::bigint[], $2::bigint[]) AS t(node_id, fork_id)
          WHERE n.id = t.node_id`,
        [
          nodeForkUpdates.map((item) => item.nodeId),
          nodeForkUpdates.map((item) => item.forkId),
        ],
      );
    }
  }
}

/** Разобрать jsonb профиля высот из БД; битый профиль — как отсутствие. */
function parseElevationProfile(raw: unknown): (number | null)[][] | null {
  if (raw === null || raw === undefined) return null;
  let value = raw;
  if (typeof raw === 'string') {
    try {
      value = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!Array.isArray(value)) return null;
  const components: (number | null)[][] = [];
  for (const component of value) {
    if (!Array.isArray(component)) return null;
    components.push(
      component.map((height) =>
        typeof height === 'number' && Number.isFinite(height) ? height : null,
      ),
    );
  }
  return components;
}

/** Разобрать GeoJSON LineString/MultiLineString в компоненты линий. */
function geometryLines(geojson: string): TopologyPoint[][] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(geojson);
  } catch {
    return [];
  }
  if (typeof parsed !== 'object' || parsed === null) return [];

  const geometry = parsed as { type?: unknown; coordinates?: unknown };
  if (geometry.type === 'LineString') {
    const line = toLine(geometry.coordinates);
    return line === null ? [] : [line];
  }
  if (
    geometry.type === 'MultiLineString' &&
    Array.isArray(geometry.coordinates)
  ) {
    return geometry.coordinates
      .map(toLine)
      .filter((line): line is TopologyPoint[] => line !== null);
  }
  return [];
}

function toLine(raw: unknown): TopologyPoint[] | null {
  if (!Array.isArray(raw)) return null;
  const points: TopologyPoint[] = [];
  for (const item of raw) {
    if (!Array.isArray(item) || item.length < 2) continue;
    const lng = Number(item[0]);
    const lat = Number(item[1]);
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) continue;
    if (Math.abs(lat) > 90 || Math.abs(lng) > 180) continue;
    points.push([lng, lat]);
  }
  return points.length >= 2 ? points : null;
}

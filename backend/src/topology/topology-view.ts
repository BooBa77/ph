import { BadRequestException } from '@nestjs/common';

import {
  TOPOLOGY_NETWORKS,
  type TopologyBbox,
  type TopologyEdgeDto,
  type TopologyNetwork,
  type TopologyNetworkSummaryDto,
  type TopologyNodeDto,
  type TopologySummaryDto,
  type TopologyTypeSummaryDto,
} from './topology.types';

/**
 * Разбор и сводка чтения топологии «Троп» (22.12.2026).
 *
 * Чистые функции без базы и Nest: те же правила фильтров, что у гео-слоя
 * (`bbox`, `networks`, `types`), и сводка по уже выбранным узлам и рёбрам.
 * Здесь нет допусков 5/10 м и автодетекта — только чтение готового графа.
 */

/**
 * Разобрать `bbox=minLon,minLat,maxLon,maxLat`.
 *
 * `undefined` — окно не задано, отдаётся весь граф. Ошибки — русскими
 * фразами, как у гео-слоя: это параметр карты, а не внутренняя поломка.
 */
export function parseTopologyBbox(
  raw: string | undefined,
): TopologyBbox | null {
  if (raw === undefined || raw.trim() === '') return null;

  const parts = raw.split(',').map((part) => Number(part.trim()));
  if (parts.length !== 4 || parts.some((value) => !Number.isFinite(value))) {
    throw new BadRequestException(
      'bbox должен состоять из четырёх чисел: minLon,minLat,maxLon,maxLat',
    );
  }

  const [minLon, minLat, maxLon, maxLat] = parts as [
    number,
    number,
    number,
    number,
  ];

  if (
    minLat < -90 ||
    maxLat > 90 ||
    minLon < -180 ||
    maxLon > 180 ||
    minLon >= maxLon ||
    minLat >= maxLat
  ) {
    throw new BadRequestException('bbox вне допустимых границ или пуст');
  }

  return { minLon, minLat, maxLon, maxLat };
}

/**
 * Разобрать сети через запятую.
 *
 * `undefined` — фильтра нет (обе сети). Пустой параметр — выбран ноль
 * сетей, то есть пустой граф. Неизвестная сеть — 400: опечатка в URL не
 * должна молча прятать часть графа.
 */
export function parseTopologyNetworks(
  raw: string | undefined,
): TopologyNetwork[] | null {
  if (raw === undefined) return null;

  const values = raw
    .split(',')
    .map((value) => value.trim())
    .filter((value) => value.length > 0);
  for (const value of values) {
    if (!(TOPOLOGY_NETWORKS as readonly string[]).includes(value)) {
      throw new BadRequestException(`Неизвестная сеть топологии: ${value}`);
    }
  }
  return [...new Set(values)] as TopologyNetwork[];
}

/**
 * Разобрать коды типов рёбер через запятую.
 *
 * `undefined` — фильтра нет (все типы). Передан пустой параметр — выбран
 * ноль типов, как у гео-слоя: пустой фильтр не должен возвращать всё.
 */
export function parseTopologyTypeCodes(
  raw: string | undefined,
): string[] | null {
  if (raw === undefined) return null;

  const codes = raw
    .split(',')
    .map((code) => code.trim())
    .filter((code) => code.length > 0);
  return [...new Set(codes)];
}

/**
 * Сводка по выбранной части графа: общие числа, разрез по сетям и типам.
 * Сети перечисляются всегда (в порядке `TOPOLOGY_NETWORKS`), даже пустые:
 * экран показывает обе и не прыгает при фильтре.
 */
export function summarizeTopologyGraph(
  nodes: readonly TopologyNodeDto[],
  edges: readonly TopologyEdgeDto[],
): TopologySummaryDto {
  const byNetwork = new Map<TopologyNetwork, TopologyNetworkSummaryDto>();
  for (const network of TOPOLOGY_NETWORKS) {
    byNetwork.set(network, {
      network,
      nodes: 0,
      edges: 0,
      lengthMeters: 0,
    });
  }
  const byType = new Map<string, TopologyTypeSummaryDto>();
  let totalLength = 0;

  for (const node of nodes) {
    const entry = byNetwork.get(node.network);
    if (entry) entry.nodes += 1;
  }

  for (const edge of edges) {
    totalLength += edge.lengthMeters;
    const networkEntry = byNetwork.get(edge.network);
    if (networkEntry) {
      networkEntry.edges += 1;
      networkEntry.lengthMeters += edge.lengthMeters;
    }

    const typeEntry = byType.get(edge.type.code);
    if (typeEntry) {
      typeEntry.edges += 1;
      typeEntry.lengthMeters += edge.lengthMeters;
    } else {
      byType.set(edge.type.code, {
        type: edge.type,
        edges: 1,
        lengthMeters: edge.lengthMeters,
      });
    }
  }

  return {
    nodes: nodes.length,
    edges: edges.length,
    lengthMeters: totalLength,
    networks: TOPOLOGY_NETWORKS.map(
      (network) =>
        byNetwork.get(network) ?? {
          network,
          nodes: 0,
          edges: 0,
          lengthMeters: 0,
        },
    ),
    types: [...byType.values()].sort((left, right) => {
      const byOrder = left.type.sortOrder - right.type.sortOrder;
      if (byOrder !== 0) return byOrder;
      return left.type.code.localeCompare(right.type.code);
    }),
  };
}

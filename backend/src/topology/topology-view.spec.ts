import { describe, expect, it } from 'vitest';

import {
  parseTopologyBbox,
  parseTopologyNetworks,
  parseTopologyTypeCodes,
  summarizeTopologyGraph,
} from './topology-view';
import type {
  TopologyEdgeDto,
  TopologyNodeDto,
} from './topology.types';

const TRAIL = {
  code: 'trail',
  name: 'Тропка',
  geometryKind: 'line' as const,
  icon: 'route',
  color: '#7c4a21',
  sortOrder: 10,
};

const ROAD = {
  code: 'road',
  name: 'Дорога',
  geometryKind: 'line' as const,
  icon: 'road',
  color: '#3f3f46',
  sortOrder: 5,
};

function node(
  id: string,
  network: 'main' | 'ski',
  degree: number,
): TopologyNodeDto {
  return {
    id,
    network,
    lng: 80,
    lat: 30,
    degree,
    forkId: null,
    createdAt: '2026-12-22T00:00:00.000Z',
  };
}

function edge(
  id: string,
  network: 'main' | 'ski',
  type: typeof TRAIL | typeof ROAD,
  lengthMeters: number,
): TopologyEdgeDto {
  return {
    id,
    network,
    nodeAId: '1',
    nodeBId: '2',
    type,
    lengthMeters,
    coordinates: [
      [80, 30],
      [80.1, 30],
    ],
    createdAt: '2026-12-22T00:00:00.000Z',
  };
}

describe('разбор фильтров топологии', () => {
  it('bbox необязателен, но проверяется как окно карты', () => {
    expect(parseTopologyBbox(undefined)).toBeNull();
    expect(parseTopologyBbox('')).toBeNull();
    expect(parseTopologyBbox('60,10,61,11')).toEqual({
      minLon: 60,
      minLat: 10,
      maxLon: 61,
      maxLat: 11,
    });

    expect(() => parseTopologyBbox('60,10,61')).toThrow(
      'bbox должен состоять из четырёх чисел',
    );
    expect(() => parseTopologyBbox('61,10,60,11')).toThrow(
      'bbox вне допустимых границ или пуст',
    );
    expect(() => parseTopologyBbox('60,10,61,95')).toThrow(
      'bbox вне допустимых границ или пуст',
    );
  });

  it('networks: отсутствие — все, пусто — ни одной, неизвестная — 400', () => {
    expect(parseTopologyNetworks(undefined)).toBeNull();
    expect(parseTopologyNetworks('main,ski')).toEqual(['main', 'ski']);
    expect(parseTopologyNetworks('main, main')).toEqual(['main']);
    expect(parseTopologyNetworks('')).toEqual([]);

    expect(() => parseTopologyNetworks('main,forest')).toThrow(
      'Неизвестная сеть топологии: forest',
    );
  });

  it('types: отсутствие — все, пусто — ни одного, повторы убираются', () => {
    expect(parseTopologyTypeCodes(undefined)).toBeNull();
    expect(parseTopologyTypeCodes('')).toEqual([]);
    expect(parseTopologyTypeCodes('trail, road,trail')).toEqual([
      'trail',
      'road',
    ]);
  });
});

describe('summarizeTopologyGraph', () => {
  it('сводит узлы и рёбра по сетям и типам, сети всегда обе', () => {
    const nodes = [node('1', 'main', 2), node('2', 'main', 1)];
    const edges = [
      edge('11', 'main', TRAIL, 100),
      edge('12', 'main', ROAD, 50.5),
      edge('13', 'main', TRAIL, 20),
    ];

    const summary = summarizeTopologyGraph(nodes, edges);

    expect(summary.nodes).toBe(2);
    expect(summary.edges).toBe(3);
    expect(summary.lengthMeters).toBeCloseTo(170.5);
    expect(summary.networks).toEqual([
      { network: 'main', nodes: 2, edges: 3, lengthMeters: 170.5 },
      { network: 'ski', nodes: 0, edges: 0, lengthMeters: 0 },
    ]);
    expect(summary.types).toHaveLength(2);
    expect(summary.types[0]).toMatchObject({
      type: { code: 'road' },
      edges: 1,
      lengthMeters: 50.5,
    });
    expect(summary.types[1]).toMatchObject({
      type: { code: 'trail' },
      edges: 2,
      lengthMeters: 120,
    });
  });

  it('пустой граф дает нулевую сводку с обеими сетями', () => {
    const summary = summarizeTopologyGraph([], []);
    expect(summary).toEqual({
      nodes: 0,
      edges: 0,
      lengthMeters: 0,
      networks: [
        { network: 'main', nodes: 0, edges: 0, lengthMeters: 0 },
        { network: 'ski', nodes: 0, edges: 0, lengthMeters: 0 },
      ],
      types: [],
    });
  });
});

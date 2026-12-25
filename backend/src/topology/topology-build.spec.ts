import { describe, expect, it } from 'vitest';

import {
  buildTopologyGraph,
  forkAltitudeAtCoordinate,
  topologyNetworkForTypeCode,
  type TopologyGraphDraft,
  type TopologyPoint,
  type TopologyTrackInput,
} from './topology-build';

/**
 * Чистая сборка графа «Троп» (22.12.2026).
 *
 * Проверяем узлы на концах и пересечениях, разделение сетей `main`/`ski`,
 * самопересечения, замкнутую линию и независимость от порядка треков.
 * Допусков 5/10 м здесь нет — это будущая сессия.
 */
function line(
  id: string,
  typeId: string,
  coordinates: TopologyPoint[],
  typeCode = 'trail',
): TopologyTrackInput {
  return { id, typeId, typeCode, lines: [coordinates] };
}

function nodeIndex(
  graph: TopologyGraphDraft,
  coordinate: TopologyPoint,
): number {
  return graph.nodes.findIndex(
    (node) =>
      node.coordinate[0] === coordinate[0] &&
      node.coordinate[1] === coordinate[1],
  );
}

function degree(graph: TopologyGraphDraft, index: number): number {
  return graph.edges.filter(
    (edge) => edge.nodeA === index || edge.nodeB === index,
  ).length;
}

describe('buildTopologyGraph', () => {
  it('пересечение двух линий — общий узел, обе линии разрезаны', () => {
    const graph = buildTopologyGraph([
      line('a', '1', [
        [0, 0],
        [2, 0],
      ]),
      line('b', '1', [
        [1, -1],
        [1, 1],
      ]),
    ]);

    expect(graph.nodes).toHaveLength(5);
    expect(graph.edges).toHaveLength(4);
    const center = nodeIndex(graph, [1, 0]);
    expect(center).toBeGreaterThanOrEqual(0);
    expect(degree(graph, center)).toBe(4);
    expect(graph.edges.every((edge) => edge.typeId === '1')).toBe(true);
  });

  it('совпавший конец двух линий — один узел степени 2', () => {
    const graph = buildTopologyGraph([
      line('a', '1', [
        [0, 0],
        [1, 0],
      ]),
      line('b', '1', [
        [1, 0],
        [2, 0],
      ]),
    ]);

    expect(graph.nodes).toHaveLength(3);
    expect(graph.edges).toHaveLength(2);
    expect(degree(graph, nodeIndex(graph, [1, 0]))).toBe(2);
  });

  it('конец одной линии на середине другой тоже узел', () => {
    const graph = buildTopologyGraph([
      line('a', '1', [
        [0, 0],
        [2, 0],
      ]),
      line('b', '1', [
        [1, 0],
        [1, 1],
      ]),
    ]);

    expect(graph.nodes).toHaveLength(4);
    expect(graph.edges).toHaveLength(3);
    expect(degree(graph, nodeIndex(graph, [1, 0]))).toBe(3);
  });

  it('сети main и ski не делят узлы и не режутся друг о друга', () => {
    const graph = buildTopologyGraph([
      line('main', '1', [
        [0, 0],
        [2, 0],
      ]),
      line(
        'ski',
        '2',
        [
          [1, -1],
          [1, 1],
        ],
        'ski_track',
      ),
    ]);

    expect(graph.nodes).toHaveLength(4);
    expect(graph.edges).toHaveLength(2);
    expect(nodeIndex(graph, [1, 0])).toBe(-1);
    expect(
      graph.edges.filter((edge) => edge.network === 'ski'),
    ).toHaveLength(1);
    expect(
      graph.edges.filter((edge) => edge.network === 'main'),
    ).toHaveLength(1);
  });

  it('самопересечение линии становится узлом', () => {
    const graph = buildTopologyGraph([
      line('a', '1', [
        [0, 0],
        [2, 2],
        [2, 0],
        [0, 2],
      ]),
    ]);

    expect(graph.nodes).toHaveLength(3);
    expect(graph.edges).toHaveLength(3);
    const crossing = nodeIndex(graph, [1, 1]);
    expect(crossing).toBeGreaterThanOrEqual(0);
    // Между двумя проходами через узел лежит петля узла к нему же.
    expect(
      graph.edges.filter(
        (edge) => edge.nodeA === crossing && edge.nodeB === crossing,
      ),
    ).toHaveLength(1);
  });

  it('замкнутая линия — петля от узла к нему же', () => {
    const graph = buildTopologyGraph([
      line('a', '1', [
        [0, 0],
        [1, 0],
        [0, 1],
        [0, 0],
      ]),
    ]);

    expect(graph.nodes).toHaveLength(1);
    expect(graph.edges).toHaveLength(1);
    expect(graph.edges[0]!.nodeA).toBe(graph.edges[0]!.nodeB);
    expect(graph.edges[0]!.coordinates).toEqual([
      [0, 0],
      [1, 0],
      [0, 1],
      [0, 0],
    ]);
  });

  it('компоненты мультилинии с общим концом сшиваются узлом', () => {
    const track: TopologyTrackInput = {
      id: 'm',
      typeId: '1',
      typeCode: 'trail',
      lines: [
        [
          [0, 0],
          [1, 0],
        ],
        [
          [1, 0],
          [2, 0],
        ],
      ],
    };
    const graph = buildTopologyGraph([track]);

    expect(graph.nodes).toHaveLength(3);
    expect(graph.edges).toHaveLength(2);
    expect(degree(graph, nodeIndex(graph, [1, 0]))).toBe(2);
  });

  it('дубль вдоль принятого трека не добавляет узлов и рёбер', () => {
    const base: TopologyTrackInput = {
      id: 'a',
      typeId: '1',
      typeCode: 'trail',
      lines: [
        [
          [0, 0],
          [0.5, 0],
          [1, 0],
        ],
      ],
    };
    const duplicate: TopologyTrackInput = {
      id: 'b',
      typeId: '1',
      typeCode: 'trail',
      lines: [
        [
          [0, 0],
          [0.25, 0],
          [0.75, 0],
          [1, 0],
        ],
      ],
    };

    const graph = buildTopologyGraph([base]);
    expect(buildTopologyGraph([base, duplicate])).toEqual(graph);
    expect(buildTopologyGraph([duplicate, base])).toEqual(graph);
    expect(graph.nodes).toHaveLength(2);
    expect(graph.edges).toHaveLength(1);
    expect(graph.edges[0]!.nodeA).not.toBe(graph.edges[0]!.nodeB);
  });

  it('наложившийся участок игнорируется, а новый сегмент в сторону остаётся', () => {
    const graph = buildTopologyGraph([
      line('base', '1', [
        [0, 0],
        [4, 0],
      ]),
      line('branch', '1', [
        [2, 0],
        [4, 0],
        [4, 2],
      ]),
    ]);

    expect(graph.nodes).toHaveLength(3);
    expect(graph.edges).toHaveLength(2);
    // Точка стыка на середине старого трека не появилась: дубль её не режет.
    expect(nodeIndex(graph, [2, 0])).toBe(-1);
    expect(nodeIndex(graph, [4, 0])).toBeGreaterThanOrEqual(0);
    expect(nodeIndex(graph, [4, 2])).toBeGreaterThanOrEqual(0);
  });

  it('старший трек задаёт тип ребра при полном наложении', () => {
    const older: TopologyTrackInput = {
      id: 'z',
      typeId: '2',
      typeCode: 'trail',
      priority: 1,
      lines: [
        [
          [0, 0],
          [2, 0],
        ],
      ],
    };
    const newer: TopologyTrackInput = {
      id: 'a',
      typeId: '1',
      typeCode: 'trail',
      priority: 2,
      lines: [
        [
          [0, 0],
          [2, 0],
        ],
      ],
    };
    const graph = buildTopologyGraph([newer, older]);
    expect(graph.edges).toHaveLength(1);
    expect(graph.edges[0]!.typeId).toBe('2');
    expect(buildTopologyGraph([older, newer])).toEqual(graph);
  });

  it('порядок треков не меняет итог', () => {
    const tracks = [
      line('a', '1', [
        [0, 0],
        [2, 0],
      ]),
      line('b', '1', [
        [1, -1],
        [1, 1],
      ]),
      line(
        'c',
        '2',
        [
          [0, 2],
          [2, 2],
        ],
        'ski_track',
      ),
    ];

    expect(buildTopologyGraph(tracks)).toEqual(
      buildTopologyGraph([...tracks].reverse()),
    );
  });
});

describe('topologyNetworkForTypeCode', () => {
  it('лыжня — ski, остальные типы — main', () => {
    expect(topologyNetworkForTypeCode('ski_track')).toBe('ski');
    expect(topologyNetworkForTypeCode('trail')).toBe('main');
    expect(topologyNetworkForTypeCode('road')).toBe('main');
    expect(topologyNetworkForTypeCode('trip')).toBe('main');
  });
});

describe('forkAltitudeAtCoordinate', () => {
  const linePoints: TopologyPoint[] = [
    [0, 0],
    [1, 0],
    [2, 0],
  ];

  it('высота совпавшей вершины, включая нулевую', () => {
    const lines = [linePoints];
    expect(
      forkAltitudeAtCoordinate(lines, [[100, 150, 200]], [1, 0]),
    ).toBe(150);
    expect(forkAltitudeAtCoordinate(lines, [[0, 150, 200]], [0, 0])).toBe(0);
  });

  it('внутри отрезка — линейная интерполяция высот концов', () => {
    const lines = [
      [
        [0, 0],
        [2, 0],
      ] as TopologyPoint[],
    ];
    expect(
      forkAltitudeAtCoordinate(lines, [[100, 200]], [1, 0]),
    ).toBe(150);
    expect(
      forkAltitudeAtCoordinate(lines, [[100, 200]], [0.5, 0]),
    ).toBe(125);
  });

  it('пропущенная высота или профиль не дают высоту', () => {
    const lines = [
      [
        [0, 0],
        [2, 0],
      ] as TopologyPoint[],
    ];
    expect(
      forkAltitudeAtCoordinate(lines, [[null, 200]], [1, 0]),
    ).toBeNull();
    expect(
      forkAltitudeAtCoordinate(lines, [[100, null]], [1, 0]),
    ).toBeNull();
    expect(forkAltitudeAtCoordinate(lines, null, [1, 0])).toBeNull();
    expect(
      forkAltitudeAtCoordinate(lines, [[null, 200]], [0, 0]),
    ).toBeNull();
  });

  it('точка вне линии — null', () => {
    const lines = [linePoints];
    expect(
      forkAltitudeAtCoordinate(lines, [[100, 150, 200]], [1, 1]),
    ).toBeNull();
  });

  it('мультилиния: профиль по компонентам, высота из своего', () => {
    const lines: TopologyPoint[][] = [
      [
        [0, 0],
        [1, 0],
      ],
      [
        [5, 5],
        [6, 5],
      ],
    ];
    const profile = [
      [10, 20],
      [300, 400],
    ];
    expect(forkAltitudeAtCoordinate(lines, profile, [5.5, 5])).toBe(350);
  });
});

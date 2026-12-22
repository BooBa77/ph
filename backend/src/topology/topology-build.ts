import type { TopologyNetwork } from './topology.types';

/**
 * Чистая сборка графа «Троп» из принятых треков (22.12.2026).
 *
 * Граф строится только по принятым линейным geo-объектам одной сети:
 * `main` — все не-лыжные типы, `ski` — отдельная лыжная сеть. Сети не
 * делят узлы даже при совпадении координат. Узлы — концы линий и все
 * пересечения/касания линий одной сети; линии режутся в узлах на рёбра.
 * Совпавшие точки и концы сливаются по координате, порядок треков на итог
 * не влияет: результат сортируется по сети, координатам и типу.
 *
 * Это «чистая» сборка без допусков 5/10 м: правило сведения параллельных
 * участков и замыкания через 2×5 м — отдельная будущая сессия. Высоты в
 * топологии не участвуют.
 */

/** Координата GeoJSON: [долгота, широта]. */
export type TopologyPoint = [number, number];

export interface TopologyTrackInput {
  /** id geo-объекта — для отладки; в строки графа не пишется. */
  id: string;
  typeId: string;
  typeCode: string;
  /** Компоненты геометрии: LineString или MultiLineString. */
  lines: TopologyPoint[][];
}

export interface TopologyNodeDraft {
  network: TopologyNetwork;
  coordinate: TopologyPoint;
}

export interface TopologyEdgeDraft {
  network: TopologyNetwork;
  typeId: string;
  /** Индексы в `TopologyGraphDraft.nodes`. */
  nodeA: number;
  nodeB: number;
  coordinates: TopologyPoint[];
}

export interface TopologyGraphDraft {
  nodes: TopologyNodeDraft[];
  edges: TopologyEdgeDraft[];
}

/** Допуск сравнения координат: 1e-9 градуса — меньше миллиметра. */
const COORD_EPS = 1e-9;
/** Допуск параметра на отрезке (доля длины). */
const PARAM_EPS = 1e-9;

/** Тип лыжни; остальные линейные типы относятся к сети `main`. */
const SKI_TYPE_CODE = 'ski_track';

/** Сеть топологии по коду линейного типа. */
export function topologyNetworkForTypeCode(typeCode: string): TopologyNetwork {
  return typeCode === SKI_TYPE_CODE ? 'ski' : 'main';
}

/** Ключ узла: сеть и округлённая до 1e-9 координата. */
export function topologyCoordinateKey(
  network: TopologyNetwork,
  point: TopologyPoint,
): string {
  const quantized = quantizePoint(point);
  return `${network}|${quantized[0]},${quantized[1]}`;
}

interface PreparedLine {
  network: TopologyNetwork;
  typeId: string;
  points: TopologyPoint[];
}

interface SplitPoint {
  segmentIndex: number;
  /** Доля вдоль отрезка, 0..1. */
  t: number;
  nodeIndex: number;
}

interface SegmentItem {
  lineIndex: number;
  segmentIndex: number;
  a: TopologyPoint;
  b: TopologyPoint;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

interface SegmentIntersection {
  point: TopologyPoint;
  tA: number;
  tB: number;
}

/** Округлить координату, чтобы одинаковые вычисленные точки дали один узел. */
function quantizePoint(point: TopologyPoint): TopologyPoint {
  return [
    Math.round(point[0] * 1e9) / 1e9,
    Math.round(point[1] * 1e9) / 1e9,
  ];
}

/** Убрать повторы подряд и слишком короткие (менее двух вершин) линии. */
function normalizeLine(raw: readonly TopologyPoint[]): TopologyPoint[] {
  const points: TopologyPoint[] = [];
  for (const point of raw) {
    const last = points[points.length - 1];
    if (last && samePoint(last, point)) continue;
    points.push(quantizePoint(point));
  }
  return points.length >= 2 ? points : [];
}

function samePoint(a: TopologyPoint, b: TopologyPoint): boolean {
  return (
    Math.abs(a[0] - b[0]) <= COORD_EPS &&
    Math.abs(a[1] - b[1]) <= COORD_EPS
  );
}

/**
 * Собрать граф из принятых линейных треков.
 *
 * Детерминирован: узлы и рёбра возвращаются в отсортированном виде, поэтому
 * порядок подтверждения треков не меняет ни состав, ни порядок строк.
 */
export function buildTopologyGraph(
  tracks: readonly TopologyTrackInput[],
): TopologyGraphDraft {
  const nodes: TopologyNodeDraft[] = [];
  const nodeByKey = new Map<string, number>();

  const registerNode = (
    network: TopologyNetwork,
    rawPoint: TopologyPoint,
  ): number => {
    const point = quantizePoint(rawPoint);
    const key = `${network}|${point[0]},${point[1]}`;
    const existing = nodeByKey.get(key);
    if (existing !== undefined) return existing;

    const index = nodes.length;
    nodes.push({ network, coordinate: point });
    nodeByKey.set(key, index);
    return index;
  };

  const lines: PreparedLine[] = [];
  const linesByNetwork = new Map<TopologyNetwork, number[]>();

  for (const track of tracks) {
    const network = topologyNetworkForTypeCode(track.typeCode);
    for (const rawLine of track.lines) {
      const points = normalizeLine(rawLine);
      if (points.length < 2) continue;
      const lineIndex = lines.length;
      lines.push({ network, typeId: track.typeId, points });
      const indexes = linesByNetwork.get(network) ?? [];
      indexes.push(lineIndex);
      linesByNetwork.set(network, indexes);
    }
  }

  const splits: SplitPoint[][] = lines.map(() => []);

  // Концы каждой линии и каждого компонента мультилинии — узлы.
  for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
    const line = lines[lineIndex]!;
    const first = line.points[0]!;
    const last = line.points[line.points.length - 1]!;
    splits[lineIndex]!.push({
      segmentIndex: 0,
      t: 0,
      nodeIndex: registerNode(line.network, first),
    });
    splits[lineIndex]!.push({
      segmentIndex: line.points.length - 2,
      t: 1,
      nodeIndex: registerNode(line.network, last),
    });
  }

  // Пересечения и касания ищем только внутри одной сети.
  for (const [network, lineIndexes] of linesByNetwork) {
    const segments: SegmentItem[] = [];

    for (const lineIndex of lineIndexes) {
      const line = lines[lineIndex]!;
      for (
        let segmentIndex = 0;
        segmentIndex < line.points.length - 1;
        segmentIndex += 1
      ) {
        const a = line.points[segmentIndex]!;
        const b = line.points[segmentIndex + 1]!;
        segments.push({
          lineIndex,
          segmentIndex,
          a,
          b,
          minX: Math.min(a[0], b[0]),
          maxX: Math.max(a[0], b[0]),
          minY: Math.min(a[1], b[1]),
          maxY: Math.max(a[1], b[1]),
        });
      }
    }

    segments.sort((first, second) => first.minX - second.minX);

    for (let firstIndex = 0; firstIndex < segments.length; firstIndex += 1) {
      const first = segments[firstIndex]!;

      for (
        let secondIndex = firstIndex + 1;
        secondIndex < segments.length;
        secondIndex += 1
      ) {
        const second = segments[secondIndex]!;
        if (second.minX > first.maxX + COORD_EPS) break;
        if (first.lineIndex === second.lineIndex) {
          // Соседние отрезки одной линии делят обычный изгиб, а не узел.
          if (Math.abs(first.segmentIndex - second.segmentIndex) <= 1) {
            continue;
          }
        }
        if (
          first.maxY + COORD_EPS < second.minY ||
          second.maxY + COORD_EPS < first.minY
        ) {
          continue;
        }

        const hits = segmentIntersections(
          first.a,
          first.b,
          second.a,
          second.b,
        );
        for (const hit of hits) {
          const nodeIndex = registerNode(network, hit.point);
          splits[first.lineIndex]!.push({
            segmentIndex: first.segmentIndex,
            t: hit.tA,
            nodeIndex,
          });
          splits[second.lineIndex]!.push({
            segmentIndex: second.segmentIndex,
            t: hit.tB,
            nodeIndex,
          });
        }
      }
    }
  }

  const edges: TopologyEdgeDraft[] = [];
  for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
    const line = lines[lineIndex]!;
    const ordered = sortAndDedupeSplits(splits[lineIndex]!);

    for (let index = 0; index + 1 < ordered.length; index += 1) {
      const from = ordered[index]!;
      const to = ordered[index + 1]!;
      const coordinates = edgeCoordinates(line.points, from, to, nodes);
      if (coordinates.length < 2) continue;
      edges.push({
        network: line.network,
        typeId: line.typeId,
        nodeA: from.nodeIndex,
        nodeB: to.nodeIndex,
        coordinates,
      });
    }
  }

  return canonicalize(nodes, edges);
}

/** Сортировать разрезы линии и схлопнуть повтор одной и той же точки. */
function sortAndDedupeSplits(raw: readonly SplitPoint[]): SplitPoint[] {
  const sorted = [...raw].sort(
    (first, second) =>
      first.segmentIndex - second.segmentIndex || first.t - second.t,
  );
  const result: SplitPoint[] = [];

  for (const candidate of sorted) {
    const previous = result[result.length - 1];
    if (previous && sameLinePosition(previous, candidate)) continue;
    result.push(candidate);
  }
  return result;
}

/**
 * Один ли разрез по положению на линии.
 *
 * Дубли возникают, когда вершина на стыке двух отрезков пришла из пары
 * пересечений с обоими отрезками. Замкнутая линия (конец совпал с
 * началом) при этом не схлопывается: у неё те же координаты, но разные
 * места на линии — это петля.
 */
function sameLinePosition(first: SplitPoint, second: SplitPoint): boolean {
  if (first.segmentIndex === second.segmentIndex) {
    return Math.abs(first.t - second.t) <= PARAM_EPS;
  }
  if (first.segmentIndex + 1 === second.segmentIndex) {
    return first.t >= 1 - PARAM_EPS && second.t <= PARAM_EPS;
  }
  return false;
}

/** Геометрия ребра между двумя разрезами одной линии. */
function edgeCoordinates(
  points: readonly TopologyPoint[],
  from: SplitPoint,
  to: SplitPoint,
  nodes: readonly TopologyNodeDraft[],
): TopologyPoint[] {
  const coordinates: TopologyPoint[] = [nodes[from.nodeIndex]!.coordinate];

  for (
    let pointIndex = from.segmentIndex + 1;
    pointIndex <= to.segmentIndex;
    pointIndex += 1
  ) {
    coordinates.push(points[pointIndex]!);
  }
  coordinates.push(nodes[to.nodeIndex]!.coordinate);

  return dedupeConsecutive(coordinates);
}

function dedupeConsecutive(
  points: readonly TopologyPoint[],
): TopologyPoint[] {
  const result: TopologyPoint[] = [];
  for (const point of points) {
    const previous = result[result.length - 1];
    if (previous && samePoint(previous, point)) continue;
    result.push(point);
  }
  return result;
}

/**
 * Пересечение двух отрезков.
 *
 * Возвращает точки пересечения с параметрами вдоль обоих отрезков. Для
 * коллинеарных (наложенных) отрезков — общие концы, чтобы совпавшие начала
 * и концы стали узлами; сведение параллельных путей на 5 м — позже.
 */
function segmentIntersections(
  a1: TopologyPoint,
  a2: TopologyPoint,
  b1: TopologyPoint,
  b2: TopologyPoint,
): SegmentIntersection[] {
  const rx = a2[0] - a1[0];
  const ry = a2[1] - a1[1];
  const sx = b2[0] - b1[0];
  const sy = b2[1] - b1[1];
  if (rx === 0 && ry === 0) return [];
  if (sx === 0 && sy === 0) return [];

  const qpx = b1[0] - a1[0];
  const qpy = b1[1] - a1[1];
  const denominator = rx * sy - ry * sx;
  const denominatorScale =
    Math.hypot(rx, ry) * Math.hypot(sx, sy);

  if (Math.abs(denominator) > denominatorScale * 1e-12) {
    const t = (qpx * sy - qpy * sx) / denominator;
    const u = (qpx * ry - qpy * rx) / denominator;
    if (
      t < -PARAM_EPS ||
      t > 1 + PARAM_EPS ||
      u < -PARAM_EPS ||
      u > 1 + PARAM_EPS
    ) {
      return [];
    }

    const tClamped = Math.min(1, Math.max(0, t));
    const uClamped = Math.min(1, Math.max(0, u));
    let point: TopologyPoint;
    if (tClamped <= PARAM_EPS) point = [a1[0], a1[1]];
    else if (tClamped >= 1 - PARAM_EPS) point = [a2[0], a2[1]];
    else if (uClamped <= PARAM_EPS) point = [b1[0], b1[1]];
    else if (uClamped >= 1 - PARAM_EPS) point = [b2[0], b2[1]];
    else {
      point = [a1[0] + tClamped * rx, a1[1] + tClamped * ry];
    }
    return [{ point, tA: tClamped, tB: uClamped }];
  }

  // Параллельные: если не на одной прямой — пересечения нет.
  const distanceToLine = Math.abs(qpx * ry - qpy * rx) / Math.hypot(rx, ry);
  if (distanceToLine > COORD_EPS) return [];

  const result: SegmentIntersection[] = [];
  const seen = new Set<string>();
  for (const candidate of [a1, a2, b1, b2]) {
    const tA = pointOnSegmentParam(candidate, a1, a2);
    const tB = pointOnSegmentParam(candidate, b1, b2);
    if (tA === null || tB === null) continue;
    const key = `${Math.round(candidate[0] * 1e9)},${Math.round(candidate[1] * 1e9)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push({ point: candidate, tA, tB });
  }
  return result;
}

/** Параметр точки на отрезке, если она лежит на нём (с малым допуском). */
function pointOnSegmentParam(
  point: TopologyPoint,
  a: TopologyPoint,
  b: TopologyPoint,
): number | null {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const lengthSquared = dx * dx + dy * dy;
  if (lengthSquared === 0) return null;

  const t =
    ((point[0] - a[0]) * dx + (point[1] - a[1]) * dy) / lengthSquared;
  if (t < -PARAM_EPS || t > 1 + PARAM_EPS) return null;

  const clamped = Math.min(1, Math.max(0, t));
  const nearestX = a[0] + clamped * dx;
  const nearestY = a[1] + clamped * dy;
  if (Math.hypot(point[0] - nearestX, point[1] - nearestY) > COORD_EPS) {
    return null;
  }
  return clamped;
}

/** Упорядочить узлы и рёбра, пересчитав ссылки на индексы узлов. */
function canonicalize(
  nodes: readonly TopologyNodeDraft[],
  edges: readonly TopologyEdgeDraft[],
): TopologyGraphDraft {
  const order = nodes
    .map((node, index) => ({ node, index }))
    .sort(
      (first, second) =>
        first.node.network.localeCompare(second.node.network) ||
        first.node.coordinate[0] - second.node.coordinate[0] ||
        first.node.coordinate[1] - second.node.coordinate[1],
    );

  const remap = new Map<number, number>();
  const sortedNodes = order.map((entry, newIndex) => {
    remap.set(entry.index, newIndex);
    return entry.node;
  });

  const sortedEdges = edges
    .map((edge) => ({
      ...edge,
      nodeA: remap.get(edge.nodeA)!,
      nodeB: remap.get(edge.nodeB)!,
    }))
    .sort(
      (first, second) =>
        first.network.localeCompare(second.network) ||
        first.typeId.localeCompare(second.typeId) ||
        first.nodeA - second.nodeA ||
        first.nodeB - second.nodeB ||
        compareCoordinates(first.coordinates, second.coordinates),
    );

  return { nodes: sortedNodes, edges: sortedEdges };
}

function compareCoordinates(
  first: readonly TopologyPoint[],
  second: readonly TopologyPoint[],
): number {
  const length = Math.min(first.length, second.length);
  for (let index = 0; index < length; index += 1) {
    const a = first[index]!;
    const b = second[index]!;
    if (a[0] !== b[0]) return a[0] - b[0];
    if (a[1] !== b[1]) return a[1] - b[1];
  }
  return first.length - second.length;
}

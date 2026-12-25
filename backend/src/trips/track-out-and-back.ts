import type { NakartePoint } from './nakarte-track';
import type { TrackElevation } from './track-elevation';

/**
 * Сворачивание проходов «туда-обратно» (25.12.2026).
 *
 * Заказчик: трек, записанный как A→B→A (или несколькими сегментами
 * A→B + B→A), должен сохраняться одной линией A→B, чтобы и карта, и
 * топология не получали задвоенный путь. Это НЕ правило 5/10 м и НЕ
 * автодетект пересечений/дублей из топологии: сворачиваем только явный
 * повтор того же пути в обратном порядке.
 *
 * Алгоритм:
 *   1. Нормализуем каждый сегмент: выбрасываем вершины с неконечными
 *      координатами и подряд идущие одинаковые точки (высота при этом
 *      остаётся выровненной по оставшимся вершинам).
 *   2. Если сегмент по длине повторяет более ранний сегмент в обратном
 *      порядке, удаляем его целиком (вместе с его высотами).
 *   3. Если вторая половина сегмента по длине повторяет первую в обратном
 *      порядке, обрезаем сегмент до первой половины; точка разворота —
 *      середина по длине дуги. Повторяем, пока есть что обрезать:
 *      A→B→A→B→A сворачивается до A→B.
 *   4. Шаги 2–3 повторяем до устойчивого состояния: удаление сегмента или
 *      обрезка могут открыть новый повтор.
 *
 * Сравнение идёт по длине дуги: обе половины (или два сегмента) делятся
 * на одинаковое число долей длины и соответствующие точки сравниваются по
 * расстоянию на местности. По решению владельца 25.12.2026 совпадающими
 * считаются проходы, у которых **среднее** расстояние между линиями не
 * больше 5 м. Разница длин допускается небольшая: не больше допуска или
 * 2 % длины более длинного сегмента — иначе это уже другой путь, а не
 * повтор.
 *
 * Высоты: функция параллельно ведёт массивы высот и возвращает их в том
 * же виде, что и сегменты (по массиву на сегмент). При обрезке до середины
 * новая вершина получает высоту, линейно снятую с соседних вершин; если
 * хотя бы у одной из них высоты нет, у новой вершины тоже `null` — не
 * выдумываем. Если высоты не переданы, результат их не содержит.
 */

/** Среднее расстояние между линиями, при котором проход считается повтором. */
export const OUT_AND_BACK_TOLERANCE_M = 5;

/** Допустимая разница длин двух проходов одного пути (доля длины). */
export const OUT_AND_BACK_LENGTH_RATIO = 0.02;

/**
 * Минимальная длина сегмента или петли, которую вообще имеет смысл
 * сравнивать: короче 2×5 м — это шум, а не маршрут «туда-обратно».
 */
export const OUT_AND_BACK_MIN_LENGTH_M = 2 * OUT_AND_BACK_TOLERANCE_M;

/** Сколько долей длины берём на каждом проходе при сравнении. */
export const OUT_AND_BACK_SAMPLES = 16;

const EARTH_RADIUS_M = 6_371_000;
const DISTANCE_EPS_M = 1e-6;

export interface OutAndBackResult {
  segments: NakartePoint[][];
  /**
   * Высоты, выровненные по точкам: по массиву на сегмент. `undefined`,
   * если высоты во вход не передавались.
   */
  segmentElevations: TrackElevation[][] | undefined;
}

interface Segment {
  points: NakartePoint[];
  /** Высоты всегда есть внутри (без высот — `null`), наружу отдаём по флагу. */
  heights: TrackElevation[];
}

interface SampledPoint {
  point: NakartePoint;
  elevation: TrackElevation;
}

/** Расстояние между двумя точками WGS 84 по хаверсину, метров. */
export function distanceMeters(
  first: NakartePoint,
  second: NakartePoint,
): number {
  const lat1 = (first.lat * Math.PI) / 180;
  const lat2 = (second.lat * Math.PI) / 180;
  const dLat = ((second.lat - first.lat) * Math.PI) / 180;
  const dLng = ((second.lng - first.lng) * Math.PI) / 180;

  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const clamped = Math.min(1, Math.max(0, a));
  return 2 * EARTH_RADIUS_M * Math.asin(Math.sqrt(clamped));
}

/** Длины от начала сегмента до каждой вершины; `[0]` у одной точки. */
function cumulativeDistances(points: readonly NakartePoint[]): number[] {
  const cumulative: number[] = [0];
  for (let index = 1; index < points.length; index += 1) {
    cumulative.push(
      cumulative[index - 1]! +
        distanceMeters(points[index - 1]!, points[index]!),
    );
  }
  return cumulative;
}

/** Высота в промежуточной точке: только если известны обе крайние. */
function interpolateElevation(
  first: TrackElevation,
  second: TrackElevation,
  t: number,
): TrackElevation {
  if (first === null || second === null) return null;
  return first + (second - first) * t;
}

/**
 * Точка на расстоянии `distance` от начала сегмента по длине дуги.
 *
 * Высота интерполируется только между двумя известными высотами; если
 * хотя бы одной нет — у новой точки `null`.
 */
function pointAtDistance(
  points: readonly NakartePoint[],
  heights: readonly TrackElevation[],
  cumulative: readonly number[],
  distance: number,
): SampledPoint {
  const total = cumulative[cumulative.length - 1] ?? 0;
  if (distance <= 0 || points.length === 1) {
    return {
      point: { ...points[0]! },
      elevation: heights[0] ?? null,
    };
  }
  if (distance >= total) {
    const last = points.length - 1;
    return {
      point: { ...points[last]! },
      elevation: heights[last] ?? null,
    };
  }

  let index = 0;
  while (
    index + 1 < points.length - 1 &&
    cumulative[index + 1]! < distance
  ) {
    index += 1;
  }

  const start = points[index]!;
  const end = points[index + 1]!;
  const startDistance = cumulative[index]!;
  const endDistance = cumulative[index + 1]!;
  const span = endDistance - startDistance;
  const t = span > 0 ? (distance - startDistance) / span : 0;

  return {
    point: {
      lat: start.lat + (end.lat - start.lat) * t,
      lng: start.lng + (end.lng - start.lng) * t,
    },
    elevation: interpolateElevation(
      heights[index] ?? null,
      heights[index + 1] ?? null,
      t,
    ),
  };
}

/** Нормализовать сегмент: только конечные координаты и без повторов подряд. */
function normalizeSegment(
  points: readonly NakartePoint[],
  heights: readonly TrackElevation[],
): Segment {
  const result: Segment = { points: [], heights: [] };
  for (let index = 0; index < points.length; index += 1) {
    const point = points[index]!;
    if (!Number.isFinite(point.lat) || !Number.isFinite(point.lng)) continue;
    const previous = result.points[result.points.length - 1];
    if (previous && previous.lat === point.lat && previous.lng === point.lng) {
      continue;
    }
    result.points.push({ lat: point.lat, lng: point.lng });
    result.heights.push(heights[index] ?? null);
  }
  return result;
}

/**
 * Вторая половина сегмента повторяет первую в обратном порядке?
 *
 * Сравниваем точки на одинаковых долях половины: первая — от начала к
 * середине, вторая — от конца к середине. Так A→B→A даёт пары A/A, B/B.
 */
function halvesMatchReverse(
  segment: Segment,
  cumulative: readonly number[],
): boolean {
  const total = cumulative[cumulative.length - 1] ?? 0;
  const half = total / 2;
  let distanceSum = 0;
  for (let step = 0; step <= OUT_AND_BACK_SAMPLES; step += 1) {
    const fraction = step / OUT_AND_BACK_SAMPLES;
    const first = pointAtDistance(
      segment.points,
      segment.heights,
      cumulative,
      half * fraction,
    );
    const second = pointAtDistance(
      segment.points,
      segment.heights,
      cumulative,
      total - half * fraction,
    );
    distanceSum += distanceMeters(first.point, second.point);
  }
  return (
    distanceSum / (OUT_AND_BACK_SAMPLES + 1) <= OUT_AND_BACK_TOLERANCE_M
  );
}

/**
 * Обрезать сегмент до первой половины по длине, если вторая половина
 * повторяет её в обратном порядке. Иначе вернуть `null`.
 */
function trimHalfIfOutAndBack(segment: Segment): Segment | null {
  if (segment.points.length < 3) return null;

  const cumulative = cumulativeDistances(segment.points);
  const total = cumulative[cumulative.length - 1] ?? 0;
  if (total < OUT_AND_BACK_MIN_LENGTH_M) return null;
  if (!halvesMatchReverse(segment, cumulative)) return null;

  const half = total / 2;
  const points: NakartePoint[] = [];
  const heights: TrackElevation[] = [];

  // Все вершины строго до середины (вершина ровно в середине тоже входит).
  for (let index = 0; index < segment.points.length; index += 1) {
    if (cumulative[index]! > half + DISTANCE_EPS_M) break;
    points.push({ ...segment.points[index]! });
    heights.push(segment.heights[index] ?? null);
  }

  const lastIncluded = cumulative[points.length - 1] ?? 0;
  if (
    half - lastIncluded > DISTANCE_EPS_M &&
    points.length < segment.points.length
  ) {
    const middle = pointAtDistance(
      segment.points,
      segment.heights,
      cumulative,
      half,
    );
    points.push(middle.point);
    heights.push(middle.elevation);
  }

  // Линия должна остаться линией; у середины по построению есть хотя бы
  // начало сегмента, но на всякий случай не отдаём вырожденный результат.
  if (points.length < 2) return null;
  return { points, heights };
}

/** Второй сегмент — почти точный обратный повтор первого? */
function isReverseRepeat(later: Segment, earlier: Segment): boolean {
  if (later.points.length < 2 || earlier.points.length < 2) return false;

  const laterCumulative = cumulativeDistances(later.points);
  const earlierCumulative = cumulativeDistances(earlier.points);
  const laterLength = laterCumulative[laterCumulative.length - 1] ?? 0;
  const earlierLength = earlierCumulative[earlierCumulative.length - 1] ?? 0;

  if (
    laterLength < OUT_AND_BACK_MIN_LENGTH_M ||
    earlierLength < OUT_AND_BACK_MIN_LENGTH_M
  ) {
    return false;
  }

  const lengthTolerance = Math.max(
    OUT_AND_BACK_TOLERANCE_M,
    OUT_AND_BACK_LENGTH_RATIO * Math.max(laterLength, earlierLength),
  );
  if (Math.abs(laterLength - earlierLength) > lengthTolerance) return false;

  let distanceSum = 0;
  for (let step = 0; step <= OUT_AND_BACK_SAMPLES; step += 1) {
    const fraction = step / OUT_AND_BACK_SAMPLES;
    const forward = pointAtDistance(
      earlier.points,
      earlier.heights,
      earlierCumulative,
      earlierLength * fraction,
    );
    const backward = pointAtDistance(
      later.points,
      later.heights,
      laterCumulative,
      laterLength * (1 - fraction),
    );
    distanceSum += distanceMeters(forward.point, backward.point);
  }
  return (
    distanceSum / (OUT_AND_BACK_SAMPLES + 1) <= OUT_AND_BACK_TOLERANCE_M
  );
}

/**
 * Свернуть проходы «туда-обратно» в массиве сегментов линии.
 *
 * Чистая функция: вход не меняется, возвращаются новые массивы. `segments`
 * — сегменты линии (как из GPX/KML/KMZ), `segmentElevations` — параллельные
 * им высоты (можно не передавать). Точки отдельных `<Point>` не входят.
 */
export function collapseOutAndBack(
  segments: ReadonlyArray<ReadonlyArray<NakartePoint>>,
  segmentElevations?: ReadonlyArray<ReadonlyArray<TrackElevation>>,
): OutAndBackResult {
  const withHeights = segmentElevations !== undefined;
  let working: Segment[] = segments.map((points, index) =>
    normalizeSegment(points, segmentElevations?.[index] ?? []),
  );

  let changed = true;
  while (changed) {
    changed = false;

    // Обрезаем собственные петли «туда-обратно» внутри каждого сегмента.
    for (const current of working) {
      for (;;) {
        const trimmed = trimHalfIfOutAndBack(current);
        if (trimmed === null) break;
        current.points = trimmed.points;
        current.heights = trimmed.heights;
        changed = true;
      }
    }

    // Удаляем сегменты, которые повторяют более ранний в обратном порядке.
    const kept: Segment[] = [];
    for (const candidate of working) {
      const duplicate = kept.some((earlier) =>
        isReverseRepeat(candidate, earlier),
      );
      if (duplicate) {
        changed = true;
        continue;
      }
      kept.push(candidate);
    }
    working = kept;
  }

  const resultSegments = working.map((segment) =>
    segment.points.map((point) => ({ ...point })),
  );
  const resultElevations = working.map((segment) => [...segment.heights]);

  return {
    segments: resultSegments,
    segmentElevations: withHeights ? resultElevations : undefined,
  };
}

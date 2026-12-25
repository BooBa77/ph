import type { GeoGeometry } from './geo.types';

/**
 * Доля совпавших точек, начиная с которой трек считается дублем.
 *
 * С 25.12.2026 блокируем только полное совпадение (100%): частичное
 * наложение своих неутверждённых треков — часть схемы «Троп», такие участки
 * сливаются при утверждении и дают направление/ветвь, а не дубль.
 */
export const DUPLICATE_LINE_THRESHOLD = 1;

export type LineGeometry = Extract<
  GeoGeometry,
  { type: 'LineString' | 'MultiLineString' }
>;

export interface OwnLineGeometry {
  id: string;
  name: string;
  geometry: LineGeometry;
}

export interface DuplicateLineMatch {
  id: string;
  name: string;
  /** Доля уникальных точек нового трека, совпавших с этой линией. */
  ratio: number;
  matched: number;
  total: number;
}

/** Все вершины линии в порядке геометрии. */
export function collectLinePoints(geometry: LineGeometry): [number, number][] {
  if (geometry.type === 'LineString') {
    return geometry.coordinates.map(([lon, lat]) => [lon, lat]);
  }
  return geometry.coordinates.flatMap((segment) =>
    segment.map(([lon, lat]) => [lon, lat] as [number, number]),
  );
}

/**
 * Ключ точки для точного сравнения координат.
 *
 * Сравниваем именно числа, а не округлённые значения: заказчик просил
 * считать дублем только точное совпадение точек. Лыжня поверх прошлогодней
 * дороги с другими вершинами под это правило не попадает.
 */
function pointKey(lon: number, lat: number): string {
  return `${lon},${lat}`;
}

/**
 * Найти собственную линию автора, с которой новый трек совпадает на
 * `threshold` и больше (по умолчанию — все уникальные точки, 100%).
 *
 * Сравниваем с каждой линией отдельно, а не со всеми сразу: «все точки
 * одной из его линий». Уникальные точки нового трека считаем один раз —
 * повтор вершины в сегментах не должен раздувать знаменатель.
 */
export function findDuplicateOwnLine(
  newGeometry: LineGeometry,
  ownLines: readonly OwnLineGeometry[],
  threshold = DUPLICATE_LINE_THRESHOLD,
): DuplicateLineMatch | null {
  const newKeys = new Set(
    collectLinePoints(newGeometry).map(([lon, lat]) => pointKey(lon, lat)),
  );
  const total = newKeys.size;
  if (total === 0) return null;

  let best: DuplicateLineMatch | null = null;
  for (const line of ownLines) {
    const existingKeys = new Set(
      collectLinePoints(line.geometry).map(([lon, lat]) =>
        pointKey(lon, lat),
      ),
    );
    let matched = 0;
    for (const key of newKeys) {
      if (existingKeys.has(key)) matched += 1;
    }
    const ratio = matched / total;
    if (ratio >= threshold && (!best || ratio > best.ratio)) {
      best = { id: line.id, name: line.name, ratio, matched, total };
    }
  }
  return best;
}

/** Разобрать геометрию линии из `ST_AsGeoJSON`. */
export function parseLineGeometry(raw: string): LineGeometry | null {
  try {
    const parsed = JSON.parse(raw) as Partial<LineGeometry>;
    if (parsed.type !== 'LineString' && parsed.type !== 'MultiLineString') {
      return null;
    }
    if (!Array.isArray(parsed.coordinates)) return null;
    return parsed as LineGeometry;
  } catch {
    return null;
  }
}

import type { NakartePoint } from './nakarte-track';

/**
 * Геометрия трека похода для PostGIS (18.12.2026, шаг 7, миграция 146).
 *
 * Трек приходит в сервис уже разобранными сегментами (из nakarte или
 * GPX/KML/KMZ). В `trip_tracks.geom` он ложится одним значением:
 * `LineString` — если сегмент один, `MultiLineString` — если их несколько
 * (так GPX и хранит трек с несколькими `<trkseg>`). Координаты в базе —
 * `[долгота, широта]` (порядок GeoJSON), в сегментах — `{ lat, lng }`.
 *
 * Обратное преобразование нужно и «Гостевой» (собрать ссылку карты
 * nakarte), и «Тропам» (отрисовать линию на Leaflet). Строка — это
 * `ST_AsGeoJSON(geom)`, а не сырой WKB: TypeORM-entity геометрию хранит
 * строкой, но наружу отдавать WKB незачем.
 */

export type TripTrackGeoJson =
  | { type: 'LineString'; coordinates: [number, number][] }
  | { type: 'MultiLineString'; coordinates: [number, number][][] };

/** Сегменты → геометрия для `ST_GeomFromGeoJSON`; `null` — линии нет. */
export function segmentsToGeoJson(
  segments: readonly NakartePoint[][],
): TripTrackGeoJson | null {
  const lines = segments
    .map((segment) =>
      segment
        .filter(
          (point) => Number.isFinite(point.lat) && Number.isFinite(point.lng),
        )
        .map((point) => [point.lng, point.lat] as [number, number]),
    )
    .filter((line) => line.length >= 2);

  if (lines.length === 0) return null;

  return lines.length === 1
    ? { type: 'LineString', coordinates: lines[0]! }
    : { type: 'MultiLineString', coordinates: lines };
}

/** `ST_AsGeoJSON(geom)` или готовый GeoJSON → сегменты для карты. */
export function segmentsFromGeoJson(raw: unknown): NakartePoint[][] {
  if (raw === null || raw === undefined || raw === '') return [];

  let parsed: unknown = raw;
  if (typeof raw === 'string') {
    try {
      parsed = JSON.parse(raw);
    } catch {
      return [];
    }
  }

  if (typeof parsed !== 'object' || parsed === null) return [];

  const geometry = parsed as {
    type?: unknown;
    coordinates?: unknown;
  };

  const toPoints = (line: unknown): NakartePoint[] => {
    if (!Array.isArray(line)) return [];

    const points: NakartePoint[] = [];
    for (const pair of line) {
      if (!Array.isArray(pair) || pair.length < 2) continue;
      const lng = Number(pair[0]);
      const lat = Number(pair[1]);
      if (Number.isFinite(lat) && Number.isFinite(lng)) points.push({ lat, lng });
    }
    return points;
  };

  if (geometry.type === 'LineString') {
    const points = toPoints(geometry.coordinates);
    return points.length > 0 ? [points] : [];
  }

  if (geometry.type === 'MultiLineString' && Array.isArray(geometry.coordinates)) {
    return geometry.coordinates
      .map(toPoints)
      .filter((points) => points.length > 0);
  }

  return [];
}

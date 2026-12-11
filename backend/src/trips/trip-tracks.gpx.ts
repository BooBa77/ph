import type { NakartePoint } from './nakarte-track';

/**
 * GPX трека похода (12.12.2026).
 *
 * Заказчик: трек должен храниться у нас, а не только в nakarte.me —
 * «через файл надёжнее, уходит проблема с именами». Поэтому геометрию,
 * прочитанную из ключа nakarte, мы один раз сохраняем своим GPX: из него
 * собирается карта (имя слоя — наше) и его же человек скачивает.
 *
 * Формат пишем сами и поэтому читаем его же простым разбором: полноценный
 * XML-парсер здесь не нужен, а внешняя зависимость ради `<trkpt lat lon>`
 * дороже десятка строк. Чужой GPX мы не разбираем — только свой.
 */

/** Точка в градусах; широта и долгота — как в GPX. */
export interface TrackBbox {
  minLat: number;
  maxLat: number;
  minLng: number;
  maxLng: number;
}

/** Сколько точек максимум уходит в ссылку карты (на все треки). */
export const MAX_MAP_POINTS = 1500;

/** Экранировать текст для XML. */
function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/** Собрать GPX с нашим именем трека. */
export function renderTrackGpx(
  name: string,
  segments: readonly NakartePoint[][],
): string {
  const body = segments
    .filter((segment) => segment.length > 0)
    .map(
      (segment) =>
        `    <trkseg>\n${segment
          .map(
            (point) =>
              `      <trkpt lat="${point.lat.toFixed(7)}" lon="${point.lng.toFixed(7)}"/>`,
          )
          .join('\n')}\n    </trkseg>`,
    )
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="PeakHunter" xmlns="http://www.topografix.com/GPX/1/1">
  <metadata>
    <name>${escapeXml(name)}</name>
  </metadata>
  <trk>
    <name>${escapeXml(name)}</name>
${body}
  </trk>
</gpx>
`;
}

/**
 * Прочитать наш GPX обратно в сегменты.
 *
 * Разбираем только то, что пишем сами: `<trkseg>` и `<trkpt lat="…" lon="…">`.
 * Если файл побит — `[]`, карта соберётся по запасному пути (`nktl`).
 */
export function parseTrackGpx(xml: string): NakartePoint[][] {
  const segments: NakartePoint[][] = [];

  for (const chunk of xml.split(/<trkseg\b[^>]*>/i).slice(1)) {
    const body = chunk.split(/<\/trkseg>/i)[0] ?? '';
    const points: NakartePoint[] = [];
    const pattern = /<trkpt\b[^>]*\blat="([^"]+)"[^>]*\blon="([^"]+)"/gi;

    for (const match of body.matchAll(pattern)) {
      const lat = Number(match[1]);
      const lng = Number(match[2]);
      if (Number.isFinite(lat) && Number.isFinite(lng)) points.push({ lat, lng });
    }

    if (points.length > 0) segments.push(points);
  }

  return segments;
}

/** Границы по всем точкам; `null` — точек нет. */
export function trackBbox(
  segments: readonly NakartePoint[][],
): TrackBbox | null {
  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLng = Infinity;
  let maxLng = -Infinity;
  let count = 0;

  for (const segment of segments) {
    for (const point of segment) {
      minLat = Math.min(minLat, point.lat);
      maxLat = Math.max(maxLat, point.lat);
      minLng = Math.min(minLng, point.lng);
      maxLng = Math.max(maxLng, point.lng);
      count += 1;
    }
  }

  if (count === 0) return null;

  return { minLat, maxLat, minLng, maxLng };
}

/** Сколько всего точек. */
export function countPoints(segments: readonly NakartePoint[][]): number {
  return segments.reduce((sum, segment) => sum + segment.length, 0);
}

/**
 * Проредить геометрию до `maxPoints` на все треки.
 *
 * Ссылка nakarte — это fragment URL: 464 точки дают ~12 КБ, а многодневный
 * трек — сотни килобайт. Для мини-карты такая детализация не нужна, поэтому
 * оставляем каждую N-ю точку (первую и последнюю — всегда). Форму трека это
 * сохраняет, а ссылка остаётся в разумных пределах.
 */
export function simplifySegments(
  segments: readonly NakartePoint[][],
  maxPoints: number = MAX_MAP_POINTS,
): NakartePoint[][] {
  const total = countPoints(segments);
  if (total <= maxPoints) {
    return segments.map((segment) => [...segment]);
  }

  const stride = Math.ceil(total / maxPoints);
  const result: NakartePoint[][] = [];
  let index = 0;

  for (const segment of segments) {
    const points: NakartePoint[] = [];

    for (let i = 0; i < segment.length; i += 1) {
      const keep = index % stride === 0 || i === segment.length - 1;
      if (keep) points.push(segment[i]!);
      index += 1;
    }

    if (points.length > 0) result.push(points);
  }

  return result;
}

/**
 * Положение карты `зум/широта/долгота`, при котором видны все точки.
 *
 * Nakarte принимает только `m` (центр и целый зум), рамку целиком он не
 * понимает. Поэтому считаем центр и подбираем зум под условное окно
 * 1000×420: на телефоне карта окажется чуть крупнее, на десктопе — чуть
 * мельче, но треки видны в обоих случаях.
 */
export function fitMapPosition(
  bbox: TrackBbox,
  width = 1000,
  height = 420,
): string {
  const centerLat = (bbox.minLat + bbox.maxLat) / 2;
  const centerLng = (bbox.minLng + bbox.maxLng) / 2;

  const latSpan = bbox.maxLat - bbox.minLat;
  const lngSpan = bbox.maxLng - bbox.minLng;

  // Одна точка или крошечный трек: масштаб «город».
  if (lngSpan < 1e-6 && latSpan < 1e-6) {
    return `13/${centerLat.toFixed(5)}/${centerLng.toFixed(5)}`;
  }

  const world = 256;
  const mercatorY = (lat: number): number => {
    const sin = Math.sin((lat * Math.PI) / 180);
    return 0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI);
  };

  const spanX = (Math.max(lngSpan, 1e-9) / 360) * world;
  const spanY =
    Math.max(
      Math.abs(mercatorY(bbox.maxLat) - mercatorY(bbox.minLat)),
      1e-9,
    ) * world;

  const zoom = Math.floor(
    Math.log2(Math.min((width * 0.85) / spanX, (height * 0.85) / spanY)),
  );

  return `${Math.max(2, Math.min(16, zoom))}/${centerLat.toFixed(5)}/${centerLng.toFixed(5)}`;
}

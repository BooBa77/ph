import type { NakartePoint } from './nakarte-track';
import {
  parseTrackElevation,
  type TrackElevation,
} from './track-elevation';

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
 * понимает. Размеры — под миникарту (`h-64`/`h-96` и колонка контента):
 * 720×384. Заказчик 12.12.2026: «в полном окне красиво, а во фрейме
 * обрезано» — поэтому считаем именно под фрейм, а не под полный экран;
 * небольшой запас уже заложен коэффициентом 0.85.
 */
export function fitMapPosition(
  bbox: TrackBbox,
  width = 720,
  height = 384,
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

  /**
   * Минус два шага (12.12.2026, замечание владельца): правую часть фрейма
   * занимает панель треков nakarte, поэтому «идеальная» рамка по 720 px
   * обрезает линии. Два шага отдаления дают корректную картинку именно
   * в миникарте (для треков заказчика: `14` из старой ссылки → `12`).
   */
  return `${Math.max(2, Math.min(16, zoom - 2))}/${centerLat.toFixed(5)}/${centerLng.toFixed(5)}`;
}

/** Сегмент загруженного GPX: точки и высоты вершин параллельно им. */
export interface ParsedGpxSegment {
  points: NakartePoint[];
  elevations: TrackElevation[];
}

/**
 * Разобрать загруженный GPX (22.12.2026 — вместе с высотами).
 *
 * В отличие от `parseTrackGpx`, файл приходит от человека: атрибуты могут
 * стоять в любом порядке, кавычки — одинарные или двойные, пространства
 * имён — свои. Берём только `<trkpt lat="…" lon="…">`; если сегментов нет,
 * весь файл считается одним сегментом. Никакого XML-парсера и внешних
 * сущностей: только атрибуты точек, поэтому XXE и «бомбы» сюда не пролезут.
 *
 * Высота — из `<ele>` внутри того же `<trkpt>`; её отсутствие или
 * нечисловое значение даёт `null` для этой вершины. Отбор точек и сегментов
 * прежний, поэтому `parseUploadedGpx` (GPX походов и маршрутов) возвращает
 * ровно то же, что и раньше, только без высот.
 */
export function parseUploadedGpxWithElevations(
  xml: string,
): ParsedGpxSegment[] {
  const segments: ParsedGpxSegment[] = [];
  const chunks = /<trkseg\b/i.test(xml)
    ? xml.split(/<trkseg\b[^>]*>/i).slice(1).map((chunk) => chunk.split(/<\/trkseg>/i)[0] ?? '')
    : [xml];

  for (const chunk of chunks) {
    const points: NakartePoint[] = [];
    const elevations: TrackElevation[] = [];
    const matches = [...chunk.matchAll(/<trkpt\b([^>]*)>/gi)];

    for (let index = 0; index < matches.length; index += 1) {
      const match = matches[index]!;
      const attributes = match[1] ?? '';
      const lat = readAttribute(attributes, 'lat');
      const lng = readAttribute(attributes, 'lon');

      if (lat === null || lng === null) continue;
      if (Math.abs(lat) > 90 || Math.abs(lng) > 180) continue;

      points.push({ lat, lng });
      elevations.push(
        readTrkptElevation(chunk, match, matches[index + 1]),
      );
    }

    if (points.length > 0) segments.push({ points, elevations });
  }

  return segments;
}

/** Прочитать GPX без высот — прежний вид для походов и маршрутов. */
export function parseUploadedGpx(xml: string): NakartePoint[][] {
  return parseUploadedGpxWithElevations(xml).map((segment) => segment.points);
}

/**
 * Высота точки `<trkpt>` из его тела.
 *
 * Самозакрывающийся `<trkpt …/>` высоты не содержит. Иначе тело — от конца
 * открывающего тега до следующего `<trkpt>` (или конца сегмента, если
 * закрывающий тег потерян, как допускал прежний разбор).
 */
function readTrkptElevation(
  chunk: string,
  match: RegExpMatchArray,
  next: RegExpMatchArray | undefined,
): TrackElevation {
  const attributes = match[1] ?? '';
  if (/\/\s*$/.test(attributes)) return null;

  const start = (match.index ?? 0) + match[0].length;
  const end = next?.index ?? chunk.length;
  const body = chunk.slice(start, end);
  const close = body.search(/<\/trkpt>/i);
  const element = close >= 0 ? body.slice(0, close) : body;
  const ele = /<ele\b[^>]*>([\s\S]*?)<\/ele>/i.exec(element);

  return parseTrackElevation(ele?.[1]);
}

/** Число из атрибута тега: `lat="51.5"`, `lon='103.6'` или `lat=51.5`. */
function readAttribute(attributes: string, name: string): number | null {
  const pattern = new RegExp(
    `\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`,
    'i',
  );
  const match = pattern.exec(attributes);
  if (match === null) return null;

  const value = Number(match[1] ?? match[2] ?? match[3]);
  return Number.isFinite(value) ? value : null;
}

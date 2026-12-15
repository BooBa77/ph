import type { GeoGeometry } from './geo.types';

/**
 * Сборка GPX гео-объектов (15.12.2026).
 *
 * Заказчик: экспорт — один `.gpx` с объектами текущего bbox и фильтров.
 * Точка — отдельный `<wpt>`, каждая линия — отдельный `<trk>` со своими
 * `<trkseg>/<trkpt>`. Линии не склеиваются в одну: иначе на карте
 * получается «паутина» между несвязанными маршрутами. Один объект = один
 * элемент.
 *
 * XML пишем сами, с экранированием текста: полноценный парсер здесь не
 * нужен, а внешняя зависимость ради десятка строк — лишняя.
 */
export interface GeoGpxObject {
  name: string;
  description: string | null;
  typeName: string;
  geometry: GeoGeometry;
}

/** Экранировать текст для XML. */
function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/** Координата в градусах с той же точностью, что у треков походов. */
function coord(value: number): string {
  return value.toFixed(7);
}

/** Необязательный `<desc>`: пустое описание не пишем. */
function descXml(description: string | null): string {
  if (description === null || description.trim() === '') return '';
  return `    <desc>${escapeXml(description)}</desc>\n`;
}

/**
 * Сегменты линии из GeoJSON. Для `LineString` — один сегмент, для
 * `MultiLineString` — несколько, но всё равно в одном `<trk>`.
 */
function lineSegments(geometry: GeoGeometry): [number, number][][] {
  if (geometry.type === 'LineString') return [geometry.coordinates];
  if (geometry.type === 'MultiLineString') return geometry.coordinates;
  return [];
}

/** Собрать один GPX на переданные объекты. */
export function renderGeoGpx(objects: readonly GeoGpxObject[]): string {
  const parts: string[] = [];

  for (const object of objects) {
    if (object.geometry.type === 'Point') {
      const [lon, lat] = object.geometry.coordinates;
      parts.push(
        `  <wpt lat="${coord(lat)}" lon="${coord(lon)}">\n` +
          `    <name>${escapeXml(object.name)}</name>\n` +
          descXml(object.description) +
          `    <type>${escapeXml(object.typeName)}</type>\n` +
          `  </wpt>`,
      );
      continue;
    }

    const segments = lineSegments(object.geometry)
      .filter((segment) => segment.length > 0)
      .map(
        (segment) =>
          `    <trkseg>\n${segment
            .map(([lon, lat]) => {
              return `      <trkpt lat="${coord(lat)}" lon="${coord(lon)}"/>`;
            })
            .join('\n')}\n    </trkseg>`,
      );

    // Линия без точек не должна превращаться в пустой trk: объект один,
    // но пустой элемент в файле только запутает просмотрщик.
    if (segments.length === 0) continue;

    parts.push(
      `  <trk>\n` +
        `    <name>${escapeXml(object.name)}</name>\n` +
        descXml(object.description) +
        `    <type>${escapeXml(object.typeName)}</type>\n` +
        `${segments.join('\n')}\n` +
        `  </trk>`,
    );
  }

  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="PeakHunter" xmlns="http://www.topografix.com/GPX/1/1">
  <metadata>
    <name>PeakHunter — Треки и маршруты</name>
    <desc>Объектов: ${objects.length}</desc>
  </metadata>
${parts.join('\n')}${parts.length > 0 ? '\n' : ''}</gpx>
`;
}

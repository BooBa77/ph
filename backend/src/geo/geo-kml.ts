import type { GeoGeometry } from './geo.types';

/**
 * Сборка KML гео-объектов (16.12.2026; настоящий KMZ — 18.12.2026).
 *
 * Экспорт «с фото» кладёт фото точечных объектов в `<description>`. В
 * обычном KML это data-URI, а для KMZ — отдельные файлы в архиве
 * (`files/...`), на которые описание ссылается относительным путём.
 * Фото треков (линий) не выгружаются — решение заказчика, сохранено.
 * Линии, как и в GPX, не склеиваются: одна линия — один `<Placemark>`.
 *
 * KML — XML, поэтому текст и HTML описания экранируются; формат
 * координат — `lon,lat` через пробел, как требует OGC KML 2.2.
 */
export interface GeoKmlPhoto {
  mime: string;
  data: Buffer;
}

export interface GeoKmlObject {
  name: string;
  description: string | null;
  typeName: string;
  geometry: GeoGeometry;
  /** Фото только у точек; у линий пусто. */
  photos: GeoKmlPhoto[];
}

export interface GeoKmlFile {
  /** Имя внутри KMZ (относительный путь, например `files/photo-0-0.webp`). */
  name: string;
  data: Buffer;
}

export interface GeoKmlBundle {
  kml: string;
  files: GeoKmlFile[];
}

export type GeoKmlPhotoMode = 'data-uri' | 'files';

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function coord(value: number): string {
  return value.toFixed(7);
}

function pointCoordinates(geometry: GeoGeometry): string {
  if (geometry.type !== 'Point') return '';
  const [lon, lat] = geometry.coordinates;
  return `${coord(lon)},${coord(lat)}`;
}

function lineCoordinates(geometry: GeoGeometry): string[] {
  if (geometry.type === 'LineString') {
    return [geometry.coordinates.map(([lon, lat]) => `${coord(lon)},${coord(lat)}`).join(' ')];
  }
  if (geometry.type === 'MultiLineString') {
    return geometry.coordinates.map((segment) =>
      segment.map(([lon, lat]) => `${coord(lon)},${coord(lat)}`).join(' '),
    );
  }
  return [];
}

function photoExtension(mime: string): string {
  if (mime === 'image/jpeg') return 'jpg';
  if (mime === 'image/png') return 'png';
  return 'webp';
}

function descriptionHtml(
  object: GeoKmlObject,
  mode: GeoKmlPhotoMode,
  objectIndex: number,
  files: GeoKmlFile[],
): string {
  const parts: string[] = [];
  if (object.description !== null && object.description.trim() !== '') {
    parts.push(`<p>${escapeXml(object.description)}</p>`);
  }
  // Фото — только у точек: фото треков (линий) в экспорт не попадают.
  const photos = object.geometry.type === 'Point' ? object.photos : [];
  photos.forEach((photo, photoIndex) => {
    if (mode === 'files') {
      const name = `files/photo-${objectIndex}-${photoIndex}.${photoExtension(photo.mime)}`;
      files.push({ name, data: photo.data });
      parts.push(`<p><img src="${escapeXml(name)}" /></p>`);
      return;
    }
    const dataUri = `data:${photo.mime};base64,${photo.data.toString('base64')}`;
    parts.push(`<p><img src="${dataUri}" /></p>`);
  });
  return parts.join('');
}

/** Собрать KML и (в режиме `files`) файлы для настоящего KMZ. */
export function buildGeoKml(
  objects: readonly GeoKmlObject[],
  mode: GeoKmlPhotoMode = 'data-uri',
): GeoKmlBundle {
  const parts: string[] = [];
  const files: GeoKmlFile[] = [];

  objects.forEach((object, objectIndex) => {
    if (object.geometry.type === 'Point') {
      const html = descriptionHtml(object, mode, objectIndex, files);
      parts.push(
        `  <Placemark>\n` +
          `    <name>${escapeXml(object.name)}</name>\n` +
          (html !== '' ? `    <description>${escapeXml(html)}</description>\n` : '') +
          `    <ExtendedData><Data name="type"><value>${escapeXml(object.typeName)}</value></Data></ExtendedData>\n` +
          `    <Point><coordinates>${pointCoordinates(object.geometry)}</coordinates></Point>\n` +
          `  </Placemark>`,
      );
      return;
    }

    const segments = lineCoordinates(object.geometry).filter((segment) => segment !== '');
    if (segments.length === 0) return;

    const geometryXml =
      segments.length === 1
        ? `    <LineString><coordinates>${segments[0]}</coordinates></LineString>\n`
        : `    <MultiGeometry>\n${segments
            .map(
              (segment) =>
                `      <LineString><coordinates>${segment}</coordinates></LineString>`,
            )
            .join('\n')}\n    </MultiGeometry>\n`;
    const html = descriptionHtml(object, mode, objectIndex, files);
    parts.push(
      `  <Placemark>\n` +
        `    <name>${escapeXml(object.name)}</name>\n` +
        (html !== '' ? `    <description>${escapeXml(html)}</description>\n` : '') +
        `    <ExtendedData><Data name="type"><value>${escapeXml(object.typeName)}</value></Data></ExtendedData>\n` +
        geometryXml +
        `  </Placemark>`,
    );
  });

  return {
    kml: `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
  <Document>
    <name>PeakHunter — Тропы</name>
    <description>Объектов: ${objects.length}</description>
${parts.join('\n')}${parts.length > 0 ? '\n' : ''}  </Document>
</kml>
`,
    files,
  };
}

/** Собрать один KML на переданные объекты (по умолчанию с data-URI фото). */
export function renderGeoKml(
  objects: readonly GeoKmlObject[],
  mode: GeoKmlPhotoMode = 'data-uri',
): string {
  return buildGeoKml(objects, mode).kml;
}

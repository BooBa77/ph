import { describe, expect, it } from 'vitest';

import {
  buildZip,
  parseKml,
  parseTrackFile,
  readZipEntries,
} from './track-file';

/**
 * Чтение GPX/KML/KMZ (16.12.2026).
 *
 * Проверяем то, что не видно с первого взгляда: KML даёт сегменты линий,
 * KMZ распаковывает doc.kml и достаёт фото по ссылкам description/lc:attachment,
 * опасные пути ZIP отбрасываются, а чужой файл даёт понятную ошибку.
 */
const KML = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
  <Document>
    <Placemark>
      <name>Точка</name>
      <description><![CDATA[<img src="files/photo.jpg" />]]></description>
      <ExtendedData xmlns:lc="http://www.locusmap.eu">
        <lc:attachment>files/photo.jpg</lc:attachment>
      </ExtendedData>
      <Point><coordinates>104.2,52.2,465</coordinates></Point>
    </Placemark>
    <Placemark>
      <name>Линия</name>
      <LineString>
        <coordinates>
          104.1,52.1,0 104.2,52.2,0 104.3,52.3,0
        </coordinates>
      </LineString>
    </Placemark>
  </Document>
</kml>`;

const JPEG = Buffer.concat([
  Buffer.from([0xff, 0xd8, 0xff, 0xe0]),
  Buffer.alloc(32, 1),
]);

describe('track-file', () => {
  it('KML: линии становятся сегментами, точки — отдельно', () => {
    const parsed = parseKml(KML);
    expect(parsed.segments).toHaveLength(1);
    expect(parsed.segments[0]).toHaveLength(3);
    expect(parsed.segments[0]![0]).toEqual({ lat: 52.1, lng: 104.1 });
    expect(parsed.segmentElevations).toEqual([[0, 0, 0]]);
    expect(parsed.points).toEqual([{ lat: 52.2, lng: 104.2 }]);
    expect(parsed.pointElevations).toEqual([465]);

    const file = parseTrackFile(Buffer.from(KML), 'track.kml');
    expect(file.format).toBe('kml');
    expect(file.segments[0]).toHaveLength(3);
    expect(file.segmentElevations).toEqual([[0, 0, 0]]);
    expect(file.points).toEqual([{ lat: 52.2, lng: 104.2 }]);
    expect(file.pointElevations).toEqual([465]);
    expect(file.photos).toEqual([]);
  });

  it('KMZ: распаковывает doc.kml и достаёт фото из description и lc:attachment', () => {
    const kmz = buildZip([
      { name: 'doc.kml', data: Buffer.from(KML, 'utf8') },
      { name: 'files/photo.jpg', data: JPEG },
    ]);

    const parsed = parseTrackFile(kmz, 'test3.kmz');
    expect(parsed.format).toBe('kmz');
    expect(parsed.segments).toHaveLength(1);
    expect(parsed.photos).toHaveLength(1);
    expect(parsed.photos[0]).toMatchObject({
      name: 'photo.jpg',
      path: 'files/photo.jpg',
    });
    expect(parsed.photos[0]!.data.equals(JPEG)).toBe(true);
  });

  it('KMZ: не-картинки и опасные пути не попадают в фото', () => {
    const kml = KML.replace('files/photo.jpg', '../evil.jpg').replace(
      'files/photo.jpg',
      '../evil.jpg',
    );
    const kmz = buildZip([
      { name: 'doc.kml', data: Buffer.from(kml, 'utf8') },
      { name: '../evil.jpg', data: JPEG },
    ]);
    const entries = readZipEntries(kmz);
    expect(entries.some((entry) => entry.name.includes('..'))).toBe(false);

    const parsed = parseTrackFile(kmz, 'bad.kmz');
    expect(parsed.photos).toEqual([]);
  });

  it('KML без линии и без двух точек не даёт трек', () => {
    const kml = `<kml><Placemark><Point><coordinates>104,52</coordinates></Point></Placemark></kml>`;
    const parsed = parseTrackFile(Buffer.from(kml), 'one.kml');
    expect(parsed.segments).toEqual([]);
  });

  it('чужой файл — понятная ошибка про GPX/KMZ', () => {
    expect(() => parseTrackFile(Buffer.from('hello'), 'file.txt')).toThrow(
      'нужен файл GPX или KMZ',
    );
    expect(() => parseTrackFile(Buffer.alloc(0), 'empty.gpx')).toThrow(
      'Файл трека пустой',
    );
  });

  it('GPX читается как раньше', () => {
    const gpx = `<gpx><trk><trkseg><trkpt lat="52" lon="104"/><trkpt lat="52.1" lon="104.1"/></trkseg></trk></gpx>`;
    const parsed = parseTrackFile(Buffer.from(gpx), 'track.gpx');
    expect(parsed.format).toBe('gpx');
    expect(parsed.segments[0]).toHaveLength(2);
    expect(parsed.segmentElevations).toEqual([[null, null]]);
  });

  it('KML и GPX: пропущенные высоты остаются null на своих вершинах', () => {
    const kml = `<kml><Document><Placemark><LineString><coordinates>
      60.1,10.1,100 60.2,10.2 60.3,10.3,
    </coordinates></LineString></Placemark></Document></kml>`;
    const kmlFile = parseTrackFile(Buffer.from(kml), 'scale.kml');
    expect(kmlFile.segmentElevations).toEqual([[100, null, null]]);

    const gpx = `<gpx><trk><trkseg>
      <trkpt lat="51.5" lon="103.6"><ele>500</ele></trkpt>
      <trkpt lat="51.51" lon="103.61"/>
      <trkpt lat="51.52" lon="103.62"><ele> </ele></trkpt>
      <trkpt lat="51.53" lon="103.63"><ele>abc</ele></trkpt>
      <trkpt lat="51.54" lon="103.64"><ele>-12.5</ele></trkpt>
    </trkseg></trk></gpx>`;
    const gpxFile = parseTrackFile(Buffer.from(gpx), 'scale.gpx');
    expect(gpxFile.segmentElevations).toEqual([
      [500, null, null, null, -12.5],
    ]);
  });

  it('KML с несколькими линиями: у каждой линии свой массив высот', () => {
    const kml = `<kml><Document>
      <Placemark><LineString><coordinates>60.1,10.1,10 60.2,10.2,20</coordinates></LineString></Placemark>
      <Placemark><LineString><coordinates>61.1,11.1 61.2,11.2,30</coordinates></LineString></Placemark>
    </Document></kml>`;
    const file = parseTrackFile(Buffer.from(kml), 'multi.kml');
    expect(file.segments).toHaveLength(2);
    expect(file.segmentElevations).toEqual([
      [10, 20],
      [null, 30],
    ]);
  });

  it('KML и GPX без высот: все вершины null, высот нет', () => {
    const kml = `<kml><Placemark><LineString><coordinates>60.1,10.1 60.2,10.2</coordinates></LineString></Placemark></kml>`;
    const kmlFile = parseTrackFile(Buffer.from(kml), 'flat.kml');
    expect(kmlFile.segmentElevations).toEqual([[null, null]]);

    const gpx = `<gpx><trk><trkseg><trkpt lat="52" lon="104"/><trkpt lat="52.1" lon="104.1"/></trkseg></trk></gpx>`;
    const gpxFile = parseTrackFile(Buffer.from(gpx), 'flat.gpx');
    expect(gpxFile.segmentElevations).toEqual([[null, null]]);
  });
});

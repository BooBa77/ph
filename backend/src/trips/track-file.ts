import { deflateRawSync, inflateRawSync } from 'node:zlib';

import type { NakartePoint } from './nakarte-track';
import {
  parseTrackElevation,
  type TrackElevation,
} from './track-elevation';
import { parseUploadedGpxWithElevations } from './trip-tracks.gpx';

/**
 * Чтение трека из GPX, KML и KMZ (16.12.2026).
 *
 * Заказчик: трек должен читаться не только из `.gpx`, но и из `.kml` и
 * `.kmz` — везде, где сейчас загружается трек (раздел «Тропы» и треки
 * похода). Внешних библиотек ради ZIP в бэкенде нет, поэтому здесь свой
 * минимальный разбор ZIP (только central directory, методы store/deflate)
 * и сборка ZIP для послойного экспорта.
 *
 * Безопасность: файл приходит от пользователя, поэтому ограничиваем число
 * записей, размер каждой записи и всего распакованного архива, проверяем
 * «коэффициент сжатия» (zip-bomb) и берём из KMZ только картинки с
 * известной сигнатурой. Пути с `..` и абсолютные пути игнорируются.
 * Чужие XML-сущности не разворачиваем: KML разбирается регулярными
 * выражениями по тегам геометрии, без XML-парсера.
 */

/** Пределы распаковки KMZ. */
export const MAX_ZIP_ENTRIES = 200;
export const MAX_ZIP_ENTRY_BYTES = 20 * 1024 * 1024;
export const MAX_ZIP_TOTAL_BYTES = 80 * 1024 * 1024;
export const MAX_ZIP_RATIO = 200;
/** Сколько фото из KMZ вообще рассматриваем. */
export const MAX_KMZ_PHOTOS = 20;

const IMAGE_EXTENSION = /\.(jpe?g|png|webp)$/i;

export interface TrackFilePhoto {
  /** Имя файла внутри KMZ (для выбора в форме). */
  name: string;
  /** Путь внутри архива (нормализованный). */
  path: string;
  data: Buffer;
}

export interface ParsedTrackFile {
  segments: NakartePoint[][];
  /**
   * Высоты вершин сегментов — параллельно `segments` (22.12.2026).
   * Пропущенная высота — `null`; пустой массив, если сегментов нет.
   */
  segmentElevations: TrackElevation[][];
  /** Отдельные точки `<Point>` — для импорта точки в «Тропы» (18.12.2026). */
  points: NakartePoint[];
  /** Высоты точек — параллельно `points`. */
  pointElevations: TrackElevation[];
  photos: TrackFilePhoto[];
  format: 'gpx' | 'kml' | 'kmz';
}

interface ZipEntry {
  name: string;
  data: Buffer;
}

/** Путь записи безопасен: относительный, без `..` и обратных слэшей. */
function normalizeEntryName(raw: string): string | null {
  const name = raw.replace(/\\/g, '/').replace(/^\/+/, '').replace(/^\.\//, '');
  if (name === '' || name.includes('\0')) return null;
  if (name.split('/').some((part) => part === '..' || part === '.')) return null;
  return name;
}

/** Найти конец центрального каталога (EOCD) с конца файла. */
function findEndOfCentralDirectory(buffer: Buffer): number {
  const min = Math.max(0, buffer.length - 65557);
  for (let i = buffer.length - 22; i >= min; i -= 1) {
    if (buffer.readUInt32LE(i) === 0x06054b50) return i;
  }
  return -1;
}

/**
 * Прочитать ZIP-архив в память с ограничениями.
 *
 * Поддержаны только store (0) и deflate (8): этого достаточно для KMZ
 * (Locus/Google) и для наших же ZIP-пакетов экспорта.
 */
export function readZipEntries(buffer: Buffer): ZipEntry[] {
  if (buffer.length < 22) throw new Error('Архив повреждён: файл слишком маленький');
  const eocd = findEndOfCentralDirectory(buffer);
  if (eocd < 0) throw new Error('Архив повреждён: не найден конец ZIP');

  const totalEntries = buffer.readUInt16LE(eocd + 10);
  const directorySize = buffer.readUInt32LE(eocd + 12);
  const directoryOffset = buffer.readUInt32LE(eocd + 16);
  if (totalEntries === 0) return [];
  if (totalEntries > MAX_ZIP_ENTRIES) {
    throw new Error(`В архиве слишком много файлов: больше ${MAX_ZIP_ENTRIES}`);
  }
  if (directoryOffset + directorySize > buffer.length) {
    throw new Error('Архив повреждён: центральный каталог за пределами файла');
  }

  const entries: ZipEntry[] = [];
  let offset = directoryOffset;
  let totalUncompressed = 0;

  for (let index = 0; index < totalEntries; index += 1) {
    if (offset + 46 > buffer.length) throw new Error('Архив повреждён: каталог обрезан');
    if (buffer.readUInt32LE(offset) !== 0x02014b50) {
      throw new Error('Архив повреждён: запись каталога не найдена');
    }

    const flags = buffer.readUInt16LE(offset + 8);
    const method = buffer.readUInt16LE(offset + 10);
    const compressedSize = buffer.readUInt32LE(offset + 20);
    const uncompressedSize = buffer.readUInt32LE(offset + 24);
    const nameLength = buffer.readUInt16LE(offset + 28);
    const extraLength = buffer.readUInt16LE(offset + 30);
    const commentLength = buffer.readUInt16LE(offset + 32);
    const localOffset = buffer.readUInt32LE(offset + 42);

    const nameStart = offset + 46;
    const nameEnd = nameStart + nameLength;
    if (nameEnd > buffer.length) throw new Error('Архив повреждён: имя файла обрезано');
    const rawName = buffer.subarray(nameStart, nameEnd).toString('utf8');
    offset = nameEnd + extraLength + commentLength;

    if ((flags & 0x1) !== 0) throw new Error('Зашифрованные файлы в архиве не поддерживаются');

    const normalized = normalizeEntryName(rawName);
    if (normalized === null) continue;

    if (uncompressedSize > MAX_ZIP_ENTRY_BYTES) {
      throw new Error(`Файл «${normalized}» в архиве слишком большой`);
    }
    if (compressedSize > MAX_ZIP_ENTRY_BYTES) {
      throw new Error(`Файл «${normalized}» в архиве слишком большой`);
    }
    totalUncompressed += uncompressedSize;
    if (totalUncompressed > MAX_ZIP_TOTAL_BYTES) {
      throw new Error('Архив распаковывается в слишком большой объём');
    }
    if (uncompressedSize > 1024 * 1024 && uncompressedSize > compressedSize * MAX_ZIP_RATIO) {
      throw new Error('Архив слишком сильно сжат — возможно, это zip-бомба');
    }

    if (localOffset + 30 > buffer.length) throw new Error('Архив повреждён: заголовок обрезан');
    if (buffer.readUInt32LE(localOffset) !== 0x04034b50) {
      throw new Error('Архив повреждён: локальный заголовок не найден');
    }
    const localNameLength = buffer.readUInt16LE(localOffset + 26);
    const localExtraLength = buffer.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > buffer.length) throw new Error('Архив повреждён: данные обрезаны');

    const compressed = buffer.subarray(dataStart, dataEnd);
    let data: Buffer;
    if (method === 0) {
      data = Buffer.from(compressed);
    } else if (method === 8) {
      try {
        data = inflateRawSync(compressed, {
          maxOutputLength: Math.min(MAX_ZIP_ENTRY_BYTES, uncompressedSize + 1024),
        });
      } catch {
        throw new Error('Архив повреждён: не удалось распаковать файл');
      }
    } else {
      throw new Error('Сжатие файлов в архиве не поддерживается');
    }

    if (data.length > MAX_ZIP_ENTRY_BYTES) {
      throw new Error(`Файл «${normalized}» в архиве слишком большой`);
    }
    entries.push({ name: normalized, data });
  }

  return entries;
}

/** CRC32 для записи ZIP. */
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(data: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of data) {
    crc = CRC_TABLE[(crc ^ byte) & 0xff]! ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/** DOS-время для записи ZIP: фиксируем текущий момент. */
function dosDateTime(date: Date): { time: number; date: number } {
  const year = Math.max(1980, date.getFullYear());
  return {
    time: (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1),
    date: ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate(),
  };
}

/**
 * Собрать ZIP из файлов (послойный экспорт).
 *
 * Имена — UTF-8 (флаг 0x0800), сжимаем deflate, если он выигрывает у store.
 */
export function buildZip(
  files: ReadonlyArray<{ name: string; data: Buffer }>,
  now = new Date(),
): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  const stamp = dosDateTime(now);

  for (const file of files) {
    const name = Buffer.from(file.name, 'utf8');
    const crc = crc32(file.data);
    const deflated = deflateRawSync(file.data);
    const method = deflated.length < file.data.length ? 8 : 0;
    const body = method === 8 ? deflated : file.data;

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(stamp.time, 10);
    local.writeUInt16LE(stamp.date, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(file.data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    locals.push(local, name, body);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt16LE(stamp.time, 12);
    central.writeUInt16LE(stamp.date, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(body.length, 20);
    central.writeUInt32LE(file.data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);

    offset += 30 + name.length + body.length;
  }

  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20);

  return Buffer.concat([...locals, directory, end]);
}

/** Раскодировать простые XML-сущности в путях/тексте. */
function decodeXml(value: string): string {
  return value
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

/** Координаты KML — точки и параллельные им высоты (третье поле). */
function parseKmlCoordinates(text: string): {
  points: NakartePoint[];
  elevations: TrackElevation[];
} {
  const points: NakartePoint[] = [];
  const elevations: TrackElevation[] = [];
  for (const token of text.trim().split(/\s+/)) {
    if (token === '') continue;
    const parts = token.split(',');
    if (parts.length < 2) continue;
    const lng = Number(parts[0]);
    const lat = Number(parts[1]);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    if (Math.abs(lat) > 90 || Math.abs(lng) > 180) continue;
    points.push({ lat, lng });
    elevations.push(parseTrackElevation(parts[2]));
  }
  return { points, elevations };
}

/**
 * Разобрать KML на сегменты линий и точки.
 *
 * Берём `<LineString>`/`<LinearRing>` как сегменты, `<Point>` — как отдельные
 * точки (нужны для запасного варианта и для проверки файла). Вложенные
 * `MultiGeometry` просто дают несколько совпадений. Высоты — из третьего
 * поля координат, если оно есть.
 */
export function parseKml(xml: string): {
  segments: NakartePoint[][];
  segmentElevations: TrackElevation[][];
  points: NakartePoint[];
  pointElevations: TrackElevation[];
} {
  const segments: NakartePoint[][] = [];
  const segmentElevations: TrackElevation[][] = [];
  const points: NakartePoint[] = [];
  const pointElevations: TrackElevation[] = [];

  const geometryPattern =
    /<(LineString|LinearRing|Point)\b[^>]*>[\s\S]*?<coordinates\b[^>]*>([\s\S]*?)<\/coordinates>/gi;
  for (const match of xml.matchAll(geometryPattern)) {
    const kind = (match[1] ?? '').toLowerCase();
    const parsed = parseKmlCoordinates(decodeXml(match[2] ?? ''));
    if (parsed.points.length === 0) continue;
    if (kind === 'point') {
      points.push(parsed.points[0]!);
      pointElevations.push(parsed.elevations[0] ?? null);
      continue;
    }
    if (parsed.points.length >= 2) {
      segments.push(parsed.points);
      segmentElevations.push(parsed.elevations);
    }
  }

  // Некоторые KML пишут `<trkseg>`/`<trkpt>` из GPX-конвертеров — не наш
  // случай; координаты без обёртки LineString пропускаем осознанно.
  return { segments, segmentElevations, points, pointElevations };
}

/**
 * Сегменты геометрии для трека: линии, а если их нет — две и более точки
 * одним сегментом (прежний запасной вариант). Высоты идут параллельно.
 */
function collectKmlGeometry(parsed: ReturnType<typeof parseKml>): {
  segments: NakartePoint[][];
  segmentElevations: TrackElevation[][];
} {
  if (parsed.segments.length > 0) {
    return {
      segments: parsed.segments,
      segmentElevations: parsed.segmentElevations,
    };
  }
  if (parsed.points.length >= 2) {
    return {
      segments: [parsed.points],
      segmentElevations: [parsed.pointElevations],
    };
  }
  return { segments: [], segmentElevations: [] };
}

/** Сигнатура картинки по первым байтам (без доверия расширению). */
function looksLikeImage(data: Buffer): boolean {
  if (data.length < 12) return false;
  if (data[0] === 0xff && data[1] === 0xd8) return true;
  if (data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return true;
  }
  if (data.subarray(0, 4).toString('ascii') === 'RIFF' && data.subarray(8, 12).toString('ascii') === 'WEBP') {
    return true;
  }
  return false;
}

/**
 * Собрать фото из KMZ: ссылки в описании (`<img src>`) и `lc:attachment`.
 *
 * Статические иконки в `<Icon><href>` не считаем фото — они не привязаны
 * к месту как снимок. Дубликаты путей убираем, порядок сохраняем.
 */
function collectKmzPhotos(
  xml: string,
  entries: ReadonlyMap<string, Buffer>,
): TrackFilePhoto[] {
  const paths: string[] = [];
  const addPath = (raw: string): void => {
    const clean = decodeXml(raw.trim()).replace(/\\/g, '/').replace(/^\/+/, '').replace(/^\.\//, '');
    if (!IMAGE_EXTENSION.test(clean)) return;
    if (!paths.includes(clean)) paths.push(clean);
  };

  for (const match of xml.matchAll(/<lc:attachment\b[^>]*>\s*([^<]+?)\s*<\/lc:attachment>/gi)) {
    addPath(match[1] ?? '');
  }
  for (const match of xml.matchAll(/<img\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/gi)) {
    addPath(match[1] ?? '');
  }
  for (const match of xml.matchAll(/<a\b[^>]*\bhref\s*=\s*["']([^"']+)["']/gi)) {
    addPath(match[1] ?? '');
  }

  const lowerEntries = new Map<string, Buffer>();
  for (const [name, data] of entries) lowerEntries.set(name.toLowerCase(), data);

  const photos: TrackFilePhoto[] = [];
  for (const path of paths) {
    if (photos.length >= MAX_KMZ_PHOTOS) break;
    const data = lowerEntries.get(path.toLowerCase());
    if (!data) continue;
    if (!looksLikeImage(data)) continue;
    const name = path.split('/').pop() ?? path;
    photos.push({ name, path, data });
  }
  return photos;
}

/**
 * Прочитать загруженный файл трека: GPX, KML или KMZ.
 *
 * Формат определяем по содержимому, а не по имени файла: расширение
 * присылает клиент. Пустой или чужой файл — понятная ошибка.
 */
export function parseTrackFile(buffer: Buffer, fileName = ''): ParsedTrackFile {
  if (buffer.length === 0) {
    throw new Error('Файл трека пустой');
  }

  const isZip = buffer.length >= 4 && buffer.readUInt32LE(0) === 0x04034b50;
  if (isZip) {
    const entries = readZipEntries(buffer);
    const map = new Map(entries.map((entry) => [entry.name, entry.data]));
    const kmlEntry =
      entries.find((entry) => entry.name.toLowerCase() === 'doc.kml') ??
      entries.find((entry) => entry.name.toLowerCase().endsWith('.kml'));
    if (!kmlEntry) {
      throw new Error('В KMZ нет файла KML');
    }
    const xml = kmlEntry.data.toString('utf8').replace(/^\uFEFF/, '');
    const parsed = parseKml(xml);
    const { segments, segmentElevations } = collectKmlGeometry(parsed);
    return {
      segments,
      segmentElevations,
      points: parsed.points,
      pointElevations: parsed.pointElevations,
      photos: collectKmzPhotos(xml, map),
      format: 'kmz',
    };
  }

  const text = buffer.toString('utf8').replace(/^\uFEFF/, '');
  if (/<gpx[\s>]/i.test(text)) {
    const parsed = parseUploadedGpxWithElevations(text);
    return {
      segments: parsed.map((segment) => segment.points),
      segmentElevations: parsed.map((segment) => segment.elevations),
      points: [],
      pointElevations: [],
      photos: [],
      format: 'gpx',
    };
  }
  if (/<kml[\s>]/i.test(text) || /<Placemark[\s>]/i.test(text)) {
    const parsed = parseKml(text);
    const { segments, segmentElevations } = collectKmlGeometry(parsed);
    return {
      segments,
      segmentElevations,
      points: parsed.points,
      pointElevations: parsed.pointElevations,
      photos: [],
      format: 'kml',
    };
  }

  const hint = fileName.trim() !== '' ? ` (${fileName})` : '';
  throw new Error(
    `Не удалось прочитать трек${hint}: нужен файл GPX или KMZ`,
  );
}

/** Проверить, что файл — архив KMZ (для осмотра фото до загрузки). */
export function isKmzBuffer(buffer: Buffer): boolean {
  return buffer.length >= 4 && buffer.readUInt32LE(0) === 0x04034b50;
}

/** Собрать KMZ (KML + файлы) — на случай выгрузки архивом. */
export function buildKmz(
  kml: Buffer | string,
  files: ReadonlyArray<{ name: string; data: Buffer }>,
  now = new Date(),
): Buffer {
  return buildZip(
    [
      { name: 'doc.kml', data: typeof kml === 'string' ? Buffer.from(kml, 'utf8') : kml },
      ...files,
    ],
    now,
  );
}

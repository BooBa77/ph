import { Injectable } from '@nestjs/common';

/**
 * Разбор трека nakarte (05.12.2026; геометрия — 12.12.2026).
 *
 * `nktl` в ссылке — не подпись, а ключ трека на `tracks.nakarte.me`.
 * Сервер отдаёт **текстовую последовательность фрагментов**, разделённых
 * `/`; каждый фрагмент — url-safe base64 упакованного трека. Первый символ
 * после декодирования — версия кодирования со смещением 64: `D` (0x44)
 * означает версию 4 и protobuf внутри. Формат описан в исходниках nakarte
 * (`nktk.proto`): `TrackView { view, track }`, у трека есть имя, сегменты
 * с дельта-кодированными координатами и путевые точки с подписями.
 *
 * Сначала разбор был нужен для объектов (имя и точка по ссылке, 05.12.2026).
 * С 12.12.2026 он же даёт **геометрию**: по ключу приходит весь трек
 * (проверено на настоящем ключе — 464 точки), значит трек можно сохранить
 * у себя в GPX и рисовать карту без надежды на вечную жизнь nakarte.me.
 *
 * Разбор — свой, без protobuf-библиотеки: нужны несколько полей и varint-ы,
 * а лишняя зависимость в бэкенде дороже сотни строк кода. Координаты nakarte
 * хранит в целых `((1 << 24) - 1) / 360` на градус; путевые точки — дельтой
 * от средней точки трека, сегменты — дельтой от предыдущей точки. Ошибки
 * разбора не бросаем: битый трек — это «имени нет», а не падение.
 */

/** Единица координат в треке nakarte: целых на градус. */
const ARC_UNIT = ((1 << 24) - 1) / 360;

export interface NakartePoint {
  lat: number;
  lng: number;
}

export interface NakarteWaypoint extends NakartePoint {
  name: string | null;
}

/** Один трек из ответа nakarte: имя, сегменты и путевые точки. */
export interface NakarteTrackGeometry {
  /** Имя трека как есть, без снятия служебного « ТРЕК». */
  trackName: string | null;
  /** Подпись первой путевой точки — обычно это и есть объект. */
  pointName: string | null;
  /** Сегменты: список точек в порядке движения. */
  segments: NakartePoint[][];
  /** Путевые точки с подписями. */
  waypoints: NakarteWaypoint[];
}

/**
 * Одна точка, сохранённая на nakarte треком (`nktl`).
 *
 * Nakarte умеет держать точку не только путевой точкой в ссылке (`nktp`),
 * но и «треком» без линии: один `nktl` с одной путевой точкой и пустыми
 * сегментами. Пользователь видит на карте одну точку и копирует ссылку
 * с `nktl`, поэтому для создания точки такой ключ надо принимать.
 *
 * Возвращаем координаты только для ровно одного трека, у которого либо
 * одна путевая точка без сегментов, либо один-единственный пункт сегмента
 * без путевых точек. Всё остальное — линия или сложный объект.
 */
export function singleTrackPoint(
  tracks: NakarteTrackGeometry[] | null,
): NakartePoint | null {
  if (tracks === null || tracks.length !== 1) return null;

  const track = tracks[0]!;
  const segmentPoints = track.segments.reduce(
    (count, segment) => count + segment.length,
    0,
  );

  if (track.waypoints.length === 1 && segmentPoints === 0) {
    const waypoint = track.waypoints[0]!;
    return { lat: waypoint.lat, lng: waypoint.lng };
  }

  if (track.waypoints.length === 0 && segmentPoints === 1) {
    const point = track.segments[0]![0]!;
    return { lat: point.lat, lng: point.lng };
  }

  return null;
}

export interface NakarteTrackInfo {
  /** Имя объекта: подпись путевой точки, иначе имя трека без « ТРЕК». */
  name: string | null;
  /** Имя трека как есть — для истории и отладки. */
  trackName: string | null;
  /** Имя первой путевой точки — обычно это и есть объект. */
  pointName: string | null;
  /** Координаты первой путевой точки, иначе первой точки трека. */
  lat: number | null;
  lng: number | null;
}

interface Reader {
  data: Buffer;
  pos: number;
  end: number;
}

interface ProtoField {
  field: number;
  wire: number;
}

/**
 * Разобрать ответ `tracks.nakarte.me/track/<id>` в список треков.
 *
 * `[]` — ни одного пригодного фрагмента: пустой ответ, битый base64 или
 * protobuf. Один ключ может содержать несколько треков (так бывает, если
 * при копировании ссылки в nakarte оставались старые) — их и возвращаем.
 */
export function parseNakarteTracksPayload(text: string): NakarteTrackGeometry[] {
  const fragments = text
    .trim()
    .split('/')
    .map((fragment) => fragment.trim())
    .filter((fragment) => fragment.length > 0);

  const tracks: NakarteTrackGeometry[] = [];

  for (const fragment of fragments) {
    const parsed = parseFragment(fragment);
    if (parsed !== null) tracks.push(parsed);
  }

  return tracks;
}

/**
 * Первый пригодный трек — для объектов, которым нужны имя и точка.
 *
 * Оставлено ради обратной совместимости: `object-submissions` пользуется
 * этим видом, а геометрию берёт новый `parseNakarteTracksPayload`.
 */
export function parseNakarteTrackPayload(text: string): NakarteTrackInfo | null {
  for (const track of parseNakarteTracksPayload(text)) {
    const info = toTrackInfo(track);
    if (info.name !== null || info.lat !== null) return info;
  }

  return null;
}

function toTrackInfo(track: NakarteTrackGeometry): NakarteTrackInfo {
  const waypoint = track.waypoints[0] ?? null;
  const firstPoint = track.segments[0]?.[0] ?? null;

  return {
    name:
      track.pointName ??
      (track.trackName !== null ? stripTrackSuffix(track.trackName) : null),
    trackName: track.trackName,
    pointName: track.pointName,
    lat: waypoint?.lat ?? firstPoint?.lat ?? null,
    lng: waypoint?.lng ?? firstPoint?.lng ?? null,
  };
}

/** Один фрагмент: версия + protobuf `TrackView`. */
function parseFragment(fragment: string): NakarteTrackGeometry | null {
  const bytes = decodeBase64Url(fragment);
  if (bytes === null || bytes.length < 2) return null;

  // Версия кодирования: первый байт минус 64. Всё, что не 4, — старый
  // текстовый формат nakarte, который нам не нужен: исследователь создаёт
  // ссылку текущей версией сайта.
  const version = bytes[0]! < 128 ? bytes[0]! - 64 : -1;
  if (version !== 4) return null;

  return parseTrackView(bytes.subarray(1));
}

function parseTrackView(data: Buffer): NakarteTrackGeometry | null {
  const reader: Reader = { data, pos: 0, end: data.length };
  let track: NakarteTrackGeometry | null = null;

  while (reader.pos < reader.end) {
    const tag = readTag(reader);
    if (tag === null) break;

    if (tag.field === 2 && tag.wire === 2) {
      const bytes = readBytes(reader);
      if (bytes !== null) {
        const parsed = parseTrack(bytes);
        if (parsed !== null) track = parsed;
      }
    } else if (!skipField(reader, tag.wire)) {
      break;
    }
  }

  return track;
}

function parseTrack(data: Buffer): NakarteTrackGeometry | null {
  const reader: Reader = { data, pos: 0, end: data.length };
  let trackName: string | null = null;
  const segments: NakartePoint[][] = [];
  const waypoints: NakarteWaypoint[] = [];

  while (reader.pos < reader.end) {
    const tag = readTag(reader);
    if (tag === null) break;

    if (tag.field === 1 && tag.wire === 2) {
      trackName = readString(reader) ?? trackName;
    } else if (tag.field === 2 && tag.wire === 2) {
      const segment = readBytes(reader);
      if (segment !== null) {
        const points = parseSegment(segment);
        if (points.length > 0) segments.push(points);
      }
    } else if (tag.field === 3 && tag.wire === 2) {
      const bytes = readBytes(reader);
      if (bytes !== null) waypoints.push(...parseWaypoints(bytes));
    } else if (!skipField(reader, tag.wire)) {
      break;
    }
  }

  if (trackName === null && segments.length === 0 && waypoints.length === 0) {
    return null;
  }

  return {
    trackName,
    pointName: waypoints[0]?.name ?? null,
    segments,
    waypoints,
  };
}

/**
 * Сегмент: две пачки дельт (широта и долгота), каждая — zigzag-varint.
 *
 * Поля могут прийти и упакованными (`wire = 2`), и по одному значению
 * (`wire = 0`): читаем оба вида. Первая точка сегмента — дельта от нуля,
 * то есть абсолютное значение.
 */
function parseSegment(data: Buffer): NakartePoint[] {
  const reader: Reader = { data, pos: 0, end: data.length };
  const latDeltas: number[] = [];
  const lngDeltas: number[] = [];

  while (reader.pos < reader.end) {
    const tag = readTag(reader);
    if (tag === null) break;

    if (tag.field === 1 && tag.wire === 2) {
      const packed = readBytes(reader);
      if (packed !== null) latDeltas.push(...readPacked(packed));
    } else if (tag.field === 2 && tag.wire === 2) {
      const packed = readBytes(reader);
      if (packed !== null) lngDeltas.push(...readPacked(packed));
    } else if (tag.field === 1 && tag.wire === 0) {
      const value = readVarint(reader);
      if (value !== null) latDeltas.push(zigzag(value));
    } else if (tag.field === 2 && tag.wire === 0) {
      const value = readVarint(reader);
      if (value !== null) lngDeltas.push(zigzag(value));
    } else if (!skipField(reader, tag.wire)) {
      break;
    }
  }

  const count = Math.min(latDeltas.length, lngDeltas.length);
  if (count === 0) return [];

  const points: NakartePoint[] = [];
  let lat = 0;
  let lng = 0;

  for (let i = 0; i < count; i += 1) {
    lat += latDeltas[i]!;
    lng += lngDeltas[i]!;
    points.push({ lat: lat / ARC_UNIT, lng: lng / ARC_UNIT });
  }

  return points;
}

/**
 * Путевые точки: средняя точка трека плюс дельта каждой точки.
 *
 * Средняя — `sint32` (zigzag), дельта — тоже. Координата точки =
 * `(delta + mid) / arcUnit`.
 */
function parseWaypoints(data: Buffer): NakarteWaypoint[] {
  const reader: Reader = { data, pos: 0, end: data.length };
  let midLat = 0;
  let midLon = 0;
  const points: NakarteWaypoint[] = [];

  while (reader.pos < reader.end) {
    const tag = readTag(reader);
    if (tag === null) break;

    if (tag.field === 1 && tag.wire === 0) {
      midLat = zigzag(readVarint(reader) ?? 0);
    } else if (tag.field === 2 && tag.wire === 0) {
      midLon = zigzag(readVarint(reader) ?? 0);
    } else if (tag.field === 3 && tag.wire === 2) {
      const point = readBytes(reader);
      if (point !== null) points.push(parseWaypoint(point, midLat, midLon));
    } else if (!skipField(reader, tag.wire)) {
      break;
    }
  }

  return points;
}

function parseWaypoint(
  data: Buffer,
  midLat: number,
  midLon: number,
): NakarteWaypoint {
  const reader: Reader = { data, pos: 0, end: data.length };
  let lat = midLat;
  let lng = midLon;
  let name: string | null = null;

  while (reader.pos < reader.end) {
    const tag = readTag(reader);
    if (tag === null) break;

    if (tag.field === 1 && tag.wire === 0) {
      lat = midLat + zigzag(readVarint(reader) ?? 0);
    } else if (tag.field === 2 && tag.wire === 0) {
      lng = midLon + zigzag(readVarint(reader) ?? 0);
    } else if (tag.field === 3 && tag.wire === 2) {
      name = readString(reader) ?? name;
    } else if (!skipField(reader, tag.wire)) {
      break;
    }
  }

  return {
    name: name !== null && name.trim() !== '' ? name.trim() : null,
    lat: lat / ARC_UNIT,
    lng: lng / ARC_UNIT,
  };
}

/** Упакованные varint-ы: значения подряд, каждое — zigzag-дельта. */
function readPacked(data: Buffer): number[] {
  const reader: Reader = { data, pos: 0, end: data.length };
  const values: number[] = [];

  while (reader.pos < reader.end) {
    const value = readVarint(reader);
    if (value === null) break;
    values.push(zigzag(value));
  }

  return values;
}

// ───────────────────────────── protobuf primitives ─────────────────────────────

function readTag(reader: Reader): ProtoField | null {
  const value = readVarint(reader);
  if (value === null) return null;

  const field = Math.floor(value / 8);
  const wire = value % 8;
  if (field <= 0) return null;

  return { field, wire };
}

function readVarint(reader: Reader): number | null {
  let result = 0;
  let shift = 0;

  while (reader.pos < reader.end && shift <= 49) {
    const byte = reader.data[reader.pos]!;
    reader.pos += 1;
    result += (byte & 0x7f) * 2 ** shift;

    if ((byte & 0x80) === 0) return result;
    shift += 7;
  }

  return null;
}

function readBytes(reader: Reader): Buffer | null {
  const length = readVarint(reader);
  if (length === null || length < 0) return null;

  const end = reader.pos + length;
  if (end > reader.end) return null;

  const slice = reader.data.subarray(reader.pos, end);
  reader.pos = end;

  return slice;
}

function readString(reader: Reader): string | null {
  const bytes = readBytes(reader);
  if (bytes === null) return null;

  try {
    return bytes.toString('utf8');
  } catch {
    return null;
  }
}

function skipField(reader: Reader, wire: number): boolean {
  switch (wire) {
    case 0:
      return readVarint(reader) !== null;
    case 1:
      if (reader.pos + 8 > reader.end) return false;
      reader.pos += 8;
      return true;
    case 2:
      return readBytes(reader) !== null;
    case 5:
      if (reader.pos + 4 > reader.end) return false;
      reader.pos += 4;
      return true;
    default:
      // Группы (3/4) в этом формате не встречаются; продолжать разбор
      // после неизвестной группы нельзя — считаем фрагмент битым.
      return false;
  }
}

function zigzag(value: number): number {
  return value % 2 === 0 ? value / 2 : -((value + 1) / 2);
}

function decodeBase64Url(value: string): Buffer | null {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/');

  try {
    return Buffer.from(normalized, 'base64');
  } catch {
    return null;
  }
}

/**
 * У имени трека nakarte есть служебный суффикс « ТРЕК» — он отличает трек
 * от точки с тем же названием. В справочник он попадать не должен.
 */
export function stripTrackSuffix(name: string): string {
  return name.replace(/\s+(?:ТРЕК|TRACK)$/iu, '').trim();
}

/**
 * Сходить за треком.
 *
 * Ошибки сети, таймаут и не-200 — это `null`: вызывающий сам решает, что
 * делать без имени. Ответ отдаётся текстом (база64 фрагментов), разбор —
 * на стороне вызывающего: объектам нужна точка, трекам — вся геометрия.
 */
@Injectable()
export class NakarteTrackService {
  /** Договариваемся об одном запросе на трек, пока он в полёте. */
  private readonly inFlight = new Map<string, Promise<string | null>>();

  async resolve(trackId: string): Promise<NakarteTrackInfo | null> {
    const payload = await this.fetchPayload(trackId);
    return payload === null ? null : parseNakarteTrackPayload(payload);
  }

  /** Все треки из ключа: геометрия для сохранения в GPX (12.12.2026). */
  async resolveGeometry(
    trackId: string,
  ): Promise<NakarteTrackGeometry[] | null> {
    const payload = await this.fetchPayload(trackId);
    if (payload === null) return null;

    const tracks = parseNakarteTracksPayload(payload);
    return tracks.length === 0 ? null : tracks;
  }

  private async fetchPayload(trackId: string): Promise<string | null> {
    const cached = this.inFlight.get(trackId);
    if (cached !== undefined) return cached;

    const request = this.fetchTrack(trackId).finally(() => {
      this.inFlight.delete(trackId);
    });

    this.inFlight.set(trackId, request);

    return request;
  }

  private async fetchTrack(trackId: string): Promise<string | null> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);

    try {
      const response = await fetch(
        `https://tracks.nakarte.me/track/${encodeURIComponent(trackId)}`,
        {
          signal: controller.signal,
          headers: { accept: 'text/plain' },
        },
      );

      if (!response.ok) return null;

      // Трек может быть большим. Ограничение по заголовку не даёт скачать
      // мегабайты ради имени; 4 МБ с запасом хватает на многодневный трек.
      const length = Number(response.headers.get('content-length') ?? '0');
      if (Number.isFinite(length) && length > 4 * 1024 * 1024) return null;

      const text = await response.text();
      return text.trim() === '' ? null : text;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }
}

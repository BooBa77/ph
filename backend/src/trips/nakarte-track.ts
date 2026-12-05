import { Injectable } from '@nestjs/common';

/**
 * Разбор трека nakarte (05.12.2026).
 *
 * `nktl` в ссылке — не подпись, а ключ трека на `tracks.nakarte.me`.
 * Сервер отдаёт **текстовую последовательность фрагментов**, разделённых
 * `/`; каждый фрагмент — url-safe base64 упакованного трека. Первый символ
 * после декодирования — версия кодирования со смещением 64: `D` (0x44)
 * означает версию 4 и protobuf внутри. Формат описан в исходниках nakarte
 * (`nktk.proto`): `TrackView { view, track }`, у трека есть имя, сегменты
 * с дельта-кодированными координатами и путевые точки с подписями.
 *
 * Зачем это здесь: исследователь вставляет ссылку «Copy link for tracks»,
 * а имя объекта и точку можно взять из самого трека, не заставляя вписывать
 * их руками. Если nakarte не ответил, имя вводится вручную — сеть не должна
 * мешать созданию объекта.
 *
 * Разбор — свой, без protobuf-библиотеки: нужны три поля и несколько
 * varint-ов, а лишняя зависимость в бэкенде дороже сотни строк кода.
 * Координаты nakarte хранит в целых `((1 << 24) - 1) / 360` на градус,
 * путевые точки — дельтой от средней точки трека, сегменты — дельтой
 * от предыдущей точки. Ошибки разбора не бросаем: битый трек — это
 * «имени нет», а не падение создания объекта.
 */

/** Единица координат в треке nakarte: целых на градус. */
const ARC_UNIT = ((1 << 24) - 1) / 360;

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
 * Разобрать ответ `tracks.nakarte.me/track/<id>`.
 *
 * `null` — ни одного пригодного фрагмента: пустой ответ, битый base64 или
 * protobuf. Частичный результат лучше полного отказа: трек без путевых
 * точек всё равно даёт имя.
 */
export function parseNakarteTrackPayload(text: string): NakarteTrackInfo | null {
  const fragments = text
    .trim()
    .split('/')
    .map((fragment) => fragment.trim())
    .filter((fragment) => fragment.length > 0);

  for (const fragment of fragments) {
    const parsed = parseFragment(fragment);
    if (parsed !== null && (parsed.name !== null || parsed.lat !== null)) {
      return parsed;
    }
  }

  return null;
}

/** Один фрагмент: версия + protobuf `TrackView`. */
function parseFragment(fragment: string): NakarteTrackInfo | null {
  const bytes = decodeBase64Url(fragment);
  if (bytes === null || bytes.length < 2) return null;

  // Версия кодирования: первый байт минус 64. Всё, что не 4, — старый
  // текстовый формат nakarte, который нам не нужен: исследователь создаёт
  // ссылку текущей версией сайта.
  const version = bytes[0]! < 128 ? bytes[0]! - 64 : -1;
  if (version !== 4) return null;

  return parseTrackView(bytes.subarray(1));
}

function parseTrackView(data: Buffer): NakarteTrackInfo | null {
  const reader: Reader = { data, pos: 0, end: data.length };
  let trackName: string | null = null;
  let pointName: string | null = null;
  let lat: number | null = null;
  let lng: number | null = null;

  while (reader.pos < reader.end) {
    const tag = readTag(reader);
    if (tag === null) break;

    if (tag.field === 2 && tag.wire === 2) {
      const track = readBytes(reader);
      if (track !== null) {
        const parsed = parseTrack(track);
        trackName ??= parsed.trackName;
        pointName ??= parsed.pointName;
        lat ??= parsed.lat;
        lng ??= parsed.lng;
      }
    } else if (!skipField(reader, tag.wire)) {
      break;
    }
  }

  const name =
    pointName ?? (trackName !== null ? stripTrackSuffix(trackName) : null);

  return { name, trackName, pointName, lat, lng };
}

interface ParsedTrack {
  trackName: string | null;
  pointName: string | null;
  lat: number | null;
  lng: number | null;
}

function parseTrack(data: Buffer): ParsedTrack {
  const reader: Reader = { data, pos: 0, end: data.length };
  let trackName: string | null = null;
  let waypoints: Buffer | null = null;
  let firstSegmentPoint: { lat: number; lng: number } | null = null;

  while (reader.pos < reader.end) {
    const tag = readTag(reader);
    if (tag === null) break;

    if (tag.field === 1 && tag.wire === 2) {
      trackName = readString(reader) ?? trackName;
    } else if (tag.field === 2 && tag.wire === 2) {
      const segment = readBytes(reader);
      if (segment !== null && firstSegmentPoint === null) {
        firstSegmentPoint = parseSegmentFirstPoint(segment);
      }
    } else if (tag.field === 3 && tag.wire === 2) {
      waypoints = readBytes(reader) ?? waypoints;
    } else if (!skipField(reader, tag.wire)) {
      break;
    }
  }

  const point = waypoints !== null ? parseWaypoints(waypoints) : null;

  return {
    trackName,
    pointName: point?.name ?? null,
    lat: point?.lat ?? firstSegmentPoint?.lat ?? null,
    lng: point?.lng ?? firstSegmentPoint?.lng ?? null,
  };
}

interface ParsedWaypoints {
  name: string | null;
  lat: number | null;
  lng: number | null;
}

/**
 * Путевые точки: средняя точка трека плюс дельта каждой точки.
 *
 * Средняя — `sint32` (zigzag), дельта — тоже. В исходниках nakarte
 * координата точки = `(delta + mid) / arcUnit`. Если точек несколько,
 * берём первую: в ссылке исследователя это объект, вокруг которого
 * построен трек, а не весь маршрут.
 */
function parseWaypoints(data: Buffer): ParsedWaypoints {
  const reader: Reader = { data, pos: 0, end: data.length };
  let midLat = 0;
  let midLon = 0;
  let name: string | null = null;
  let lat: number | null = null;
  let lng: number | null = null;

  while (reader.pos < reader.end) {
    const tag = readTag(reader);
    if (tag === null) break;

    if (tag.field === 1 && tag.wire === 0) {
      midLat = zigzag(readVarint(reader) ?? 0);
    } else if (tag.field === 2 && tag.wire === 0) {
      midLon = zigzag(readVarint(reader) ?? 0);
    } else if (tag.field === 3 && tag.wire === 2) {
      const point = readBytes(reader);
      if (point !== null && (name === null || lat === null)) {
        const parsed = parseWaypoint(point, midLat, midLon);
        name ??= parsed.name;
        lat ??= parsed.lat;
        lng ??= parsed.lng;
      }
    } else if (!skipField(reader, tag.wire)) {
      break;
    }
  }

  return { name, lat, lng };
}

function parseWaypoint(
  data: Buffer,
  midLat: number,
  midLon: number,
): ParsedWaypoints {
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

/** Первая точка первого сегмента: дельта от нуля, то есть просто значение. */
function parseSegmentFirstPoint(
  data: Buffer,
): { lat: number; lng: number } | null {
  const reader: Reader = { data, pos: 0, end: data.length };
  let lat: number | null = null;
  let lng: number | null = null;

  while (reader.pos < reader.end) {
    const tag = readTag(reader);
    if (tag === null) break;

    if (tag.field === 1 && tag.wire === 2) {
      const packed = readBytes(reader);
      if (packed !== null) lat = readFirstPackedValue(packed);
    } else if (tag.field === 2 && tag.wire === 2) {
      const packed = readBytes(reader);
      if (packed !== null) lng = readFirstPackedValue(packed);
    } else if (tag.field === 1 && tag.wire === 0) {
      lat ??= zigzag(readVarint(reader) ?? 0);
    } else if (tag.field === 2 && tag.wire === 0) {
      lng ??= zigzag(readVarint(reader) ?? 0);
    } else if (!skipField(reader, tag.wire)) {
      break;
    }
  }

  if (lat === null || lng === null) return null;

  return { lat: lat / ARC_UNIT, lng: lng / ARC_UNIT };
}

function readFirstPackedValue(data: Buffer): number | null {
  const reader: Reader = { data, pos: 0, end: data.length };
  const value = readVarint(reader);

  return value === null ? null : zigzag(value);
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
 * Сходить за треком. Ошибки сети, таймаут и не-200 — это `null`:
 * вызывающий сам решает, что делать без имени.
 */
@Injectable()
export class NakarteTrackService {
  /** Договариваемся об одном запросе на трек, пока он в полёте. */
  private readonly inFlight = new Map<
    string,
    Promise<NakarteTrackInfo | null>
  >();

  async resolve(trackId: string): Promise<NakarteTrackInfo | null> {
    const cached = this.inFlight.get(trackId);
    if (cached !== undefined) return cached;

    const request = this.fetchTrack(trackId).finally(() => {
      this.inFlight.delete(trackId);
    });

    this.inFlight.set(trackId, request);

    return request;
  }

  private async fetchTrack(trackId: string): Promise<NakarteTrackInfo | null> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3000);

    try {
      const response = await fetch(
        `https://tracks.nakarte.me/track/${encodeURIComponent(trackId)}`,
        {
          signal: controller.signal,
          headers: { accept: 'text/plain' },
        },
      );

      if (!response.ok) return null;

      // Трек может быть большим, но нам нужны только первые байты.
      // Ограничение по заголовку не даёт скачать мегабайты ради имени.
      const length = Number(response.headers.get('content-length') ?? '0');
      if (Number.isFinite(length) && length > 2 * 1024 * 1024) return null;

      return parseNakarteTrackPayload(await response.text());
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }
}

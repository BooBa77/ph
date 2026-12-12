import { BadRequestException } from '@nestjs/common';

import {
  MAX_MAP_POINTS,
  countPoints,
  fitMapPosition,
  simplifySegments,
  trackBbox,
} from './trip-tracks.gpx';
import { TRACK_URL_MAX, type TrackMovementType } from './trip-tracks.types';

/**
 * Ссылки на треки похода (12.12.2026).
 *
 * Заказчик (07.12.2026): форма «имя + ссылка nakarte.me»; принимаются
 * только `http(s)` и домены `nakarte.me`, `tracks.nakarte.me`, иначе `400`
 * с понятным текстом. Ссылку не скачиваем и трек не разбираем: имя
 * вписывает человек, а сама карта открывается в nakarte.
 *
 * Почему проверка домена, а не только схемы: ссылка `https://example.com`
 * с виду правильная, но ведёт не туда, и «Открыть трек» показал бы чужой
 * сайт. Поэтому домен сверяется целиком, без подстрок.
 */
const TRACK_HOSTS = ['nakarte.me', 'www.nakarte.me', 'tracks.nakarte.me'];

/**
 * Проверить и нормализовать ссылку на трек.
 *
 * Бросает `400` с текстом для человека — его показывает форма. Возвращает
 * ссылку без пробелов по краям, в том виде, в каком её прислали.
 */
export function normalizeTrackUrl(raw: string | null | undefined): string {
  const value = (raw ?? '').trim();

  if (value === '') {
    throw new BadRequestException('Ссылка на трек обязательна');
  }

  if (value.length > TRACK_URL_MAX) {
    throw new BadRequestException(
      `Ссылка на трек — не длиннее ${TRACK_URL_MAX} символов`,
    );
  }

  if (!/^https?:\/\//i.test(value)) {
    throw new BadRequestException(
      'Ссылка должна начинаться с http:// или https://',
    );
  }

  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new BadRequestException(
      'Не похоже на ссылку — скопируйте адрес из nakarte.me целиком',
    );
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new BadRequestException(
      'Ссылка должна начинаться с http:// или https://',
    );
  }

  const host = url.hostname.toLowerCase().replace(/\.$/, '');

  if (!TRACK_HOSTS.includes(host)) {
    throw new BadRequestException(
      'Ссылка должна вести на nakarte.me или tracks.nakarte.me',
    );
  }

  return value;
}

/** Что удалось достать из ссылки на трек для общей карты. */
interface TrackLinkParts {
  /** Ключ трека `nktl` (один или несколько в одной ссылке). */
  keys: string[];
  /** Положение карты `m=зум/широта/долгота`. */
  position: string | null;
}

/**
 * Ключи трека из ссылки — наружу (12.12.2026).
 *
 * Нужны, чтобы сходить за геометрией: по ключу `tracks.nakarte.me` отдаёт
 * сам трек. Пустой список — в ссылке трека нет (например, только `m`).
 */
export function extractTrackKeys(raw: string): string[] {
  return parseTrackParts(raw)?.keys ?? [];
}

/** Трек для карты: наше имя и сохранённая геометрия. */
export interface MapTrackGeometry {
  name: string;
  segments: Array<Array<{ lat: number; lng: number }>>;
  /** Цвет слоя в nakarte (`c`): 0 синий, 1 оранжевый, 2 голубой, 3 красный,
   * 4 фиолетовый, 5 жёлтый. `undefined` — назначит nakarte. */
  color?: number;
}

/**
 * Цвет слоя по способу перемещения (12.12.2026).
 *
 * Заказчик: «если nakarte позволяет, задавать цвета в соответствии с типом
 * передвижения». Документация `nktj` позволяет (`c` 0…5), поэтому пешая —
 * синяя, сплав — голубой, велосипед — оранжевый, лыжи — фиолетовый,
 * внедорожник — жёлтый, «другое» — красный. Не выбран способ — цвет
 * назначает nakarte (авто).
 */
const MOVEMENT_COLORS: Record<TrackMovementType, number> = {
  walk: 0,
  raft: 2,
  bike: 1,
  ski: 4,
  car: 5,
  other: 3,
};

export function movementColor(
  movementType: TrackMovementType | null,
): number | undefined {
  return movementType === null ? undefined : MOVEMENT_COLORS[movementType];
}


/**
 * Собрать ссылку nakarte с треками похода.
 *
 * По документации nakarte список `nktl` разделяется `/`, и в одном
 * параметре можно передать несколько ключей (интерфейс такие ссылки
 * не делает, но понимает). Поэтому карта показывает все принятые треки
 * сразу, а не по одному. Повторяющиеся ключи убираем: два трека могут
 * ссылаться на один и тот же ключ, и второй раз он на карте не нужен.
 *
 * **Панели (12.12.2026).** Заказчик: миникарта должна открываться
 * со свёрнутой панелью «Select layers». Параметр `min` задаёт
 * сворачивание контролов в порядке «список треков, слои, печать, поиск»:
 * `2` — не сворачивать, `1` — свернуть. Список треков оставляем открытым
 * (`2`), остальные три панели сворачиваем (`1`), иначе они закрывают
 * половину карты на телефоне.
 *
 * **Положение карты** берём из **последнего** трека, где оно есть:
 * после принятия нового трека автор сразу видит именно его, а не первый
 * в списке. Собрать рамку вокруг всех треков нельзя: в ссылке нет
 * геометрии, только ключи, и вычислить общий охват на сервере не из чего.
 *
 * Если ключей нет вовсе — фрейм не нужен: `null`.
 */
export function buildTracksMapUrl(urls: readonly string[]): string | null {
  const keys: string[] = [];
  let position: string | null = null;

  for (const raw of urls) {
    const parts = parseTrackParts(raw);
    if (parts === null) continue;

    for (const key of parts.keys) {
      if (!keys.includes(key)) keys.push(key);
    }

    // Не `if (position === null)`: последний трек — тот, что только что
    // приняли, и карта должна открыться на нём.
    if (parts.position !== null) {
      position = parts.position;
    }
  }

  if (keys.length === 0) return null;

  const hash = [
    position === null ? null : `m=${position}`,
    'min=2/1/1/1',
    `nktl=${keys.join('/')}`,
  ]
    .filter((part): part is string => part !== null)
    .join('&');

  return `https://nakarte.me/#${hash}`;
}

/**
 * Карта по сохранённой геометрии (12.12.2026).
 *
 * Почему не `nktl`: в ссылке только ключи, поэтому nakarte сам решает,
 * как назвать слой («New track» у файла без имени), а рамку по всем
 * трекам из неё не построить. Геометрию мы уже сохранили в GPX, значит
 * можем отдать её прямо в ссылке — параметром `nktj` (`t` — линии,
 * `n` — имя слоя). Тогда имена в nakarte наши, а `m` считается по общему
 * охвату, а не по последнему треку.
 *
 * В ссылку уходит не весь трек, а прореженный до `MAX_MAP_POINTS` на все
 * треки: 464 точки — это ~12 КБ адреса, а многодневный маршрут дал бы
 * сотни килобайт. Для мини-карты такой детализации достаточно.
 */
export function buildTracksMapUrlFromGeometry(
  tracks: readonly MapTrackGeometry[],
): string | null {
  const withPoints = tracks.filter((track) =>
    track.segments.some((segment) => segment.length > 0),
  );
  if (withPoints.length === 0) return null;

  const bbox = trackBbox(withPoints.flatMap((track) => track.segments));
  if (bbox === null) return null;

  const total = countPoints(withPoints.flatMap((track) => track.segments));
  const simplified = withPoints.map((track) => {
    const points = countPoints(track.segments);
    const share = Math.max(
      2,
      Math.floor((MAX_MAP_POINTS * points) / Math.max(total, 1)),
    );

    return {
      n: track.name,
      t: simplifySegments(track.segments, share).map((segment) =>
        segment.map((point) => [
          Math.round(point.lat * 1e5) / 1e5,
          Math.round(point.lng * 1e5) / 1e5,
        ]),
      ),
      ...(track.color === undefined ? {} : { c: track.color }),
    };
  });

  const nktj = Buffer.from(JSON.stringify(simplified), 'utf8').toString(
    'base64url',
  );

  return `https://nakarte.me/#m=${fitMapPosition(bbox)}&min=2/1/1/1&nktj=${nktj}`;
}

/**
 * Разобрать ссылку: ключи трека и положение карты.
 *
 * `nktl` может быть и в hash-части (`#nktl=…`), и в пути
 * `tracks.nakarte.me/track/<id>` — форма принимает оба вида. Ключи
 * проверяются по base64url: всё остальное в чужой адрес не подставляем.
 */
function parseTrackParts(raw: string): TrackLinkParts | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }

  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  const keys: string[] = [];
  let position: string | null = null;

  if (host === 'tracks.nakarte.me') {
    const id = /^\/track\/([A-Za-z0-9_-]+)\/?$/.exec(url.pathname)?.[1];
    if (id !== undefined) keys.push(id);
  }

  const hash = url.hash.replace(/^#/, '');

  for (const part of hash.split('&')) {
    if (part.startsWith('m=')) {
      const value = part.slice(2).trim();
      if (position === null && /^[\d.,/-]+$/.test(value)) position = value;
      continue;
    }

    if (!part.startsWith('nktl=')) continue;

    for (const value of part.slice(5).split('/')) {
      const key = value.trim();
      if (/^[A-Za-z0-9_-]+$/.test(key) && !keys.includes(key)) keys.push(key);
    }
  }

  return { keys, position };
}

import { BadRequestException } from '@nestjs/common';

import { TRACK_URL_MAX } from './trip-tracks.types';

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
 * Собрать ссылку nakarte с треками похода.
 *
 * По документации nakarte список `nktl` разделяется `/`, и в одном
 * параметре можно передать несколько ключей (интерфейс такие ссылки
 * не делает, но понимает). Поэтому карта показывает все одобренные треки
 * сразу, а не по одному.
 *
 * Если ключей нет вовсе — фрейм не нужен: `null`. Положение карты берём
 * из первой ссылки, где оно есть: у `tracks.nakarte.me/track/<id>` его нет,
 * и карта откроется там, где nakarte решит сам.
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

    if (position === null && parts.position !== null) {
      position = parts.position;
    }
  }

  if (keys.length === 0) return null;

  const hash = [
    position === null ? null : `m=${position}`,
    `nktl=${keys.join('/')}`,
  ]
    .filter((part): part is string => part !== null)
    .join('&');

  return `https://nakarte.me/#${hash}`;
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

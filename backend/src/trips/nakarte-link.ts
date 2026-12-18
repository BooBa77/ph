/**
 * Разбор ссылки nakarte.me (05.12.2026).
 *
 * Формат — `#m=<зум>/<широта>/<долгота>&...` (docs.nakarte.me/hashParams).
 * Фрагмент после `#` на сервер nakarte не уходит, поэтому разбор локальный:
 * сеть не нужна, и в проде это работает так же.
 *
 * `m` — центр карты. Человек ставит объект в центр и копирует адрес; этого
 * достаточно, чтобы получить точку. `nktp` — путевая точка: у неё в адресе
 * есть и подпись. Картографу подпись не нужна (он уточняет существующий
 * объект), а исследователю — нужна: по ней можно назвать новый объект,
 * если человек не вписал имя руками.
 *
 * Парсер общий для книги XLSX и для обеих новых ручек. Две копии разошлись
 * бы на первом же изменении формата nakarte, и одна из них молча перестала
 * бы понимать ссылки.
 */
export interface NakarteLink {
  lat: number;
  lng: number;
  /** Зум из `m=…`; `null`, если его нет или он вне диапазона 1…19. */
  zoom: number | null;
  /** Подпись единственной путевой точки `nktp`, если она есть. */
  name: string | null;
  /** Первая путевая точка `nktp` с координатами; `null`, если точек нет. */
  point: { lat: number; lng: number; name: string | null } | null;
  /** Сколько путевых точек `nktp` было в ссылке. */
  pointCount: number;
  /**
   * Идентификатор трека `nktl` (05.12.2026).
   *
   * Это не имя и не координата: `nktl` — ключ на `tracks.nakarte.me`,
   * и имя/точку можно узнать только сетевым запросом и разбором protobuf.
   * Сам парсер остаётся сетевым-нейтральным: он только достаёт ключ,
   * а ходит за треком отдельный сервис.
   */
  trackId: string | null;
}

interface NakartePoint {
  lat: number;
  lng: number;
  name: string | null;
}

/**
 * Прочитать ссылку. Ошибки складываются в `errors` теми же словами, что
 * видит человек в книге обмена; `null` — ссылку разобрать нельзя.
 */
export function parseNakarteLink(
  text: string | null,
  errors: string[],
): NakarteLink | null {
  if (text === null || text.trim() === '') return null;

  const raw = text.trim();
  const withScheme = /^[a-z][a-z\d+.-]*:\/\//i.test(raw)
    ? raw
    : `https://${raw}`;

  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    errors.push(`nakarte.me: «${text}» — не похоже на ссылку`);
    return null;
  }

  const host = url.hostname.toLowerCase();
  if (host !== 'nakarte.me' && !host.endsWith('.nakarte.me')) {
    errors.push(`nakarte.me: «${text}» — ссылка должна вести на nakarte.me`);
    return null;
  }

  const hash = url.hash.replace(/^#/, '');
  const parts = hash.split('&');
  const position = parts
    .find((part) => part.startsWith('m='))
    ?.slice(2)
    .split('/');

  if (!position || position.length < 3 || !position[1] || !position[2]) {
    errors.push(
      `nakarte.me: в ссылке нет положения «m=зум/широта/долгота» — скопируйте адрес из карты целиком`,
    );
    return null;
  }

  const lat = Number(position[1].replace(',', '.'));
  const lng = Number(position[2].replace(',', '.'));

  if (!Number.isFinite(lat) || lat < -90 || lat > 90) {
    errors.push(`nakarte.me: широта «${position[1]}» вне диапазона -90…90`);
    return null;
  }
  if (!Number.isFinite(lng) || lng < -180 || lng > 180) {
    errors.push(`nakarte.me: долгота «${position[2]}» вне диапазона -180…180`);
    return null;
  }

  const zoom = Number(position[0]);
  const points = parts
    .filter((part) => part.startsWith('nktp='))
    .map((part) => parsePoint(part.slice(5)))
    .filter((point): point is NakartePoint => point !== null);

  return {
    lat,
    lng,
    zoom: Number.isInteger(zoom) && zoom >= 1 && zoom <= 19 ? zoom : null,
    name: points.length === 1 ? points[0].name : null,
    point: points[0] ?? null,
    pointCount: points.length,
    trackId: parseTrackId(parts),
  };
}

/**
 * `nktl=<url-safe base64>` — ключ трека на nakarte.
 *
 * Ключ состоит из символов base64url; всё остальное — мусор, и в URL
 * к чужому серверу его лучше не подставлять. Несколько `nktl` в ссылке
 * (склеенный трек) не поддерживаем: неясно, чьё имя брать, — пусть имя
 * впишут руками.
 */
function parseTrackId(parts: string[]): string | null {
  const values = parts
    .filter((part) => part.startsWith('nktl='))
    .map((part) => part.slice(5).trim())
    .filter((value) => /^[A-Za-z0-9_-]+$/.test(value));

  return values.length === 1 ? values[0] : null;
}

/**
 * `nktp=широта/долгота/имя`. Имя — последним и может быть пустым.
 *
 * Битый процент в имени не должен ронять разбор всей ссылки: координаты
 * важнее подписи, поэтому имя тогда остаётся пустым. Декодируем `%20`,
 * а `+` считаем пробелом — так его кодируют некоторые клиенты.
 */
function parsePoint(raw: string): NakartePoint | null {
  const parts = raw.split('/');
  if (parts.length < 2) return null;

  const lat = Number(parts[0].replace(',', '.'));
  const lng = Number(parts[1].replace(',', '.'));
  if (!Number.isFinite(lat) || lat < -90 || lat > 90) return null;
  if (!Number.isFinite(lng) || lng < -180 || lng > 180) return null;

  const rawName = parts.slice(2).join('/');
  let name = rawName.replace(/\+/g, ' ');

  try {
    name = decodeURIComponent(name);
  } catch {
    name = '';
  }

  name = name.trim();

  return { lat, lng, name: name === '' ? null : name };
}

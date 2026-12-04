/**
 * Координаты объектов «Природы Байкала» → справочник `objects`.
 *
 * Заказчик: в разделе «Объекты» главное — GPS-координаты. Массово обходить
 * 4213 страниц объектов нельзя (сайт старый, троттлинг, минуты на страницу),
 * поэтому источник другой:
 *
 * 1. **Схема района** — `/<region>/map/data.js`: все объекты района с `x,y`
 *    на схеме. Константы пересчёта и формула `latlong` лежат в
 *    `mapg.shtml?rg=<region>&xy=<x>,<y>`; запросов по числу районов, а не
 *    объектов. Результат — **приближение в сотни метров** (`scheme`), и это
 *    честно помечается в интерфейсе.
 * 2. **Страница объекта** — `obj.shtml?obj=<section>&id=<slug>`. В массиве
 *    `addnm` бывает «Точное положение»: либо сразу `mapg...ll=<lat>,<lng>`,
 *    либо `gpsfile.shtml?obj=…&id=…` — список GPS-точек, у которого есть
 *    `.wpt`-файл (OziExplorer, WGS 84). Такие точки — `exact`.
 *
 * **Точные координаты не затираются приближёнными.** Запрос обновляет
 * пустые значения и может поднять `scheme` до `exact`; обратного не бывает:
 * человек в горах поверит «точно» сильнее, чем «≈», и понизить точность
 * молча нельзя.
 *
 * ## Почему сначала точные, а не «схема на всё»
 *
 * Схема даёт ошибку до ~350 м (проверено на `low_ishunda` и `108120`,
 * журнал `2026-12-03-infra-hygiene.md`). Для карточки этого достаточно,
 * для навигации — нет. Если у объекта есть точная точка, она лучше по
 * определению, и брать вместо неё приближение было бы вредительством.
 * Но и тянуть точные массово нельзя: это по странице на объект. Поэтому
 * по умолчанию точные берутся только при явном выборе объектов
 * (`--object`/`--slug`/`--region`), а `--all` — только схема (или `--exact`).
 *
 * ## Кэш
 *
 * Ответы сохраняются в `scripts/data/nature/map/<region>/` и повторный
 * запуск в сеть не ходит. Это не оптимизация ради скорости: сайт отвечает
 * отказом на частые запросы, и лишний прогон — это лишний шанс получить
 * отказ на весь район. `--refresh` качает заново осознанно.
 *
 * ## Запуск
 *
 * ```sh
 * # один объект — так сделано в этой сессии (Мунку-Сардык, id 1774)
 * node scripts/nature-coords.mjs --object=1774
 *
 * # повторно, только из кэша (сеть не трогаем)
 * node scripts/nature-coords.mjs --object=1774 --offline
 *
 * # весь справочник: только схема, без страниц объектов
 * node scripts/nature-coords.mjs --all
 * ```
 *
 * Без фильтра или `--all` скрипт ничего не делает: молча обновить весь
 * справочник — не то, чего ждёшь от запуска «посмотреть».
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';

import pg from 'pg';

const SITE = 'https://nature.baikal.ru';

/** Кэш ответов. Путь от каталога backend. */
const CACHE_DIR = 'scripts/data/nature/map';

/**
 * Пауза между запросами к сайту по умолчанию.
 *
 * Сайт отвечает отказом, если частить (проверено: ~35 частых запросов и
 * он перестаёт отвечать). Здесь запросов единицы, но правило то же:
 * 2.5 секунды на объект/район — это дёшево, а бан на полдня — нет.
 */
const DEFAULT_DELAY_MS = 2500;

/**
 * Старый сайт иногда не отвечает вовсе. Без таймаута один зависший запрос
 * останавливает массовый проход; 30 секунд с запасом покрывают медленный
 * ответ, но не дают висеть вечно.
 */
const FETCH_TIMEOUT_MS = 30_000;

/**
 * Подпись запросов — только ASCII: `fetch` (undici) не пропускает
 * не-ASCII в заголовках, а кириллица в User-Agent валит запрос целиком.
 */
const USER_AGENT = 'PeakHunter/1.0 (nature reference importer)';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ─────────────────────────── разбор ───────────────────────────

/** Раскодировать сущности, которые встречаются в именах схемы. */
function decodeEntities(text) {
  return text
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&laquo;/g, '«')
    .replace(/&raquo;/g, '»')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Разобрать `/<region>/map/data.js`.
 *
 * Устройство: `objs=new Array(new Array('peak','пик ','Вершины',
 * new Array(0, A('Мунку-Сардык, 3491&nbsp;м','munku',304,1384), …)))`.
 * Группы разделов разделены `new Array('`, записи — `A(имя, слаг, x, y, …)`.
 * У линий (реки, хребты) после `y` идут ещё пары `x,y`; первая пара — точка
 * объекта, остальные — контур, поэтому берём первую.
 *
 * Группа `mark` (отметки высоты) сюда же попадает, но у неё первым аргументом
 * `A` идёт высота числом, а не имя; такие записи отсеиваются требованием
 * строкового имени и слага. Нам нужны только объекты справочника.
 */
export function parseMapData(text) {
  const start = text.indexOf("objs=new Array(");
  if (start < 0) return [];

  const objects = [];

  for (const chunk of text.slice(start).split(/new Array\('/).slice(1)) {
    const head = chunk.match(/^([^']*)','([^']*)','([^']*)'/);
    if (!head) continue;

    const [, section] = head;
    const entries = chunk.matchAll(
      /A\('([^']*)','([^']*)',\s*(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)/g,
    );

    for (const entry of entries) {
      const [, rawName, slug, rawX, rawY] = entry;
      const x = Number(rawX);
      const y = Number(rawY);
      if (!slug || !Number.isFinite(x) || !Number.isFinite(y)) continue;

      objects.push({
        section,
        slug,
        name: decodeEntities(rawName),
        x,
        y,
      });
    }
  }

  return objects;
}

/**
 * Вытащить константы пересчёта из `mapg.shtml`.
 *
 * В ответе они лежат одной строкой:
 * `var x0=100.498, y0=52.002, mas=44.72…, masY=0.000203…, masX=0.014738…,
 * ang=0, m2=0, m3=0, m4=-0.005, m5=0;`
 *
 * `ox`/`oy` в формуле страницы не участвуют (они уже вычтены до вызова
 * `latlong`), но в части районов встречаются в ответе; если появятся —
 * учитываем.
 */
export function parseMapConstants(html) {
  // Числа бывают в экспоненциальной записи: у `bratsk` и
  // `baikalolenskii` `m2=1.5e-05`, `m3=1e-05`. Без `eE` константы
  // не разбирались, и объекты этих районов оставались без координат.
  const match = html.match(
    /var\s+x0=([-+\d.eE]+),\s*y0=([-+\d.eE]+),\s*mas=([-+\d.eE]+),\s*masY=([-+\d.eE]+),\s*masX=([-+\d.eE]+),\s*ang=([-+\d.eE]+),\s*m2=([-+\d.eE]+),\s*m3=([-+\d.eE]+),\s*m4=([-+\d.eE]+),\s*m5=([-+\d.eE]+)/,
  );
  if (!match) return null;

  const [x0, y0, mas, masY, masX, ang, m2, m3, m4, m5] = match
    .slice(1)
    .map(Number);

  if (![x0, y0, mas, masY, masX, ang, m2, m3, m4, m5].every(Number.isFinite)) {
    return null;
  }

  return { x0, y0, mas, masY, masX, ang, m2, m3, m4, m5 };
}

/**
 * Пересчитать `x,y` схемы в широту/долготу.
 *
 * Формула скопирована из `latlong` на странице `mapg.shtml` дословно:
 *
 * ```js
 * x = xp*cos(ang) + yp*sin(ang);
 * y = yp*cos(ang) - xp*sin(ang);
 * y -= x*m4;
 * dx = (x - y*m3) / (mas + m5*y);
 * dy = y + m2*y*dx;
 * lat = y0 - dy*masY;
 * lng = dx*masX + x0;
 * ```
 *
 * Угол `ang` на сайте — в градусах (в проверенных районах 0, но формула
 * общая), поэтому переводим.
 */
export function projectToLatLng(x, y, constants) {
  const c = constants;
  const rad = (c.ang * Math.PI) / 180;

  const xr = x * Math.cos(rad) + y * Math.sin(rad);
  const yr = y * Math.cos(rad) - x * Math.sin(rad);
  const y2 = yr - xr * c.m4;
  const dx = (xr - y2 * c.m3) / (c.mas + c.m5 * y2);
  const dy = y2 + c.m2 * y2 * dx;

  return {
    lat: c.y0 - dy * c.masY,
    lng: dx * c.masX + c.x0,
  };
}

/**
 * Блок `addnm` страницы объекта — только его собственные ссылки.
 *
 * Искать `ll=` по всей странице нельзя: в шапке и подвале бывают ссылки
 * на карту района, и координата «соседа» в карточке хуже пустой.
 */
function addnmBlock(html) {
  const start = html.indexOf('addnm=new Array');
  if (start < 0) return html;

  const end = html.indexOf('</SCRIPT>', start);
  return html.slice(start, end > start ? end : undefined);
}

/**
 * Найти точные координаты в массиве `addnm` страницы объекта.
 *
 * Два вида:
 * - `mapg.shtml?rg=…&ll=51.806789,100.546688,13` — координаты прямо в ссылке;
 * - `gpsfile.shtml?obj=peak&id=munku` — список GPS-точек, за ним идём в `.wpt`.
 *
 * **«Географическое положение» — тоже точное.** До 04.12.2026 разбор искал
 * только подпись «Точное положение»; у большинства объектов сайт кладёт
 * `ll=` в пункт «Географическое положение», и такие объекты оставались
 * без координат, хотя точка в ссылке была (пример — `peak/korotoy`).
 *
 * Если ни `ll`, ни GPS-файла нет — `null`, и остаётся схема.
 */
export function parseExactRef(html) {
  const block = addnmBlock(html);

  const ll = block
    .replace(/&amp;/g, '&')
    .match(/mapg?\.shtml\?[^']*?[?&]ll=(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/);
  if (ll) {
    return { lat: Number(ll[1]), lng: Number(ll[2]) };
  }

  // Прямая ссылка на `.wpt` тоже бывает в «Географическом положении»:
  // `gpsfiles/peaks/kuitun.wpt` (пример — `peak/kuitun`, район olha).
  const directWpt = block.match(/(gpsfiles\/[^'"\s>]+\.wpt)/i);
  if (directWpt) {
    return { wpt: directWpt[1] };
  }

  const match = block.match(/'Точное положение','([^']+)'/);
  if (!match) return null;

  const href = match[1];
  if (href.includes('gpsfile.shtml')) {
    return { gpsfile: href };
  }

  return null;
}

/**
 * Взять `x,y` со схемы из ссылки страницы объекта.
 *
 * В `addnm` бывает `scheme.shtml?srg=<район>&xy=<x>,<y>` (или `map.shtml`):
 * это та же схема района, но точка уже посчитана сайтом. Нужна, когда
 * слага нет в `data.js`: импортёр по схеме объект не находит, а страница
 * знает его `x,y`. Источник всё равно приближённый (`scheme`), не точный.
 */
export function parseSchemeRef(html) {
  const block = addnmBlock(html);

  for (const match of block.matchAll(/(?:scheme|map)\.shtml\?([^']+)/g)) {
    const params = new URLSearchParams(match[1].replace(/&amp;/g, '&'));
    const region = params.get('srg') ?? params.get('rg');
    const xy = params.get('xy');
    if (!region || !xy) continue;

    const [x, y] = xy.split(',').map(Number);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;

    return { region, x, y };
  }

  return null;
}

/**
 * Разобрать `.wpt` (OziExplorer Waypoint File, WGS 84).
 *
 * Строка: `3,MUNKUSARD,51.718860,100.597030,38911.43,62,1,4,…`.
 * Первое поле — номер точки, второе — имя, третье и четвёртое — широта
 * и долгота. Высота в файле не хранится (там дата OziExplorer), её даёт
 * HTML-список `gpsfile.shtml`.
 */
export function parseWpt(text) {
  const points = [];

  for (const line of text.split(/\r?\n/)) {
    const fields = line.split(',');
    if (fields.length < 4 || !/^\s*\d+\s*$/.test(fields[0])) continue;

    const name = fields[1].trim();
    const lat = Number(fields[2]);
    const lng = Number(fields[3]);
    if (!name || !Number.isFinite(lat) || !Number.isFinite(lng)) continue;

    points.push({ name, lat, lng });
  }

  return points;
}

/**
 * Высоты точек из HTML-списка `gpsfile.shtml`:
 * `<LI> MUNKUSARD, 3497 м. (Мунку-сардык) …`.
 */
export function parseGpsHeights(html) {
  const heights = [];

  for (const match of html.matchAll(/<LI>\s*([^,<]+),\s*(\d+)\s*м\./gi)) {
    heights.push({ name: match[1].trim(), height: Number(match[2]) });
  }

  return heights;
}

/**
 * Выбрать точку объекта среди GPS-точек.
 *
 * Правило: **самая высокая**. У вершины это и есть вершина (у Мунку-Сардык
 * сайт даёт две близкие точки 3497 и 3502 м), у перевала — верхняя точка,
 * у скальника — верх обрыва. Если высот нет — первая точка файла: она
 * у сайта главная.
 */
export function pickHighestPoint(points, heights) {
  if (points.length === 0) return null;

  const byName = new Map(heights.map((item) => [item.name, item.height]));

  return points.reduce((best, point) => {
    const height = byName.get(point.name) ?? -Infinity;
    const bestHeight = byName.get(best.name) ?? -Infinity;
    return height > bestHeight ? point : best;
  });
}

// ─────────────────────────── сеть и кэш ───────────────────────────

/** Прочитать файл кэша, если он есть: `null` — качать. */
function readCache(relativePath) {
  const fullPath = join(CACHE_DIR, relativePath);
  return existsSync(fullPath) ? readFileSync(fullPath) : null;
}

function writeCache(relativePath, buffer) {
  const fullPath = join(CACHE_DIR, relativePath);
  mkdirSync(dirname(fullPath), { recursive: true });
  writeFileSync(fullPath, buffer);
}

/**
 * Забрать страницу с кэшем и одной повторной попыткой.
 *
 * Ответ сохраняется **сырым** (windows-1251), а декодируется при разборе:
 * кэш должен пережить смену правил разбора, поэтому в нём байты сайта,
 * а не результат.
 */
async function fetchCached(relativePath, url, options) {
  const cached = options.refresh ? null : readCache(relativePath);
  if (cached) return cached;

  if (options.offline) {
    throw new Error(`Нет в кэше: ${relativePath} (нужен запуск с сетью)`);
  }

  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      const response = await fetch(url, {
        headers: { 'User-Agent': USER_AGENT },
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);

      const buffer = Buffer.from(await response.arrayBuffer());
      writeCache(relativePath, buffer);
      await sleep(options.delay);
      return buffer;
    } catch (error) {
      if (attempt === 2) throw error;
      console.warn(`  ${url} — ${error.message}, повтор через 5 с`);
      await sleep(5000);
    }
  }

  return null;
}

/** Декодировать windows-1251: сайт старый, UTF-8 в нём нет. */
function decode(buffer) {
  return new TextDecoder('windows-1251').decode(buffer);
}

// ─────────────────────────── база ───────────────────────────

/**
 * Прочитать объекты, у которых есть ссылка и родитель.
 *
 * Район и слаг берутся из `url`, а не из имени: имя меняется, ссылка —
 * нет. `parent.url` даёт код района (`/munku`), `obj.shtml?obj=peak&id=munku`
 * — раздел и слаг.
 */
async function loadObjects(client, filters) {
  const rows = (
    await client.query(
      `SELECT o.id, o.name, o.type, o.latitude, o.longitude, o.coord_source,
              o.url, p.url AS parent_url, p.name AS parent_name
         FROM objects o
         JOIN objects p ON p.id = o.parent_id
        WHERE o.url IS NOT NULL AND p.url IS NOT NULL
        ORDER BY o.id`,
    )
  ).rows;

  const ids = new Set(filters.ids);
  const slugs = new Set(filters.slugs);
  const regions = new Set(filters.regions);

  const selected = [];

  for (const row of rows) {
    let section;
    let slug;
    try {
      const url = new URL(row.url);
      section = url.searchParams.get('obj');
      slug = url.searchParams.get('id');
    } catch {
      continue;
    }

    const region = row.parent_url.split('/').filter(Boolean).pop();
    if (!section || !slug || !region) continue;

    if (ids.size > 0 && !ids.has(row.id)) continue;
    if (slugs.size > 0 && !slugs.has(slug)) continue;
    if (regions.size > 0 && !regions.has(region)) continue;

    selected.push({ ...row, region, section, slug });
  }

  return selected;
}

// ─────────────────────────── запуск ───────────────────────────

function parseArgs(argv) {
  const args = {
    ids: [],
    slugs: [],
    regions: [],
    all: false,
    exact: null,
    refresh: false,
    offline: false,
    dryRun: false,
    delay: DEFAULT_DELAY_MS,
  };

  for (const arg of argv) {
    const [key, value] = arg.replace(/^--/, '').split('=');
    if (key === 'object' && value) args.ids.push(...value.split(','));
    if (key === 'slug' && value) args.slugs.push(...value.split(','));
    if (key === 'region' && value) args.regions.push(...value.split(','));
    if (key === 'delay' && value) args.delay = Number(value);
    if (key === 'all') args.all = true;
    if (key === 'exact') args.exact = true;
    if (key === 'scheme-only') args.exact = false;
    if (key === 'refresh') args.refresh = true;
    if (key === 'offline') args.offline = true;
    if (key === 'dry-run') args.dryRun = true;
  }

  // По умолчанию точные координаты берём только при явном выборе:
  // массовый прогон иначе означал бы страницу на каждый объект.
  if (args.exact === null) args.exact = args.ids.length > 0 || args.slugs.length > 0;

  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));

  if (!args.all && args.ids.length === 0 && args.slugs.length === 0 && args.regions.length === 0) {
    console.error(
      'Укажи, что обновлять: --object=<id>, --slug=<слаг>, --region=<район> или --all.',
    );
    console.error('Без фильтра скрипт молчит: массовая запись — осознанное действие.');
    process.exit(2);
  }

  const url = process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL;
  if (!url) {
    console.error('Нужен MIGRATION_DATABASE_URL или DATABASE_URL');
    process.exit(2);
  }

  const client = new pg.Client({ connectionString: url });
  await client.connect();

  const objects = await loadObjects(client, args);

  console.log(`Отобрано объектов: ${objects.length}`);

  const report = {
    exact: 0,
    scheme: 0,
    kept: 0,
    slugMismatch: 0,
    updated: 0,
    failed: 0,
  };

  /** Кэш схем и констант по районам: один запрос на район. */
  const regions = new Map();

  try {
    for (const object of objects) {
      const label = `${object.section}/${object.slug} · ${object.name}`;

      let region = regions.get(object.region);
      if (!region) {
        region = { objects: null, constants: null };
        regions.set(object.region, region);
      }

      try {
        // Схема района и константы — один раз на район.
        if (region.objects === null) {
          const buffer = await fetchCached(
            `${object.region}/data.js`,
            `${SITE}/${object.region}/map/data.js`,
            args,
          );
          region.objects = parseMapData(decode(buffer));
        }

        const entry = region.objects.find(
          (item) => item.section === object.section && item.slug === object.slug,
        );

        if (region.constants === null) {
          // `xy` в адресе нужен странице, чтобы посчитать точку; константы
          // от него не зависят, но подставляем координаты объекта — так
          // ответ остаётся осмысленным, если сайт начнёт что-то проверять.
          const xy = entry ? `${entry.x},${entry.y}` : '0,0';
          const buffer = await fetchCached(
            `${object.region}/mapg.html`,
            `${SITE}/mapg.shtml?rg=${object.region}&xy=${xy}&obj=${object.section}&id=${object.slug}`,
            args,
          );
          region.constants = parseMapConstants(decode(buffer));
          if (!region.constants) {
            throw new Error('константы пересчёта не найдены в mapg.shtml');
          }
        }

        // Точные координаты: страница объекта и GPS-точки, только при
        // явном выборе (или --exact).
        let exact = null;
        if (args.exact) {
          const page = await fetchCached(
            `${object.region}/obj-${object.section}-${object.slug}.html`,
            `${SITE}/obj.shtml?obj=${object.section}&id=${object.slug}`,
            args,
          );
          const ref = parseExactRef(decode(page));

          if (ref?.lat !== undefined) {
            exact = { lat: ref.lat, lng: ref.lng, source: 'll' };
          } else if (ref?.wpt) {
            const wpt = await fetchCached(
              `${object.region}/${ref.wpt.split('/').pop()}`,
              new URL(`/${ref.wpt}`, SITE).href,
              args,
            );
            const point = pickHighestPoint(parseWpt(decode(wpt)), []);

            if (point) {
              exact = {
                lat: point.lat,
                lng: point.lng,
                source: `wpt:${point.name}`,
              };
            }
          } else if (ref?.gpsfile) {
            const gpsPage = await fetchCached(
              `${object.region}/gps-${object.section}-${object.slug}.html`,
              new URL(ref.gpsfile, SITE).href,
              args,
            );
            const gpsHtml = decode(gpsPage);
            const wptPath = gpsHtml.match(/HREF=(?:["']?)(gpsfiles\/[^\s"'>]+\.wpt)/i)?.[1];

            if (wptPath) {
              const wpt = await fetchCached(
                `${object.region}/${wptPath.split('/').pop()}`,
                new URL(`/${wptPath}`, SITE).href,
                args,
              );
              const point = pickHighestPoint(
                parseWpt(decode(wpt)),
                parseGpsHeights(gpsHtml),
              );
              if (point) {
                exact = { lat: point.lat, lng: point.lng, source: `wpt:${point.name}` };
              }
            }
          }
        }

        let result;
        if (exact) {
          result = { lat: exact.lat, lng: exact.lng, source: 'exact', note: exact.source };
          report.exact += 1;
        } else if (entry) {
          const projected = projectToLatLng(entry.x, entry.y, region.constants);
          result = { lat: projected.lat, lng: projected.lng, source: 'scheme' };
          report.scheme += 1;
        } else {
          report.slugMismatch += 1;
          console.log(`  ${label}: нет на схеме района — слаг не совпал`);
          continue;
        }

        // Не затираем точное приближённым и не трогаем уже заполненное
        // точное. Приближение можно поднять до точного — это не потеря.
        const keep =
          object.latitude !== null &&
          !(object.coord_source === 'scheme' && result.source === 'exact');

        if (keep) {
          report.kept += 1;
          console.log(
            `  ${label}: уже есть (${object.coord_source}) — не трогаем`,
          );
          continue;
        }

        if (!args.dryRun) {
          await client.query(
            `UPDATE objects
                SET latitude = $2, longitude = $3, coord_source = $4
              WHERE id = $1
                AND (latitude IS NULL OR coord_source = 'scheme')`,
            [object.id, result.lat.toFixed(6), result.lng.toFixed(6), result.source],
          );
        }

        report.updated += 1;
        console.log(
          `  ${label}: ${result.lat.toFixed(6)}, ${result.lng.toFixed(6)} (${result.source}${
            result.note ? `, ${result.note}` : ''
          })${args.dryRun ? ' — dry-run' : ''}`,
        );
      } catch (error) {
        report.failed += 1;
        console.error(`  ${label}: ${error.message}`);
      }
    }
  } finally {
    await client.end();
  }

  console.log('');
  console.log(
    `Точных: ${report.exact}, по схеме: ${report.scheme}, уже было: ${report.kept}, ` +
      `без координат (слаг не совпал): ${report.slugMismatch}, ` +
      `записано: ${report.updated}, ошибок: ${report.failed}`,
  );
}

/** Запуск — только при прямом вызове: импорт не должен лезть в сеть и базу. */
const isDirectRun =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(process.argv[1]).href;

if (isDirectRun) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}

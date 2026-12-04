/**
 * Полный сбор объектов «Природы Байкала» — свежий снимок сайта.
 *
 * Зачем отдельно от `nature-import.mjs`. Тот собирал справочник по районам
 * и типам (22 района × 14 типов = 308 запросов) и складывал результат
 * в `<раздел>.json`. Здесь другая задача: **один снимок всего сайта**,
 * чтобы сравнить его с нашей базой и увидеть, что появилось, а что
 * потерялось. Страница района `objs.shtml?rg=<район>` отдаёт **все** объекты
 * района сразу, по всем типам, поэтому весь сайт — это 28 запросов,
 * а не 308 и тем более не 4200 страниц объектов.
 *
 * ## Координаты
 *
 * Для точечных типов (вершина, перевал, водопад, скальник, пещера) сразу
 * считается положение по схеме района: `/<район>/map/data.js` плюс
 * константы из `mapg.shtml`. Это **приближение в сотни метров** и оно так
 * и помечается (`coordSource: 'scheme'`). Точные координаты лежат
 * на страницах объектов, в ссылке «Географическое положение»:
 * `mapg.shtml?…&ll=<широта>,<долгота>,13`. Это страница на объект, поэтому
 * по умолчанию они не собираются; `--exact` добавляет проход по страницам
 * для тех точечных объектов, у которых координат ещё нет, `--exact=all` —
 * для всех (приближение заменяется точным, обратного не бывает).
 * Почему так — `docs/ph/topics/objects.md`.
 *
 * ## Кэш и троттлинг
 *
 * Старый сайт отвечает отказом на частые запросы, поэтому пауза по
 * умолчанию — 2500 мс, а каждый ответ ложится в кэш **сырыми байтами**
 * (`scripts/data/nature/site/`, `scripts/data/nature/map/`). Повторный
 * запуск в сеть не ходит, пока кэш на месте; `--refresh` качает заново
 * осознанно. Кэш в git не входит: там чужие страницы.
 *
 * ## Запуск
 *
 * ```sh
 * cd backend
 * node scripts/nature-site.mjs                 # собрать (из кэша, где есть)
 * node scripts/nature-site.mjs --refresh       # перекачать всё
 * node scripts/nature-site.mjs --offline       # только кэш, без сети
 * node scripts/nature-site.mjs --delay=3000    # пауза больше
 * node scripts/nature-site.mjs --exact         # + точные координаты без схемы
 * node scripts/nature-site.mjs --exact=all     # + точные координаты всем точечным
 * ```
 *
 * Результат — `scripts/data/nature/site-objects.json`. Его читает админка
 * (`OBJECTS_SITE_SNAPSHOT`, книга обмена), `nature-compare.mjs` (сверка
 * с базой) и `nature-orphans.mjs`. На проде снимок обновляет недельный cron
 * (`deploy/nature-weekly.sh`); в базу этот скрипт не пишет.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';

import {
  parseExactRef,
  parseMapConstants,
  parseMapData,
  parseSchemeRef,
  parseWpt,
  pickHighestPoint,
  projectToLatLng,
} from './nature-coords.mjs';

const SITE = 'https://nature.baikal.ru';

/** Снимок сайта. */
const OUTPUT = 'scripts/data/nature/site-objects.json';
/** Кэш страниц районов. */
const CACHE_DIR = 'scripts/data/nature/site';
/** Кэш схем и констант — тот же, что у `nature-coords.mjs`. */
const MAP_CACHE_DIR = 'scripts/data/nature/map';

const DEFAULT_DELAY_MS = 2500;

/**
 * Старый сайт иногда не отвечает вовсе: без таймаута один зависший
 * запрос останавливает весь проход на неопределённое время (проверено
 * 04.12.2026 — сбор встал на десятой странице объекта).
 */
const FETCH_TIMEOUT_MS = 30_000;

const USER_AGENT = 'PeakHunter/1.0 (nature reference importer)';

/**
 * Раздел сайта → канонический тип заказчика.
 *
 * Как и в `nature-import.mjs`: `skala` — это «скальник», а не «скала»,
 * так его называют в Прибайкалье. «Водопад» — раздел `waterfall`, в нём же
 * лежат пороги и шиверы, но на странице района они размечены отдельными
 * классами (`porog`, `shivera`), а не `waterfall`; поэтому в снимке они
 * не смешиваются.
 */
export const SITE_TYPES = {
  river: 'река',
  pass: 'перевал',
  peak: 'вершина',
  lake: 'озеро',
  waterfall: 'водопад',
  kanion: 'каньон',
  spring: 'источник',
  skala: 'скальник',
  hrebet: 'хребет',
  zaliv: 'залив',
  mys: 'мыс',
  island: 'остров',
  cave: 'пещера',
};

/**
 * Типы, для которых карта — точка (§заказчик 03.12.2026).
 *
 * Список один на весь проект: по нему рисуется карта, по нему же
 * разрешена ручная отметка «я здесь был». «Скала» заказчика — это
 * наш «скальник»; старое имя типа оставлено на случай старых данных.
 */
export const POINT_TYPES = [
  'вершина',
  'перевал',
  'водопад',
  'скальник',
  'скала',
  'пещера',
];

/**
 * Типы, для которых считается положение по схеме района. Озёра добавлены
 * 04.12.2026: заказчик попросил показать их на карте. Озеро — площадной
 * объект, поэтому координата — центр со схемы (`scheme`), а не GPS-точка;
 * точных страниц у озёр на сайте обычно нет, поэтому `collectExact` их
 * по-прежнему не обходит.
 */
export const SCHEME_TYPES = [...POINT_TYPES, 'озеро'];

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ─────────────────────────── разбор ───────────────────────────

/** Раскодировать сущности, которые встречаются в названиях. */
function decodeEntities(text) {
  return text
    .replace(/&nbsp;?/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&laquo;/g, '«')
    .replace(/&raquo;/g, '»')
    // Числовые сущности в именах тоже есть: «На&#769;ледный» — ударение.
    // Без этого в Excel и в админке поехал бы мусор вида «&#769;».
    .replace(/&#(\d+);/g, (_match, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_match, code) =>
      String.fromCodePoint(Number.parseInt(code, 16)),
    )
    .replace(/\s+/g, ' ')
    .trim();
}

/** «ходовое имя → каноническое»: правое имя основное, левые — псевдонимы. */
function splitAlias(name) {
  const parts = name.split(/\s*(?:→|&rarr;)\s*/);
  if (parts.length < 2) return { name, aliases: [] };

  return {
    name: parts[parts.length - 1].trim(),
    aliases: parts
      .slice(0, -1)
      .map((part) => part.trim())
      .filter(Boolean),
  };
}

/**
 * Технические страницы сайта: на район похожи адресом, но районом не являются.
 *
 * Меню сайта — обычные ссылки `<A HREF=/olha>Олхинское плато</A>`, без
 * мнемоники и без массива: в отличие от `objs.shtml`, разбирать здесь
 * нечего, кроме самих ссылок. Ссылки с точкой (`/reg.shtml`) и с параметром
 * (`/forum/?id=…`) под шаблон не подходят.
 */
const NON_REGION_LINKS = new Set([
  'reg',
  'objs',
  'scheme',
  'mats',
  'toponim',
  'forum',
  'authors',
  'structure',
  'text',
  'phtext',
  'phs',
  'find',
  'mapg',
  'gpsfile',
]);

/** Разобрать меню районов с `reg.shtml` (сырой HTML, windows-1251). */
export function parseRegionLinks(html) {
  const regions = [];
  const seen = new Set();

  for (const match of html.matchAll(
    /<A\s+HREF=\/?([a-z0-9_]+)\s*>([\s\S]*?)<\/A>/gi,
  )) {
    const code = match[1];
    if (NON_REGION_LINKS.has(code) || seen.has(code)) continue;

    const name = decodeEntities(match[2].replace(/<[^>]*>/g, ' '));
    if (!name || name === 'Карты') continue;

    seen.add(code);
    regions.push({ code, name });
  }

  return regions;
}

/**
 * Районы из справочника (`regions.json`), которых может не быть в меню.
 *
 * Шесть южных и восточных районов (Улан-Бургасы, Юг Бурятии, Усть-Илимск…)
 * в меню `reg.shtml` не выводятся, но страницы у них есть и в справочнике
 * они лежат. Если брать только меню, снимок потерял бы их объекты молча.
 */
function referenceRegions() {
  try {
    return JSON.parse(
      readFileSync(join('scripts/data/nature', 'regions.json'), 'utf8'),
    );
  } catch {
    return [];
  }
}

/**
 * Разобрать страницу района `objs.shtml?rg=<район>`.
 *
 * Массив `os=new Array(...)` устроен как на странице типа: группы по первой
 * букве, внутри — четвёрки «класс, слаг, имя, подпись типа». Класс здесь
 * настоящий (`peak`, `pass`, …), поэтому один запрос даёт объекты всех типов
 * района. Слаг может нести `&rg=<район>`; если его нет — берём район
 * страницы.
 *
 * Один и тот же объект может прийти дважды под разными именами (сайт так
 * помечает переименования): основным остаётся имя первой встречи, остальные
 * копятся псевдонимами.
 */
export function parseRegionPage(html, fallbackRegion) {
  const start = html.indexOf('os=new Array');
  if (start < 0) return [];

  const scriptEnd = html.indexOf('</script>', start);
  const block = html.slice(start, scriptEnd > start ? scriptEnd : undefined);

  /** `region|section|slug` → объект: ключ точнее, чем `region|slug`. */
  const byKey = new Map();

  for (const group of block.split('new Array(').slice(1)) {
    const values = group.match(/"([^"]*)"/g) ?? [];

    for (let i = 0; i + 3 < values.length; i += 4) {
      const siteClass = values[i].slice(1, -1);
      const type = SITE_TYPES[siteClass];
      if (!type) continue;

      const rawSlug = values[i + 1].slice(1, -1);
      const rawName = values[i + 2].slice(1, -1);

      const [slug, regionPart] = rawSlug.split('&rg=');
      const region = regionPart || fallbackRegion;
      if (!slug || !region) continue;

      const key = `${region}|${siteClass}|${slug}`;
      const { name, aliases } = splitAlias(decodeEntities(rawName));
      const existing = byKey.get(key);

      if (existing) {
        for (const alias of [name, ...aliases]) {
          if (alias !== existing.name && !existing.aliases.includes(alias)) {
            existing.aliases.push(alias);
          }
        }
        continue;
      }

      byKey.set(key, {
        region,
        section: siteClass,
        slug,
        name,
        aliases,
        type,
        url: `${SITE}/obj.shtml?obj=${siteClass}&id=${slug}`,
      });
    }
  }

  return [...byKey.values()];
}

// ─────────────────────────── сеть и кэш ───────────────────────────

function decode(buffer) {
  return new TextDecoder('windows-1251').decode(buffer);
}

function readCache(dir, relativePath) {
  const fullPath = join(dir, relativePath);
  return existsSync(fullPath) ? readFileSync(fullPath) : null;
}

function writeCache(dir, relativePath, buffer) {
  const fullPath = join(dir, relativePath);
  mkdirSync(dirname(fullPath), { recursive: true });
  writeFileSync(fullPath, buffer);
}

/**
 * Забрать страницу с кэшем, паузой и одной повторной попыткой.
 *
 * Кэш — сырые байты сайта (windows-1251), а не разобранный результат:
 * правила разбора могут поменяться, а страницы — нет.
 */
async function fetchCached({ dir, relativePath, url, delay, refresh, offline }) {
  const cached = refresh ? null : readCache(dir, relativePath);
  if (cached) return cached;

  if (offline) {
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
      writeCache(dir, relativePath, buffer);
      await sleep(delay);
      return buffer;
    } catch (error) {
      if (attempt === 2) throw error;
      console.warn(`  ${url} — ${error.message}, повтор через 5 с`);
      await sleep(5000);
    }
  }

  return null;
}

// ─────────────────────────── сбор ───────────────────────────

/**
 * Точные координаты из прошлого снимка.
 *
 * Снимок пересобирается с нуля, а схема района может «починиться» (например,
 * константы `bratsk`/`baikalolenskii` перестали быть нечитаемыми). Тогда
 * объект, у которого уже была точная точка, получил бы приближение и потерял
 * `exact`. Точное не понижается: переносим его по ссылке объекта.
 */
function loadPreviousExact() {
  if (!existsSync(OUTPUT)) return new Map();

  try {
    const previous = JSON.parse(readFileSync(OUTPUT, 'utf8'));
    const exact = new Map();

    for (const object of previous.objects ?? []) {
      if (
        object.coordSource === 'exact' &&
        object.url &&
        object.latitude !== undefined
      ) {
        exact.set(object.url, object);
      }
    }

    return exact;
  } catch {
    return new Map();
  }
}

/**
 * Точные координаты со страниц объектов.
 *
 * `mode = 'missing'` — только объекты без координат (на 03.12.2026 их 339):
 * у большинства ссылка «Географическое положение» содержит `ll=`;
 * `mode = 'all'` — все точечные, и найденное точное заменяет приближение
 * (обратного не бывает: `exact` не понижается до `scheme`).
 *
 * Кэш — тот же, что у `nature-coords.mjs`: `map/<район>/obj-…html`.
 * Повторный запуск читает страницы с диска и не ходит в сеть, поэтому
 * прерванный проход можно продолжить, не качая заново.
 */
async function collectExact(pointObjects, schemes, options, mode) {
  const targets = pointObjects.filter(
    (object) => mode === 'all' || object.latitude === undefined,
  );
  const report = {
    targets: targets.length,
    exact: 0,
    pageScheme: 0,
    keptScheme: 0,
    gpsfile: 0,
    none: 0,
    failed: 0,
  };

  console.log(`Точные координаты: ${targets.length} страниц (${mode})`);

  for (const [index, object] of targets.entries()) {
    const label = `${object.region}/${object.section}/${object.slug}`;

    try {
      const buffer = await fetchCached({
        dir: MAP_CACHE_DIR,
        relativePath: `${object.region}/obj-${object.section}-${object.slug}.html`,
        url: `${SITE}/obj.shtml?obj=${object.section}&id=${object.slug}`,
        ...options,
      });

      const html = decode(buffer);
      const exact = parseExactRef(html);
      const pageMissing = html.includes("tit='объект не найден'");

      if (pageMissing) {
        // Страница района ещё ссылается на объект, а сайт его уже не отдаёт.
        // Это не «нет координат»: объекта нет, и в Excel причина называется.
        object.coordNote = 'page-missing';
        report.none += 1;
      } else if (exact?.lat !== undefined) {
        object.latitude = Number(exact.lat.toFixed(6));
        object.longitude = Number(exact.lng.toFixed(6));
        object.coordSource = 'exact';
        object.coordNote = 'll';
        report.exact += 1;
      } else if (exact?.wpt) {
        // Прямая ссылка на файл GPS-точек в «Географическом положении»:
        // высот в `.wpt` нет, поэтому берём первую точку (у Куйтуна она одна).
        const buffer = await fetchCached({
          dir: MAP_CACHE_DIR,
          relativePath: `${object.region}/${exact.wpt.split('/').pop()}`,
          url: new URL(`/${exact.wpt}`, SITE).href,
          ...options,
        });
        const point = pickHighestPoint(parseWpt(decode(buffer)), []);

        if (point) {
          object.latitude = Number(point.lat.toFixed(6));
          object.longitude = Number(point.lng.toFixed(6));
          object.coordSource = 'exact';
          object.coordNote = `wpt:${point.name}`;
          report.exact += 1;
        } else {
          object.coordNote = 'wpt-empty';
          report.none += 1;
        }
      } else if (exact?.gpsfile) {
        // GPS-файл — ещё одна страница и `.wpt`. Для снимка это редкий
        // случай; объект остаётся с приближением (или без него), но
        // причина видна в coordNote, а не теряется.
        object.coordNote = 'gpsfile';
        report.gpsfile += 1;
      } else if (object.latitude !== undefined) {
        // У объекта уже есть схема — точной ссылки нет, оставляем как есть.
        object.coordNote = 'scheme-kept';
        report.keptScheme += 1;
      } else {
        // Слага нет в `data.js`, но страница знает `x,y` на схеме района.
        const position = parseSchemeRef(html);
        const scheme = position ? schemes.get(position.region) : null;

        if (position && scheme?.constants) {
          const point = projectToLatLng(
            position.x,
            position.y,
            scheme.constants,
          );
          object.latitude = Number(point.lat.toFixed(6));
          object.longitude = Number(point.lng.toFixed(6));
          object.coordSource = 'scheme';
          object.coordNote = 'page-xy';
          report.pageScheme += 1;
        } else {
          object.coordNote = position
            ? 'page-xy-no-constants'
            : 'page-no-position';
          report.none += 1;
        }
      }
    } catch (error) {
      report.failed += 1;
      object.coordNote = 'page-error';
      console.warn(`  ${label}: страница недоступна — ${error.message}`);
    }

    if ((index + 1) % 25 === 0 || index + 1 === targets.length) {
      console.log(
        `  ${index + 1}/${targets.length}: точных ${report.exact}, ` +
          `по схеме ${report.pageScheme}, без ${report.none + report.gpsfile}, ` +
          `ошибок ${report.failed}`,
      );
    }
  }

  return report;
}

/**
 * Собрать снимок сайта.
 *
 * Шаги: список районов → по странице на район → схемы районов для
 * координат точечных типов. Всё с кэшем и паузой, поэтому повторный
 * запуск на тёплом кэше не делает ни одного запроса.
 */
export async function collectSite({
  refresh = false,
  offline = false,
  delay = DEFAULT_DELAY_MS,
  withCoordinates = true,
  exact = false,
} = {}) {
  const options = { delay, refresh, offline };
  const previousExact = refresh ? new Map() : loadPreviousExact();

  const regionsHtml = await fetchCached({
    dir: CACHE_DIR,
    relativePath: 'regions.html',
    url: `${SITE}/reg.shtml`,
    ...options,
  });

  /**
   * Меню — источник «как на сайте сейчас», `regions.json` — страховка
   * от того, что часть районов в меню не выводится. Объединение по коду:
   * приоритет у меню, потому что оно свежее.
   */
  const byCode = new Map();
  for (const region of parseRegionLinks(decode(regionsHtml))) {
    byCode.set(region.code, region);
  }
  for (const region of referenceRegions()) {
    if (!region.code || byCode.has(region.code)) continue;
    byCode.set(region.code, {
      code: region.code,
      name: region.nameShort || region.name || region.code,
    });
  }

  const regions = [...byCode.values()];

  if (regions.length === 0) {
    throw new Error('Список районов не разобрался — сайт изменился?');
  }

  const objects = [];

  for (const region of regions) {
    let html;
    try {
      html = await fetchCached({
        dir: CACHE_DIR,
        relativePath: `${region.code}.html`,
        url: `${SITE}/objs.shtml?rg=${region.code}`,
        ...options,
      });
    } catch (error) {
      // Район из справочника мог исчезнуть с сайта — это не повод терять
      // снимок целиком; в отчёте он останется с нулём объектов.
      console.warn(`  ${region.code}: страница недоступна — ${error.message}`);
      continue;
    }

    const parsed = parseRegionPage(decode(html), region.code);
    objects.push(...parsed);
    console.log(`  ${region.code}: ${parsed.length} объектов`);
  }

  /**
   * Cron-проверке координаты не нужны: она сравнивает список объектов,
   * а схемы районов — это ещё 56 запросов. Снимок для Excel собирается
   * с координатами, сторож — без.
   */
  if (!withCoordinates) {
    return { collectedAt: new Date().toISOString(), regions, objects };
  }

  // Схемы районов нужны точечным типам и озёрам (04.12.2026): у озера
  // на схеме тоже есть точка, и по ней считается центр для карты.
  const schemeSections = new Set(
    Object.entries(SITE_TYPES)
      .filter(([, type]) => SCHEME_TYPES.includes(type))
      .map(([section]) => section),
  );
  const schemeObjects = objects.filter((object) =>
    schemeSections.has(object.section),
  );
  const pointSections = new Set(
    Object.entries(SITE_TYPES)
      .filter(([, type]) => POINT_TYPES.includes(type))
      .map(([section]) => section),
  );
  const pointObjects = objects.filter((object) =>
    pointSections.has(object.section),
  );

  for (const object of pointObjects) {
    const previous = previousExact.get(object.url);
    if (!previous) continue;

    object.latitude = Number(previous.latitude);
    object.longitude = Number(previous.longitude);
    object.coordSource = 'exact';
    object.coordNote = previous.coordNote ?? 'll';
  }

  /** Схема и константы района: один запрос на район, а не на объект. */
  const schemes = new Map();

  for (const object of schemeObjects) {
    if (object.coordSource === 'exact') continue;

    let scheme = schemes.get(object.region);

    if (scheme === undefined) {
      scheme = { entries: null, constants: null, failed: false };
      schemes.set(object.region, scheme);
    }

    /**
     * У части районов (Ангара, Улан-Бургасы, Братск…) схемы на сайте нет
     * или у `mapg` другой формат. Запомнить это обязательно: иначе каждый
     * объект района снова и снова ходит за той же отсутствующей схемой —
     * сотни запросов впустую и лишний шанс получить бан.
     */
    if (scheme.failed) continue;

    try {
      if (scheme.entries === null) {
        const buffer = await fetchCached({
          dir: MAP_CACHE_DIR,
          relativePath: `${object.region}/data.js`,
          url: `${SITE}/${object.region}/map/data.js`,
          ...options,
        });
        scheme.entries = parseMapData(decode(buffer));
      }

      if (scheme.constants === null) {
        const buffer = await fetchCached({
          dir: MAP_CACHE_DIR,
          relativePath: `${object.region}/mapg.html`,
          url: `${SITE}/mapg.shtml?rg=${object.region}&xy=0,0`,
          ...options,
        });
        scheme.constants = parseMapConstants(decode(buffer));
        if (!scheme.constants) {
          throw new Error('константы пересчёта не найдены в mapg.shtml');
        }
      }

      const entry = scheme.entries.find(
        (item) =>
          item.section === object.section && item.slug === object.slug,
      );

      if (entry) {
        const point = projectToLatLng(
          entry.x,
          entry.y,
          scheme.constants,
        );
        object.latitude = Number(point.lat.toFixed(6));
        object.longitude = Number(point.lng.toFixed(6));
        object.coordSource = 'scheme';
      }
    } catch (error) {
      // Один район не должен ронять весь снимок: координат у его объектов
      // просто не будет, а остальные соберутся.
      scheme.failed = true;
      console.warn(`  ${object.region}: схема не собралась — ${error.message}`);
    }
  }

  const exactReport =
    exact === false
      ? null
      : await collectExact(
          pointObjects,
          schemes,
          options,
          exact === 'all' ? 'all' : 'missing',
        );

  return {
    collectedAt: new Date().toISOString(),
    regions,
    objects,
    exact: exactReport,
  };
}

/** Сколько объектов и координат получилось — короткий отчёт. */
export function summarize(snapshot) {
  const byType = new Map();
  let point = 0;
  let withCoords = 0;
  let withExact = 0;
  let withScheme = 0;

  for (const object of snapshot.objects) {
    byType.set(object.type, (byType.get(object.type) ?? 0) + 1);
    if (POINT_TYPES.includes(object.type)) {
      point += 1;
      if (object.latitude !== undefined) {
        withCoords += 1;
        if (object.coordSource === 'exact') withExact += 1;
        else if (object.coordSource === 'scheme') withScheme += 1;
      }
    }
  }

  return {
    total: snapshot.objects.length,
    byType: [...byType].sort((left, right) => right[1] - left[1]),
    point,
    withCoords,
    withExact,
    withScheme,
    withoutCoords: point - withCoords,
  };
}

// ─────────────────────────── запуск ───────────────────────────

function parseArgs(argv) {
  const args = {
    refresh: false,
    offline: false,
    delay: DEFAULT_DELAY_MS,
    out: OUTPUT,
    exact: false,
  };

  for (const arg of argv) {
    const [key, value] = arg.replace(/^--/, '').split('=');
    if (key === 'refresh') args.refresh = true;
    if (key === 'offline') args.offline = true;
    if (key === 'delay' && value) args.delay = Number(value);
    if (key === 'out' && value) args.out = value;
    if (key === 'exact') args.exact = value === 'all' ? 'all' : 'missing';
  }

  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const snapshot = await collectSite(args);

  mkdirSync(dirname(args.out), { recursive: true });
  writeFileSync(args.out, `${JSON.stringify(snapshot, null, 2)}\n`, 'utf8');

  const report = summarize(snapshot);
  console.log('');
  console.log(`Районов: ${snapshot.regions.length}, объектов: ${report.total}`);
  console.log(
    `Точечных: ${report.point}, с координатой: ${report.withCoords} ` +
      `(точных ${report.withExact}, по схеме ${report.withScheme}), ` +
      `без координаты: ${report.withoutCoords}`,
  );
  console.log('По типам:');
  for (const [type, count] of report.byType) {
    console.log(`  ${type}: ${count}`);
  }
  console.log(`Снимок: ${args.out}`);
}

const isDirectRun =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(process.argv[1]).href;

if (isDirectRun) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}

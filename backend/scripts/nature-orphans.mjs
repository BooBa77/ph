/**
 * Проверка ссылок справочника, которых нет в снимке района.
 *
 * Зачем. Страница района `objs.shtml?rg=<район>` перечисляет **не все**
 * объекты сайта: у «Молокон» (вершина), «Илогирь» (озеро), «Бирон» (река)
 * и ещё 27 объектов страницы `obj.shtml` живые, а в списке района их нет.
 * Снимок, собранный только по районам, считал такие объекты «только в базе»,
 * хотя сайт их отдаёт.
 *
 * Скрипт берёт объекты справочника с ссылкой, которых нет в снимке,
 * открывает их страницы (кэш `map/<район>/obj-…html`, пауза 2,5 с)
 * и складывает найденное в `scripts/data/nature/site-objects-orphans.json`.
 * `nature-compare.mjs` подмешивает этот файл к снимку, поэтому в Excel
 * они становятся «совпадает», а не «на сайте не найден».
 *
 * Запуск (из backend, нужен DATABASE_URL):
 *
 * ```sh
 * node scripts/nature-orphans.mjs
 * node scripts/nature-orphans.mjs --offline --refresh
 * ```
 *
 * Скрипт ничего не пишет в базу: только читает справочник и сайт.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import pg from 'pg';

import {
  parseExactRef,
  parseMapConstants,
  parseSchemeRef,
  parseWpt,
  pickHighestPoint,
  projectToLatLng,
} from './nature-coords.mjs';

const SITE = 'https://nature.baikal.ru';

const SNAPSHOT = 'scripts/data/nature/site-objects.json';
const OUTPUT = 'scripts/data/nature/site-objects-orphans.json';
const CACHE_DIR = 'scripts/data/nature/map';

const DEFAULT_DELAY_MS = 2500;
const FETCH_TIMEOUT_MS = 30_000;
const USER_AGENT = 'PeakHunter/1.0 (nature reference importer)';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const decode = (buffer) => new TextDecoder('windows-1251').decode(buffer);

/** Блок `addnm` страницы объекта — только его ссылки. */
function addnmBlock(html) {
  const start = html.indexOf('addnm=new Array');
  if (start < 0) return '';

  const end = html.indexOf('</SCRIPT>', start);
  return html.slice(start, end > start ? end : undefined);
}

/**
 * Название места из первой ссылки «Географическое положение»:
 * `Район:<BR>&nbsp;Китойские Гольцы` → `Китойские Гольцы`.
 *
 * У большинства страниц это тот же район, что и ссылка `/tunki`, но у
 * «Домышевой» текст точнее: перевал лежит в Китойских Гольцах, а район
 * на сайте — Тункинские. Без этой подписи в книге не видно, почему
 * родитель в базе и место на странице расходятся.
 */
function locationName(label) {
  if (!label) return undefined;

  const name = label
    .replace(/<BR\s*\/?>/gi, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/^Район:\s*/i, '')
    .replace(/\s+/g, ' ')
    .trim();

  return name || undefined;
}

/**
 * Название без типового префикса: «голец Молокон» → «Молокон»,
 * «губа Бирая» → «Бирая». В справочнике имя уже без префикса.
 */
function siteName(title, fallback) {
  if (!title) return fallback;

  const name = title
    .replace(/&#(\d+);/g, (_match, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_match, code) =>
      String.fromCodePoint(Number.parseInt(code, 16)),
    )
    .replace(/&nbsp;/g, ' ')
    .trim()
    .replace(
      /^(гора|голец|пик|вершина|перевал|водопад|озеро|река|ручей|мыс|губа|залив|хребет|каньон|пещера|скала|скальник|источник|остров|порог|шивера)\s+/i,
      '',
    )
    .trim();

  return name || fallback;
}

/** Раздел и слаг из ссылки `obj.shtml?obj=peak&id=munku`. */
function linkParts(url) {
  try {
    const parsed = new URL(url);
    const section = parsed.searchParams.get('obj');
    const slug = parsed.searchParams.get('id');
    return section && slug ? { section, slug } : null;
  } catch {
    return null;
  }
}

function parseArgs(argv) {
  const args = {
    refresh: false,
    offline: false,
    delay: DEFAULT_DELAY_MS,
  };

  for (const arg of argv) {
    const [key, value] = arg.replace(/^--/, '').split('=');
    if (key === 'refresh') args.refresh = true;
    if (key === 'offline') args.offline = true;
    if (key === 'delay' && value) args.delay = Number(value);
  }

  return args;
}

/** Забрать страницу с кэшем, паузой, таймаутом и одной повторной попыткой. */
async function fetchCached(relativePath, url, options) {
  const fullPath = join(CACHE_DIR, relativePath);
  if (!options.refresh && existsSync(fullPath)) {
    return readFileSync(fullPath);
  }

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
      mkdirSync(dirname(fullPath), { recursive: true });
      writeFileSync(fullPath, buffer);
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

/** Константы пересчёта района: один запрос на район, дальше кэш. */
async function makeConstantsLoader(options) {
  const cache = new Map();

  return async function constantsFor(region) {
    if (cache.has(region)) return cache.get(region);

    let constants = null;
    try {
      const buffer = await fetchCached(
        `${region}/mapg.html`,
        `${SITE}/mapg.shtml?rg=${region}&xy=0,0`,
        options,
      );
      constants = parseMapConstants(decode(buffer));
    } catch (error) {
      console.warn(`  ${region}: константы не собрались — ${error.message}`);
    }

    cache.set(region, constants);
    return constants;
  };
}

/** Координата объекта: точная ссылка, прямой `.wpt` или `x,y` со схемы. */
async function coordinatesFor(html, region, options, constantsFor) {
  const exact = parseExactRef(html);

  if (exact?.lat !== undefined) {
    return {
      latitude: Number(exact.lat.toFixed(6)),
      longitude: Number(exact.lng.toFixed(6)),
      coordSource: 'exact',
      coordNote: 'll',
    };
  }

  if (exact?.wpt) {
    try {
      const wpt = await fetchCached(
        `${region}/${exact.wpt.split('/').pop()}`,
        new URL(`/${exact.wpt}`, SITE).href,
        options,
      );
      const point = pickHighestPoint(parseWpt(decode(wpt)), []);
      if (point) {
        return {
          latitude: Number(point.lat.toFixed(6)),
          longitude: Number(point.lng.toFixed(6)),
          coordSource: 'exact',
          coordNote: `wpt:${point.name}`,
        };
      }
    } catch (error) {
      console.warn(`  ${region}: .wpt не скачался — ${error.message}`);
    }
  }

  const scheme = parseSchemeRef(html);
  if (!scheme) return null;

  const constants = await constantsFor(scheme.region);
  if (!constants) return null;

  const point = projectToLatLng(scheme.x, scheme.y, constants);
  return {
    latitude: Number(point.lat.toFixed(6)),
    longitude: Number(point.lng.toFixed(6)),
    coordSource: 'scheme',
    coordNote: 'page-xy',
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));

  const url = process.env.DATABASE_URL ?? process.env.MIGRATION_DATABASE_URL;
  if (!url) {
    console.error('Нужен DATABASE_URL или MIGRATION_DATABASE_URL');
    process.exit(2);
  }

  const snapshot = JSON.parse(readFileSync(SNAPSHOT, 'utf8'));
  const siteKeys = new Set(
    snapshot.objects.map((object) => `${object.section}|${object.slug}`),
  );

  const client = new pg.Client({ connectionString: url });
  await client.connect();

  let database;
  try {
    database = (
      await client.query(
        `SELECT o.id, o.name, o.type, o.url,
                p.url AS parent_url, p.name AS parent_name
           FROM objects o
           LEFT JOIN objects p ON p.id = o.parent_id
          WHERE o.type <> 'район' AND o.url IS NOT NULL
          ORDER BY o.id`,
      )
    ).rows;
  } finally {
    await client.end();
  }

  /** В справочнике есть, в снимке района нет — проверяем страницу напрямую. */
  const candidates = [];
  for (const row of database) {
    const parts = linkParts(row.url);
    if (!parts) continue;
    if (siteKeys.has(`${parts.section}|${parts.slug}`)) continue;
    candidates.push({ ...row, ...parts });
  }

  console.log(`Ссылок вне снимка: ${candidates.length}`);

  const constantsFor = await makeConstantsLoader(args);
  const objects = [];
  const absent = [];

  for (const [index, row] of candidates.entries()) {
    const region =
      (row.parent_url ?? '').split('/').filter(Boolean).pop() ?? 'unknown';
    const relativePath = `${region}/obj-${row.section}-${row.slug}.html`;

    let html;
    try {
      const buffer = await fetchCached(
        relativePath,
        `${SITE}/obj.shtml?obj=${row.section}&id=${row.slug}`,
        args,
      );
      html = decode(buffer);
    } catch (error) {
      console.warn(`  ${row.section}/${row.slug}: ${error.message}`);
      absent.push({ ...row, reason: error.message });
      continue;
    }

    const title = html.match(/tit='([^']*)'/)?.[1];
    if (title === 'объект не найден') {
      absent.push({ ...row, reason: 'объект не найден' });
      continue;
    }

    const block = addnmBlock(html);
    const pageRegion =
      block.match(/'Географическое положение','\/([a-z0-9_]+)'/)?.[1] ??
      region;
    const pageLocation = locationName(
      block.match(/'Географическое положение','\/[a-z0-9_]+','([^']*)'/)?.[1],
    );

    const coordinates = await coordinatesFor(
      html,
      region,
      args,
      constantsFor,
    );

    objects.push({
      region: pageRegion,
      section: row.section,
      slug: row.slug,
      name: siteName(title, row.name),
      aliases: [],
      type: row.type,
      url: row.url,
      orphan: true,
      location: pageLocation,
      ...coordinates,
    });

    if ((index + 1) % 10 === 0) {
      console.log(`  проверено ${index + 1}/${candidates.length}`);
    }
  }

  const output = {
    collectedAt: new Date().toISOString(),
    source: 'db-urls',
    objects,
    absent,
  };

  mkdirSync(dirname(OUTPUT), { recursive: true });
  writeFileSync(OUTPUT, `${JSON.stringify(output, null, 2)}\n`, 'utf8');

  const exact = objects.filter((object) => object.coordSource === 'exact').length;
  const scheme = objects.filter((object) => object.coordSource === 'scheme').length;

  console.log('');
  console.log(`Найдено страниц: ${objects.length}`);
  console.log(`Из них с координатой: точных ${exact}, по схеме ${scheme}`);
  console.log(`Не найдено: ${absent.length}`);
  for (const row of absent) {
    console.log(`  ${row.section}/${row.slug} — ${row.reason}`);
  }
  console.log(`Файл: ${OUTPUT}`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

/**
 * Сверка снимка сайта со справочником — данные для Excel-таблицы.
 *
 * Заказчик: «сведи их все в эксель таблицу и сопоставь с нашими в базе,
 * я проверю глазами и определю лишних». Скрипт готовит плоскую таблицу,
 * а рисует её `nature-excel.py` (openpyxl): в JSON удобнее считать,
 * в Excel — смотреть.
 *
 * Ключ сопоставления — пара `<раздел>|<слаг>` из ссылки: имя на сайте
 * меняется, ссылка — нет. Район в ключ не входит: в `objects.url` его нет.
 *
 * Запуск (из backend, нужен DATABASE_URL):
 *
 * ```sh
 * node scripts/nature-compare.mjs
 * ```
 *
 * Результат — `.tmp-verify/nature-compare.json`. В git он не идёт: это
 * выгрузка чужих данных для проверки глазами, а не часть проекта.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

import pg from 'pg';

const SNAPSHOT = 'scripts/data/nature/site-objects.json';
/** Страницы, которых нет в списках районов, но они есть в справочнике. */
const ORPHANS = 'scripts/data/nature/site-objects-orphans.json';
const OUTPUT = '.tmp-verify/nature-compare.json';

/** Типы, для которых заказчик просил координаты и карту. */
const POINT_TYPES = [
  'вершина',
  'перевал',
  'водопад',
  'скальник',
  'скала',
  'пещера',
];

/** Раздел и слаг из ссылки `obj.shtml?obj=peak&id=munku`. */
function linkParts(url) {
  if (!url) return null;

  try {
    const parsed = new URL(url);
    const section = parsed.searchParams.get('obj');
    const slug = parsed.searchParams.get('id');
    return section && slug ? { section, slug } : null;
  } catch {
    return null;
  }
}

async function main() {
  const url = process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL;
  if (!url) {
    console.error('Нужен MIGRATION_DATABASE_URL или DATABASE_URL');
    process.exit(2);
  }

  const snapshot = JSON.parse(readFileSync(SNAPSHOT, 'utf8'));
  const orphanSnapshot = existsSync(ORPHANS)
    ? JSON.parse(readFileSync(ORPHANS, 'utf8'))
    : { objects: [] };
  const siteObjects = [...snapshot.objects, ...orphanSnapshot.objects];
  const regionName = new Map(
    snapshot.regions.map((region) => [region.code, region.name]),
  );

  const client = new pg.Client({ connectionString: url });
  await client.connect();

  let database;

  try {
    database = (
      await client.query(
        `SELECT o.id,
                o.name,
                o.type,
                o.url,
                o.latitude,
                o.longitude,
                o.coord_source,
                p.name AS parent_name,
                p.url AS parent_url
           FROM objects o
           LEFT JOIN objects p ON p.id = o.parent_id
          WHERE o.type <> 'район'
          ORDER BY o.type, o.name, o.id`,
      )
    ).rows;
  } finally {
    await client.end();
  }

  /** Что уже есть у нас: ключ `раздел|слаг` → строки базы. */
  const databaseByKey = new Map();

  for (const row of database) {
    const parts = linkParts(row.url);
    if (!parts) continue;

    const key = `${parts.section}|${parts.slug}`;
    const list = databaseByKey.get(key) ?? [];
    list.push(row);
    databaseByKey.set(key, list);
  }

  /** Что есть на сайте: ключ → строки снимка (дубли по районам бывают). */
  const siteByKey = new Map();

  for (const object of siteObjects) {
    const key = `${object.section}|${object.slug}`;
    const list = siteByKey.get(key) ?? [];
    list.push(object);
    siteByKey.set(key, list);
  }

  const rows = [];

  /** Объекты сайта: совпавшие и «только на сайте». */
  for (const object of siteObjects) {
    const key = `${object.section}|${object.slug}`;
    const matches = databaseByKey.get(key) ?? [];
    const matched = matches[0] ?? null;

    const notes = [];
    if (matched === null) notes.push('в справочнике нет');
    else if (matched.name !== object.name) {
      notes.push(`у нас имя «${matched.name}»`);
    }
    if (object.orphan) notes.push('страница вне списка района');

    const dbLat =
      matched?.latitude !== null && matched?.latitude !== undefined
        ? Number(matched.latitude)
        : null;
    const dbLng =
      matched?.longitude !== null && matched?.longitude !== undefined
        ? Number(matched.longitude)
        : null;
    const siteLat = object.latitude ?? null;
    const siteLng = object.longitude ?? null;

    // Координата из базы главнее снимка: она уже принята, а снимок — это
    // то, что сайт отдаёт сегодня. Источник пишем с префиксом, иначе
    // «точная» из базы и «точная» со страницы сайта неразличимы в Excel.
    const latitude = dbLat ?? siteLat;
    const longitude = dbLng ?? siteLng;
    let coordSource = '';
    if (dbLat !== null) coordSource = `db:${matched?.coord_source ?? 'exact'}`;
    else if (siteLat !== null) coordSource = `site:${object.coordSource ?? 'scheme'}`;

    if (POINT_TYPES.includes(object.type) && latitude === null) {
      const reason = {
        gpsfile: 'на странице только GPS-файл',
        'page-no-position': 'страница без координат',
        'page-xy-no-constants': 'схема без констант',
        'page-missing': 'страница объекта не найдена',
        'page-error': 'страница не открылась',
      }[object.coordNote];

      notes.push(reason ? `координат нет (${reason})` : 'координат нет');
    }

    rows.push({
      status: matched === null ? 'только на сайте' : 'совпадает',
      type: object.type,
      name: object.name,
      aliases: object.aliases.join('; '),
      region: regionName.get(object.region) ?? object.region,
      regionCode: object.region,
      url: object.url,
      latitude,
      longitude,
      coordSource,
      dbId: matched?.id ?? null,
      dbName: matched?.name ?? null,
      dbType: matched?.type ?? null,
      dbRegion: matched?.parent_name ?? null,
      dbUrl: matched?.url ?? null,
      note: notes.join('; '),
      point: POINT_TYPES.includes(object.type),
    });
  }

  /** «Только в базе»: ссылки, которых на сайте уже нет, и объекты без ссылки. */
  for (const row of database) {
    const parts = linkParts(row.url);

    if (parts && siteByKey.has(`${parts.section}|${parts.slug}`)) continue;

    rows.push({
      status: 'только в базе',
      type: row.type,
      name: row.name,
      aliases: '',
      region: row.parent_name ?? '',
      regionCode: (row.parent_url ?? '').split('/').filter(Boolean).pop() ?? '',
      url: row.url ?? '',
      latitude: row.latitude ?? null,
      longitude: row.longitude ?? null,
      coordSource: row.latitude !== null ? (row.coord_source ?? '') : '',
      dbId: row.id,
      dbName: row.name,
      dbType: row.type,
      dbRegion: row.parent_name ?? null,
      dbUrl: row.url ?? null,
      note: row.url === null ? 'нет ссылки на сайт' : 'на сайте не найден',
      point: POINT_TYPES.includes(row.type),
    });
  }

  const totals = {
    site: siteObjects.length,
    orphans: orphanSnapshot.objects.length,
    database: database.length,
    matched: rows.filter((row) => row.status === 'совпадает').length,
    onlySite: rows.filter((row) => row.status === 'только на сайте').length,
    onlyDatabase: rows.filter((row) => row.status === 'только в базе').length,
    point: rows.filter((row) => row.point).length,
    pointWithCoords: rows.filter(
      (row) => row.point && row.latitude !== null,
    ).length,
    pointExact: rows.filter(
      (row) => row.point && row.coordSource.endsWith(':exact'),
    ).length,
    pointScheme: rows.filter(
      (row) => row.point && row.coordSource.endsWith(':scheme'),
    ).length,
  };

  mkdirSync(dirname(OUTPUT), { recursive: true });
  writeFileSync(
    OUTPUT,
    `${JSON.stringify(
      {
        generatedAt: new Date().toISOString(),
        siteCollectedAt: snapshot.collectedAt,
        orphansCollectedAt: orphanSnapshot.collectedAt ?? null,
        totals,
        rows,
      },
      null,
      2,
    )}\n`,
    'utf8',
  );

  console.log('Сверка сайта и справочника:');
  console.log(`  на сайте: ${totals.site} (в списках районов и по прямым ссылкам)`);
  console.log(`  из них вне списков районов: ${totals.orphans}`);
  console.log(`  в справочнике: ${totals.database}`);
  console.log(`  совпадает: ${totals.matched}`);
  console.log(`  только на сайте: ${totals.onlySite}`);
  console.log(`  только в базе: ${totals.onlyDatabase}`);
  console.log(
    `  точечных с координатой: ${totals.pointWithCoords} из ${totals.point} ` +
      `(точных ${totals.pointExact}, по схеме ${totals.pointScheme})`,
  );
  console.log(`  файл: ${OUTPUT}`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

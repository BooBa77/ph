/**
 * «Сборная» книга для импорта: справочник в базе и сайт рядом.
 *
 * Заказчик 04.12.2026: книгу он скачивает из админки, правит и грузит
 * обратно. Поэтому сборка живёт в backend (`src/trips/objects-book.ts`),
 * а этот скрипт — тонкая обёртка для офлайн-пересборки файла: берёт
 * справочник из базы, снимок сайта из `scripts/data/nature/` и пишет
 * книгу тем же кодом, что и админка.
 *
 * Запуск (из backend, нужен DATABASE_URL и собранный dist):
 *
 * ```sh
 * npm run build
 * node scripts/nature-import-book.mjs --out=../../docs/ph/materials/nature-import-2026-12-04.xlsx
 * ```
 *
 * Снимок сайта — это файл `scripts/data/nature/site-objects.json`
 * (+ `site-objects-orphans.json` рядом); путь можно задать переменной
 * `OBJECTS_SITE_SNAPSHOT` (так же читает backend на проде).
 */
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';

import pg from 'pg';

const require = createRequire(import.meta.url);

const {
  buildSiteBookRows,
  buildSiteBookWorkbook,
  readSiteSnapshot,
  siteSnapshotPath,
} = require('../dist/trips/objects-book.js');

function defaultOut() {
  const today = new Date().toISOString().slice(0, 10);
  return `../../docs/ph/materials/nature-import-${today}.xlsx`;
}

function parseArgs(argv) {
  const args = { out: defaultOut() };

  for (const arg of argv) {
    const [key, value] = arg.replace(/^--/, '').split('=');
    if (key === 'out' && value) args.out = value;
  }

  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const url = process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL;

  if (!url) {
    console.error('Нужен MIGRATION_DATABASE_URL или DATABASE_URL');
    process.exit(2);
  }

  const snapshot = readSiteSnapshot(siteSnapshotPath());
  if (!snapshot) {
    console.error(`Снимок сайта не найден: ${siteSnapshotPath()}`);
    process.exit(2);
  }

  const client = new pg.Client({ connectionString: url });
  await client.connect();

  let objects;
  let regions;

  try {
    regions = (
      await client.query(
        `SELECT id, name FROM objects WHERE type = 'район' ORDER BY name`,
      )
    ).rows;

    objects = (
      await client.query(
        `SELECT o.id,
                o.name,
                o.name_stressed,
                o.type,
                o.url,
                o.latitude,
                o.longitude,
                o.coord_source,
                o.map_scale,
                o.parent_id,
                p.name AS parent_name
           FROM objects o
           LEFT JOIN objects p ON p.id = o.parent_id
          WHERE o.type <> 'район'
          ORDER BY o.id`,
      )
    ).rows;
  } finally {
    await client.end();
  }

  const rows = objects.map((row) => ({
    id: String(row.id),
    name: row.name,
    nameStressed: row.name_stressed,
    type: row.type,
    url: row.url,
    parentId: row.parent_id === null ? null : String(row.parent_id),
    parentName: row.parent_name,
    latitude: row.latitude === null ? null : Number(row.latitude),
    longitude: row.longitude === null ? null : Number(row.longitude),
    coordSource: row.coord_source,
    mapScale: row.map_scale === null ? null : Number(row.map_scale),
  }));

  const bookRows = buildSiteBookRows(
    rows,
    regions.map((region) => ({ id: String(region.id), name: region.name })),
    snapshot,
  );
  const workbook = await buildSiteBookWorkbook(bookRows, snapshot.collectedAt);

  writeFileSync(args.out, workbook);

  const counts = bookRows.reduce((acc, row) => {
    acc[row.action] = (acc[row.action] ?? 0) + 1;
    return acc;
  }, {});

  console.log(`Книга: ${args.out}`);
  console.log(`Строк: ${bookRows.length}`);
  for (const action of ['создать', 'обновить', 'пропустить']) {
    console.log(`  ${action}: ${counts[action] ?? 0}`);
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

/**
 * Координаты из снимка сайта → справочник `objects` (04.12.2026).
 *
 * Зачем отдельно от `nature-coords.mjs`. Тот импортёр ходит на сайт и умеет
 * только точечные страницы; здесь источник — уже собранный снимок
 * (`site-objects.json` + `site-objects-orphans.json`), тот же, из которого
 * собирается книга обмена. Скрипт ничего не скачивает: снимок обновляет
 * `nature-site.mjs` и `nature-orphans.mjs` (на проде — недельный cron).
 *
 * ## Правила
 *
 * - объект без координат получает их из снимка (`exact` или `scheme`);
 * - `scheme` можно поднять до `exact`, если на сайте появилась точная точка;
 * - `exact` **не понижается** и не перезаписывается: человек в горах верит
 *   «точно» сильнее, чем «≈», и молча менять это нельзя;
 * - у объекта нет страницы на сайте или на странице нет точки — не трогаем.
 *
 * ## Запуск
 *
 * ```sh
 * cd backend
 * # по умолчанию только отчёт, в базу не пишет
 * DATABASE_URL=… node scripts/nature-apply-coords.mjs
 * # запись одной транзакцией — только после подтверждения заказчика
 * DATABASE_URL=… node scripts/nature-apply-coords.mjs --apply
 * ```
 *
 * Снимок ищется по `OBJECTS_SITE_SNAPSHOT`, иначе
 * `scripts/data/nature/site-objects.json`; orphan-файл — рядом с ним.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import pg from 'pg';

const SITE_SNAPSHOT_ENV = 'OBJECTS_SITE_SNAPSHOT';

/** Путь к снимку — тот же, что читает книга в `objects-book.ts`. */
function snapshotPath() {
  return (
    process.env[SITE_SNAPSHOT_ENV] ??
    join(process.cwd(), 'scripts', 'data', 'nature', 'site-objects.json')
  );
}

function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

/** Ключ страницы сайта (`<раздел>|<слаг>`) из ссылки объекта. */
function linkKey(url) {
  try {
    const parsed = new URL(url);
    const section = parsed.searchParams.get('obj');
    const slug = parsed.searchParams.get('id');
    return section && slug ? `${section}|${slug}` : null;
  } catch {
    return null;
  }
}

function parseArgs(argv) {
  const args = { apply: false };

  for (const arg of argv) {
    if (arg === '--apply') args.apply = true;
    if (arg === '--dry-run') args.apply = false;
  }

  return args;
}

/**
 * Снимок + orphan-страницы. Orphan-файла может не быть — это не ошибка:
 * без него у 30 страниц вне списков района просто не будет координат.
 */
function loadSiteObjects() {
  const path = snapshotPath();
  const snapshot = readJson(path);
  let orphans = [];

  try {
    orphans = readJson(join(dirname(path), 'site-objects-orphans.json')).objects ?? [];
  } catch {
    orphans = [];
  }

  return { path, objects: [...(snapshot.objects ?? []), ...orphans] };
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const url = process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL;

  if (!url) {
    console.error('Нужен MIGRATION_DATABASE_URL или DATABASE_URL');
    process.exit(2);
  }

  const { path, objects } = loadSiteObjects();

  // Одна страница может встретиться в двух районах, и координата бывает
  // только в одной записи (у «Жохоя» — в Мунку, у «Байкала» — на Ольхоне).
  // Держим запись с координатой, точную — в приоритете.
  const rank = (site) =>
    site.coordSource === 'exact' ? 3 : site.latitude !== undefined ? 1 : 0;

  const siteByKey = new Map();
  for (const object of objects) {
    if (!object.section || !object.slug) continue;

    const key = `${object.section}|${object.slug}`;
    const previous = siteByKey.get(key);
    if (!previous || rank(object) > rank(previous)) {
      siteByKey.set(key, object);
    }
  }

  const client = new pg.Client({ connectionString: url });

  void (async () => {
    await client.connect();

    try {
      const { rows } = await client.query(
        `SELECT id, name, type, url, latitude, longitude, coord_source
           FROM objects
          ORDER BY id`,
      );

      const stats = {
        total: rows.length,
        noPage: 0,
        noSiteCoords: 0,
        unchanged: 0,
        fill: 0,
        fillExact: 0,
        fillScheme: 0,
        upgrade: 0,
        byType: {},
      };
      const changes = [];

      for (const row of rows) {
        const key = row.url ? linkKey(row.url) : null;
        const site = key ? siteByKey.get(key) : null;

        if (!site) {
          stats.noPage += 1;
          continue;
        }

        if (site.latitude === undefined || site.longitude === undefined) {
          stats.noSiteCoords += 1;
          continue;
        }

        const source = site.coordSource === 'scheme' ? 'scheme' : 'exact';
        const hasCoords = row.latitude !== null;
        const canUpgrade = hasCoords && row.coord_source !== 'exact' && source === 'exact';

        if (!hasCoords) {
          stats.fill += 1;
          if (source === 'exact') stats.fillExact += 1;
          else stats.fillScheme += 1;
        } else if (canUpgrade) {
          stats.upgrade += 1;
        } else {
          stats.unchanged += 1;
          continue;
        }

        stats.byType[row.type] = (stats.byType[row.type] ?? 0) + 1;
        changes.push({
          id: row.id,
          latitude: Number(site.latitude),
          longitude: Number(site.longitude),
          source,
        });
      }

      console.log(`Снимок: ${path}`);
      console.log(`  страниц на сайте: ${objects.length}, ключей: ${siteByKey.size}`);
      console.log(`  объектов в справочнике: ${stats.total}`);
      console.log(`  без страницы на сайте: ${stats.noPage}`);
      console.log(`  на странице нет точки: ${stats.noSiteCoords}`);
      console.log(`  уже с координатами: ${stats.unchanged}`);
      console.log(`  заполнить: ${stats.fill} (exact ${stats.fillExact}, scheme ${stats.fillScheme})`);
      console.log(`  поднять scheme → exact: ${stats.upgrade}`);

      for (const [type, count] of Object.entries(stats.byType).sort((a, b) => b[1] - a[1])) {
        console.log(`    ${type}: ${count}`);
      }

      const preview = changes.slice(0, 5);
      if (preview.length > 0) {
        console.log('  первые строки:');
        for (const change of preview) {
          console.log(
            `    ${change.id}: ${change.latitude}, ${change.longitude} (${change.source})`,
          );
        }
      }

      if (!args.apply) {
        console.log('Отчёт без записи. Повторите с --apply, чтобы записать.');
        return;
      }

      if (changes.length === 0) {
        console.log('Нечего записывать.');
        return;
      }

      await client.query('BEGIN');
      try {
        for (const change of changes) {
          await client.query(
            `UPDATE objects
                SET latitude = $2, longitude = $3, coord_source = $4
              WHERE id = $1`,
            [change.id, change.latitude, change.longitude, change.source],
          );
        }
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      }

      const { rows: after } = await client.query(
        `SELECT count(*)::int AS total,
                count(*) FILTER (WHERE latitude IS NOT NULL)::int AS with_coords
           FROM objects`,
      );
      console.log(
        `Записано ${changes.length}. В справочнике ${after[0].total}, ` +
          `с координатами ${after[0].with_coords}.`,
      );
    } finally {
      await client.end();
    }
  })().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}

main();

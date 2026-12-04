/**
 * Сторож «Природы Байкала»: новые объекты → сообщение в админку.
 *
 * Заказчик: «нужен скрипт для crone, чтобы периодически проверять новые
 * объекты на https://nature.baikal.ru/ и выдавать сообщение в админку».
 * Скрипт делает ровно это: собирает текущий список объектов сайта, сверяет
 * его со справочником `objects` по ссылке (`obj=<раздел>&id=<слаг>`) и
 * складывает то, чего у нас нет, в таблицу `object_site_news`. Админка
 * показывает непросмотренные строки, админ закрывает их кнопкой.
 *
 * **Почему не по странице на объект.** Полный снимок — 28 страниц районов,
 * по одной на район; координаты и точные точки здесь не нужны. Это те же
 * данные, что у `nature-site.mjs`, поэтому парсинг общий и не дублируется.
 *
 * **Кэш и свежесть.** Каждый запуск качает страницы заново (`refresh`),
 * но ответы всё равно ложатся в кэш: если сайт ответит отказом, следующий
 * запуск сможет прочитать последнее удачное состояние (`--offline`).
 * Для cron важна именно свежесть: кэш, прочитанный вместо сети, никогда
 * не покажет новый объект.
 *
 * **Почему таблица, а не уведомление.** `notifications` — про походы
 * и секции походов; «на сайте новая вершина» туда не помещается. Подробности —
 * миграция `ObjectSiteNews`.
 *
 * **Вторые страницы — не новинки.** У сайта бывает две страницы одного
 * объекта (`river/dodoandy` и `river/dodoandi`). Одна уже есть в справочнике,
 * вторая по ссылке выглядит новой; сторож её пропускает, если имя, тип
 * и район совпадают со страницей, которую справочник знает. Иначе в админке
 * появлялась бы «новая Ледяная» — тот же дубль, из-за которого книга раньше
 * показывала две строки на один ID.
 *
 * ## Запуск
 *
 * ```sh
 * cd backend
 * DATABASE_URL=… node scripts/nature-watch.mjs
 * DATABASE_URL=… node scripts/nature-watch.mjs --dry-run   # только посмотреть
 * DATABASE_URL=… node scripts/nature-watch.mjs --offline   # из кэша, без сети
 * ```
 *
 * ## Cron
 *
 * На сервере (после отдельного разрешения на инфраструктуру):
 *
 * ```cron
 * 17 4 * * * cd /app/backend && DATABASE_URL=… node scripts/nature-watch.mjs >> /var/log/nature-watch.log 2>&1
 * ```
 *
 * Скрипт рассчитан на один запуск в сутки: пауза 2.5 с на 28 запросов —
 * около двух минут, и это вежливо по отношению к старому сайту.
 */
import pg from 'pg';

import { collectSite } from './nature-site.mjs';

/** Пауза между запросами: меньше 2.5 с заказчик запретил. */
const DEFAULT_DELAY_MS = 2500;

function parseArgs(argv) {
  const args = { dryRun: false, offline: false, delay: DEFAULT_DELAY_MS };

  for (const arg of argv) {
    const [key, value] = arg.replace(/^--/, '').split('=');
    if (key === 'dry-run') args.dryRun = true;
    if (key === 'offline') args.offline = true;
    if (key === 'delay' && value) args.delay = Number(value);
  }

  return args;
}

/**
 * Ключи объектов, которые уже есть в справочнике: `<раздел>|<слаг>`.
 *
 * Именно эта пара, а не имя: имя на сайте меняется, ссылка — нет. Район
 * в ключ не входит: в `objects.url` его нет, а один и тот же объект мог
 * быть заведён под любым родителем.
 */
function knownKeys(rows) {
  const keys = new Set();

  for (const row of rows) {
    try {
      const url = new URL(row.url);
      const section = url.searchParams.get('obj');
      const slug = url.searchParams.get('id');
      if (section && slug) keys.add(`${section}|${slug}`);
    } catch {
      // Битая ссылка в справочнике — не повод падать сторожу.
    }
  }

  return keys;
}

/**
 * Ключ «имя + тип + район»: по нему вторая страница объекта отличается
 * от нового объекта. Регистр и знак ударения не важны.
 */
function nameTypeRegionKey(object) {
  const name = object.name
    .normalize('NFC')
    .replace(/\u0301/g, '')
    .trim()
    .toLowerCase();

  return `${name}|${object.type}|${object.region}`;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));

  const url = process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL;
  if (!url) {
    console.error('Нужен MIGRATION_DATABASE_URL или DATABASE_URL');
    process.exit(2);
  }

  const snapshot = await collectSite({
    // Cron должен видеть сайт сегодняшним, а не кэш недельной давности.
    refresh: !args.offline,
    offline: args.offline,
    delay: args.delay,
    withCoordinates: false,
  });

  const client = new pg.Client({ connectionString: url });
  await client.connect();

  try {
    const reference = (
      await client.query(`SELECT url FROM objects WHERE url IS NOT NULL`)
    ).rows;
    const known = knownKeys(reference);

    /**
     * Вторые страницы того же объекта (04.12.2026).
     *
     * У сайта бывает две страницы одного объекта: `river/dodoandy`
     * и `river/dodoandi`, `river/ledynaya` и `river/ledyanaya`. Одну
     * справочник уже знает по ссылке, вторая выглядит новой — и сторож
     * показывал бы её в админке новинкой, повторяя тот же дубль, из-за
     * которой книга получала две строки на один ID. Поэтому страница,
     * у которой имя, тип и район совпадают со страницей из справочника,
     * считается второй страницей, а не новым объектом.
     */
    const twins = [];
    const knownByNameTypeRegion = new Set(
      snapshot.objects
        .filter((object) => known.has(`${object.section}|${object.slug}`))
        .map(nameTypeRegionKey),
    );

    const fresh = [];
    for (const object of snapshot.objects) {
      if (known.has(`${object.section}|${object.slug}`)) continue;
      if (knownByNameTypeRegion.has(nameTypeRegionKey(object))) {
        twins.push(object);
        continue;
      }
      fresh.push(object);
    }

    let inserted = 0;

    if (!args.dryRun) {
      for (const object of fresh) {
        const key = `${object.region}|${object.section}|${object.slug}`;

        // `xmax = 0` — строка вставлена именно этим запросом, а не обновлена
        // конфликтом: так считается «впервые увидели», без второго запроса.
        const result = await client.query(
          `INSERT INTO object_site_news (object_key, name, type, region, url)
           VALUES ($1, $2, $3, $4, $5)
           ON CONFLICT (object_key) DO UPDATE
             SET name = EXCLUDED.name,
                 last_seen_at = now()
           RETURNING (xmax = 0) AS inserted`,
          [key, object.name, object.type, object.region, object.url],
        );

        if (result.rows[0]?.inserted === true) inserted += 1;
      }
    }

    /**
     * Объект завели в справочник — сообщение закрывается само.
     *
     * Иначе админ закрывал бы вручную то, что уже сделано, а список
     * копил бы «новинки» прошлого месяца.
     */
    const pending = (
      await client.query(
        `SELECT id, object_key FROM object_site_news WHERE acknowledged_at IS NULL`,
      )
    ).rows;

    const resolved = pending.filter((row) => {
      const [, section, slug] = row.object_key.split('|');
      return section !== undefined && slug !== undefined && known.has(`${section}|${slug}`);
    });

    if (!args.dryRun && resolved.length > 0) {
      await client.query(
        `UPDATE object_site_news SET acknowledged_at = now()
          WHERE id = ANY($1::bigint[])`,
        [resolved.map((row) => row.id)],
      );
    }

    const left = (
      await client.query(
        `SELECT count(*)::int AS n
           FROM object_site_news
          WHERE acknowledged_at IS NULL`,
      )
    ).rows[0].n;

    console.log('Сторож «Природы Байкала»:');
    console.log(`  районов проверено: ${snapshot.regions.length}`);
    console.log(`  объектов на сайте: ${snapshot.objects.length}`);
    console.log(`  уже есть в справочнике: ${known.size} ключей`);
    console.log(
      `  нет в справочнике: ${fresh.length} (впервые записано: ${inserted})`,
    );
    console.log(`  вторых страниц (не новинки): ${twins.length}`);
    console.log(`  закрыто как заведённые: ${resolved.length}`);
    console.log(
      `  ждёт просмотра в админке: ${left}${args.dryRun ? ' (dry-run)' : ''}`,
    );
  } finally {
    await client.end();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

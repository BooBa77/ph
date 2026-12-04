/**
 * «Сборная» книга для импорта: справочник в базе и сайт рядом.
 *
 * Заказчик 04.12.2026: нужна таблица, где видно имя в базе и имя
 * на nature.baikal.ru, с готовым действием — «пропустить», если всё
 * совпадает, «обновить», если расходится, «создать», если объекта в базе
 * нет. Он проверяет глазами, правит «Название в БД» и загружает книгу
 * в админке («Обмен объектами»).
 *
 * Книга собирается здесь, а не в админке, потому что снимок сайта —
 * это данные рабочей машины (`scripts/data/nature/`), их нет в проде.
 * Формат колонок совпадает с выгрузкой админки плюс две колонки имён;
 * разбор импорта знает заголовок «Название в БД».
 *
 * Запуск (из backend, нужен DATABASE_URL):
 *
 * ```sh
 * node scripts/nature-import-book.mjs --out=../../docs/ph/materials/nature-import-2026-12-04.xlsx
 * ```
 *
 * Правила действия:
 *  - объекта нет в базе → «создать» (ID пуст, координаты — с сайта);
 *  - имя в базе не совпало с сайтом → «обновить» (остальные поля — из базы,
 *    меняется только имя, которое заказчик поправит);
 *  - всё совпало → «пропустить»;
 *  - объект есть в базе, но не на сайте → «пропустить» с примечанием.
 */
import { readFileSync } from 'node:fs';
import ExcelJS from 'exceljs';
import pg from 'pg';

// exceljs — CommonJS; в ESM его именованные экспорты не поднимаются.
const { Workbook } = ExcelJS;

const SNAPSHOT = 'scripts/data/nature/site-objects.json';
const ORPHANS = 'scripts/data/nature/site-objects-orphans.json';
const DEFAULT_OUT =
  '../../docs/ph/materials/nature-import-2026-12-04.xlsx';

const COLUMNS = [
  { header: 'ID', key: 'id', width: 10 },
  { header: 'Название в БД', key: 'name', width: 38 },
  { header: 'Название с ударением', key: 'nameStressed', width: 22 },
  { header: 'Название на nature.baikal.ru', key: 'siteName', width: 38 },
  { header: 'Тип', key: 'type', width: 14 },
  { header: 'Ссылка', key: 'url', width: 52 },
  { header: 'Родитель (ID)', key: 'parentId', width: 12 },
  { header: 'Родитель', key: 'parentName', width: 26 },
  { header: 'Широта', key: 'latitude', width: 12 },
  { header: 'Долгота', key: 'longitude', width: 12 },
  { header: 'Масштаб', key: 'mapScale', width: 10 },
  { header: 'Источник', key: 'coordSource', width: 11 },
  { header: 'nakarte.me', key: 'nakarteUrl', width: 52 },
  { header: 'Действие', key: 'action', width: 13 },
  { header: 'Примечание', key: 'note', width: 44 },
];

/**
 * Имя без знаков ударения — чтобы «Хабарай» и «Хабара́й» считались одним
 * именем. U+0301 — комбинирующий знак, NFD отделяет его от буквы.
 */
function stripStress(value) {
  return value.normalize('NFD').replace(/\p{M}/gu, '');
}

/** `<раздел>|<слаг>` из ссылки — тот же ключ, что у `nature-compare`. */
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

function parseArgs(argv) {
  const args = { out: DEFAULT_OUT };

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

  const snapshot = JSON.parse(readFileSync(SNAPSHOT, 'utf8'));
  const orphans = JSON.parse(readFileSync(ORPHANS, 'utf8'));
  const siteObjects = [...snapshot.objects, ...orphans.objects];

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

  /** Район на сайте → id района в базе. Имена совпадают один в один. */
  const regionIdByName = new Map(regions.map((row) => [row.name, row.id]));
  const regionCodeToName = new Map(
    snapshot.regions.map((region) => [region.code, region.name]),
  );

  /** Сайт по ключу: дубли (объект в двух районах) схлопываем. */
  const siteByKey = new Map();
  for (const object of siteObjects) {
    const key = `${object.section}|${object.slug}`;
    if (!siteByKey.has(key)) siteByKey.set(key, object);
    else siteByKey.get(key).orphan = siteByKey.get(key).orphan || object.orphan;
  }

  /** База по ключу ссылки. */
  const dbByKey = new Map();
  for (const row of objects) {
    const parts = linkParts(row.url);
    if (!parts) continue;

    const key = `${parts.section}|${parts.slug}`;
    const list = dbByKey.get(key) ?? [];
    list.push(row);
    dbByKey.set(key, list);
  }

  const usedDbIds = new Set();
  const rows = [];

  /** «имя|тип|родитель» → объект базы: так ловим дубли страниц сайта. */
  const byNameTypeParent = new Map();
  for (const row of objects) {
    byNameTypeParent.set(
      [row.name.toLowerCase(), row.type.toLowerCase(), row.parent_id ?? ''].join(
        '|',
      ),
      row,
    );
  }

  for (const [key, site] of siteByKey) {
    const matched = (dbByKey.get(key) ?? [])[0] ?? null;
    const regionName = regionCodeToName.get(site.region) ?? site.region;
    const parentId = regionIdByName.get(regionName) ?? '';

    if (matched) {
      usedDbIds.add(matched.id);

      const sameName = matched.name === site.name;
      // Имена совпадают, если не считать знаков ударения: «Хабарай»
      // и «Хабара́й» — один объект, а ударение — отдельная колонка.
      const sameNameWithoutStress =
        stripStress(matched.name) === stripStress(site.name);
      const stressFromSite =
        sameNameWithoutStress &&
        !sameName &&
        matched.name_stressed !== site.name;

      // Площадные объекты (озёра) на сайте часто есть только на схеме
      // района, а в базе координат ещё нет. Показываем их в книге и
      // подсказываем поставить «обновить»: сами ничего не пишем.
      const siteHasCoords =
        site.latitude !== undefined && site.longitude !== undefined;
      const coordsFromSite =
        matched.latitude === null &&
        matched.type === 'озеро' &&
        siteHasCoords;

      rows.push({
        id: matched.id,
        // «Название в БД» остаётся тем, что уже лежит в базе: сайт часто
        // называет объект короче («ручей Мраморный» → «Мраморный»).
        // Автоматически переименовывать нельзя — заказчик вписывает сюда
        // то имя, которое считает верным; пока не вписал, строка ничего
        // не меняет. Расхождение помечается «пропустить» с примечанием,
        // чтобы фильтр по «обновить» оставался чистым.
        name: matched.name,
        // Ударение с сайта подставляем сами: это не переименование,
        // а заполнение отдельной колонки, которую иначе пришлось бы
        // набирать руками. Но действие остаётся «пропустить»: применит
        // его человек, поставив «обновить».
        nameStressed: stressFromSite
          ? site.name
          : (matched.name_stressed ?? ''),
        siteName: site.name,
        type: matched.type,
        url: matched.url,
        parentId: matched.parent_id ?? '',
        parentName: matched.parent_name ?? '',
        latitude: coordsFromSite
          ? Number(site.latitude)
          : matched.latitude === null
            ? null
            : Number(matched.latitude),
        longitude: coordsFromSite
          ? Number(site.longitude)
          : matched.longitude === null
            ? null
            : Number(matched.longitude),
        coordSource: coordsFromSite
          ? (site.coordSource ?? '')
          : (matched.coord_source ?? ''),
        mapScale:
          matched.map_scale ??
          (matched.type === 'озеро' ? 13 : ''),
        nakarteUrl: '',
        action: 'пропустить',
        note: coordsFromSite
          ? 'координаты со схемы сайта — поставьте «обновить», если нужны'
          : stressFromSite
            ? 'ударение с сайта — поставьте «обновить», если нужно'
            : sameName
              ? site.orphan
                ? 'страница вне списка района'
                : ''
              : `на сайте имя «${site.name}» — решите, какое оставить`,
      });
      continue;
    }

    // На сайте иногда две страницы одного объекта (опечатка в слаге):
    // `river/dodoandy` и `river/dodoandi`. Если в базе уже есть объект
    // с тем же именем, типом и родителем, второй страницей его не заводим —
    // показываем как «пропустить», пусть заказчик решит, дубль это или нет.
    const twin = byNameTypeParent.get(
      [site.name.toLowerCase(), site.type.toLowerCase(), parentId].join('|'),
    );

    if (twin) {
      usedDbIds.add(twin.id);

      rows.push({
        id: twin.id,
        name: twin.name,
        nameStressed: twin.name_stressed ?? '',
        siteName: site.name,
        type: twin.type,
        url: twin.url ?? '',
        parentId: twin.parent_id ?? '',
        parentName: twin.parent_name ?? '',
        latitude: twin.latitude === null ? null : Number(twin.latitude),
        longitude: twin.longitude === null ? null : Number(twin.longitude),
        coordSource: twin.coord_source ?? '',
        mapScale: twin.map_scale ?? (twin.type === 'озеро' ? 13 : ''),
        nakarteUrl: '',
        action: 'пропустить',
        note: `в базе уже есть с другой ссылкой; на сайте ${site.url} — возможно, дубль страницы`,
      });
      continue;
    }

    // Объекта в базе нет: он появится по действию «создать».
    const cleanName = stripStress(site.name);
    rows.push({
      id: '',
      // Имя сразу подставлено с сайта — заказчику остаётся его проверить
      // и поправить там, где сайт назвал объект иначе, чем нужно в базе.
      // Ударение в рабочее имя не попадает: оно живёт отдельной колонкой.
      name: cleanName,
      nameStressed: cleanName !== site.name ? site.name : '',
      siteName: site.name,
      type: site.type,
      url: site.url,
      parentId,
      parentName: regionName,
      latitude: site.latitude ?? null,
      longitude: site.longitude ?? null,
      coordSource: site.coordSource ?? '',
      mapScale: site.type === 'озеро' ? 13 : '',
      nakarteUrl: '',
      action: 'создать',
      note: 'в базе нет',
    });
  }

  // Объекты базы, которым не нашлось пары на сайте: без ссылки или страница
  // исчезла. Их не трогаем — просто показываем, чтобы не потерялись.
  for (const row of objects) {
    if (usedDbIds.has(row.id)) continue;

    rows.push({
      id: row.id,
      name: row.name,
      nameStressed: row.name_stressed ?? '',
      siteName: '',
      type: row.type,
      url: row.url ?? '',
      parentId: row.parent_id ?? '',
      parentName: row.parent_name ?? '',
      latitude: row.latitude === null ? null : Number(row.latitude),
      longitude: row.longitude === null ? null : Number(row.longitude),
      coordSource: row.coord_source ?? '',
      mapScale: row.map_scale ?? (row.type === 'озеро' ? 13 : ''),
      nakarteUrl: '',
      action: 'пропустить',
      note: row.url ? 'на сайте не найдено' : 'нет ссылки на сайт',
    });
  }

  // Сверху — то, что требует решения: создать, потом обновить, потом
  // остальное; внутри — по типу и имени, чтобы таблица читалась.
  const actionOrder = { создать: 0, обновить: 1, пропустить: 2 };
  rows.sort(
    (left, right) =>
      actionOrder[left.action] - actionOrder[right.action] ||
      left.type.localeCompare(right.type, 'ru') ||
      left.name.localeCompare(right.name, 'ru'),
  );

  const workbook = new Workbook();
  workbook.creator = 'PeakHunter';
  workbook.created = new Date();

  const sheet = workbook.addWorksheet('Объекты', {
    views: [{ state: 'frozen', ySplit: 1 }],
  });
  sheet.columns = COLUMNS.map((column) => ({
    header: column.header,
    key: column.key,
    width: column.width,
  }));
  sheet.getRow(1).font = { bold: true };
  sheet.autoFilter = {
    from: 'A1',
    to: `${String.fromCharCode(64 + COLUMNS.length)}1`,
  };

  for (const row of rows) {
    const added = sheet.addRow(row);
    added.getCell('latitude').numFmt = '0.000000';
    added.getCell('longitude').numFmt = '0.000000';
  }

  addHelpSheet(workbook);
  await workbook.xlsx.writeFile(args.out);

  const counts = rows.reduce((acc, row) => {
    acc[row.action] = (acc[row.action] ?? 0) + 1;
    return acc;
  }, {});

  console.log(`Книга: ${args.out}`);
  console.log(`Строк: ${rows.length}`);
  for (const action of ['создать', 'обновить', 'пропустить']) {
    console.log(`  ${action}: ${counts[action] ?? 0}`);
  }
}

function addHelpSheet(workbook) {
  const sheet = workbook.addWorksheet('Справка');
  sheet.getColumn(1).width = 108;

  const lines = [
    'Импорт справочника объектов: база и сайт рядом',
    '',
    '«Название на nature.baikal.ru» — как объект назван на сайте. Только для сверки.',
    '«Название в БД» — то, что попадёт в базу. Правится здесь: это ваша колонка.',
    '«Название с ударением» — вариант для карточки (Хабара́й). Почти всегда пусто;',
    '  если заполнено, отличается от «Название в БД» только знаками ударения.',
    '',
    'Действие уже расставлено, его можно менять:',
    '  создать    — объекта нет в базе: строка заведёт его (ID пуст);',
    '  пропустить — объект есть в базе: строка ничего не меняет;',
    '  обновить   — ставите сами, когда правили строку (имя, координаты, масштаб).',
    '',
    'Ударение — только в колонке «Название с ударением»; в «Название в БД» его нет.',
    'Если имена разошлись, «Название в БД» оставлено текущим, а имя сайта —',
    'в соседней колонке. Впишите нужное в «Название в БД» и поставьте действие',
    '«обновить» — тогда объект переименуется.',
    '',
    'Остальные колонки заполнены из базы (для новых объектов — с сайта):',
    '  Тип, Ссылка, Родитель (ID), Широта, Долгота, Источник.',
    '  Координаты новых объектов взяты с сайта; у существующих не меняются.',
    '',
    'Озёра — площадные объекты. Им проставлен «Масштаб» 13 по умолчанию:',
    '  в кадр nakarte.me попадает само озеро, а не точка на берегу.',
    '  Если в базе у озера координат ещё нет, в книге показаны координаты',
    '  со схемы сайта; поставьте «обновить», чтобы их записать.',
    '',
    '«nakarte.me» — необязательная ссылка вида',
    '  https://nakarte.me/#m=13/52.47943/108.45703 (объект в центре карты).',
    '  Если она заполнена при действии «создать» или «обновить», координаты',
    '  берутся из ссылки, а источник становится exact. Сама ссылка в базу не',
    '  попадает: это способ ввести точку руками.',
    '',
    'Дальше: админка → «Обмен объектами» → выбрать файл → «Проверить файл» →',
    '«Применить». До «Применить» база не меняется, ошибки видно в проверке.',
    'Импорт ничего не удаляет.',
  ];

  lines.forEach((line, index) => {
    const row = sheet.getRow(index + 1);
    row.getCell(1).value = line;
    if (index === 0) row.font = { bold: true, size: 13 };
    if (line.startsWith('  ')) row.getCell(1).alignment = { indent: 1 };
  });
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

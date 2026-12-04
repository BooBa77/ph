/**
 * «Сборная» книга обмена: справочник в базе рядом с сайтом
 * nature.baikal.ru.
 *
 * Заказчик 04.12.2026: книгу он скачивает из админки, правит и грузит
 * обратно. Поэтому сводную собирает backend: строки базы + снимок сайта.
 * Снимок — файл `site-objects.json` (и `site-objects-orphans.json` рядом);
 * его обновляет скрипт `scripts/nature-site.mjs`, на проде — по cron.
 * Если файла нет, админка отдаёт прежнюю книгу только из базы.
 *
 * Слияние повторяет `nature-import-book.mjs` (теперь скрипт — тонкая
 * обёртка над этим модулем): ключ объекта — `<раздел>|<слаг>` из ссылки,
 * у сайта дубли страниц схлопываются, у базы дубли ссылок берутся по
 * первой строке. Дубль по «имя+тип+родитель» показывается как «пропустить»:
 * на сайте бывают две страницы одного объекта (опечатка в слаге).
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { Workbook } from 'exceljs';

import {
  stripStress,
  type ObjectsExportRow,
} from './objects-xlsx';

/** Переменная окружения с путём к снимку сайта. */
export const SITE_SNAPSHOT_ENV = 'OBJECTS_SITE_SNAPSHOT';

export const BOOK_SHEET = 'Объекты';
export const BOOK_HELP_SHEET = 'Справка';

export type BookAction = 'создать' | 'обновить' | 'пропустить';

/** Объект сайта в снимке (`scripts/data/nature/site-objects.json`). */
export interface SiteBookObject {
  region: string;
  section: string;
  slug: string;
  name: string;
  type: string;
  url: string;
  latitude?: number;
  longitude?: number;
  coordSource?: string;
  /** Страница вне списков районов — найдена прямыми ссылками. */
  orphan?: boolean;
}

export interface SiteSnapshot {
  collectedAt?: string;
  regions: { code: string; name: string }[];
  objects: SiteBookObject[];
}

export interface DbRegion {
  id: string;
  name: string;
}

/** Строка сводной книги: база + имя сайта + готовое действие. */
export interface SiteBookRow {
  id: string;
  name: string;
  nameStressed: string;
  siteName: string;
  type: string;
  url: string;
  parentId: string;
  parentName: string;
  latitude: number | null;
  longitude: number | null;
  mapScale: number | null;
  coordSource: string;
  nakarteUrl: string;
  action: BookAction;
  note: string;
}

/** Путь к снимку по умолчанию — от каталога backend. */
export function siteSnapshotPath(): string {
  return (
    process.env[SITE_SNAPSHOT_ENV] ??
    join(process.cwd(), 'scripts', 'data', 'nature', 'site-objects.json')
  );
}

/**
 * Прочитать снимок сайта. `null` — файла нет или он битый: админка
 * в этом случае отдаёт книгу только из базы, а не падает с 500.
 */
export function readSiteSnapshot(
  path: string = siteSnapshotPath(),
): SiteSnapshot | null {
  try {
    const snapshot = JSON.parse(readFileSync(path, 'utf8')) as SiteSnapshot;
    if (!Array.isArray(snapshot.objects)) return null;

    const orphans = readOrphans(join(dirname(path), 'site-objects-orphans.json'));

    return { ...snapshot, objects: [...snapshot.objects, ...orphans] };
  } catch {
    return null;
  }
}

function readOrphans(path: string): SiteBookObject[] {
  try {
    const file = JSON.parse(readFileSync(path, 'utf8')) as {
      objects?: SiteBookObject[];
    };

    return Array.isArray(file.objects) ? file.objects : [];
  } catch {
    return [];
  }
}

/** `<раздел>|<слаг>` из ссылки — тот же ключ, что у сверки с сайтом. */
function linkParts(url: string | null): { section: string; slug: string } | null {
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

/**
 * В старых записях базы ударение попало в имя HTML-сущностью
 * («Ина&#769;»). Сущность — это текст, а не буква: поиск её не находит,
 * а карточка показывает как есть. Декодируем, чтобы книга показала
 * «Ина», а ударение ушло в свою колонку.
 */
export function decodeStressEntities(value: string): string {
  return value.replace(/&#(?:0*769|x0*301);/gi, '\u0301');
}

/**
 * Собрать строки сводной книги.
 *
 * Порядок: «создать», «обновить», «пропустить»; внутри — по типу и имени.
 * Так заказчик сразу видит, где нужны решения.
 */
export function buildSiteBookRows(
  dbRows: ObjectsExportRow[],
  regions: DbRegion[],
  snapshot: SiteSnapshot,
): SiteBookRow[] {
  const regionCodeToName = new Map(
    snapshot.regions.map((region) => [region.code, region.name]),
  );
  const regionIdByName = new Map(regions.map((row) => [row.name, row.id]));

  /** Сайт по ключу: объект в двух районах — одна строка. */
  const siteByKey = new Map<string, SiteBookObject>();
  for (const object of snapshot.objects) {
    const key = `${object.section}|${object.slug}`;
    const previous = siteByKey.get(key);

    if (!previous) {
      siteByKey.set(key, { ...object });
    } else if (object.orphan) {
      previous.orphan = true;
    }
  }

  /** База по ключу ссылки: две строки на одну страницу — берём первую. */
  const dbByKey = new Map<string, ObjectsExportRow>();
  for (const row of dbRows) {
    const parts = linkParts(row.url);
    if (!parts) continue;

    const key = `${parts.section}|${parts.slug}`;
    if (!dbByKey.has(key)) dbByKey.set(key, row);
  }

  /** «имя|тип|родитель» → объект базы: так ловим дубли страниц сайта. */
  const byNameTypeParent = new Map<string, ObjectsExportRow>();
  for (const row of dbRows) {
    byNameTypeParent.set(
      [row.name.toLowerCase(), row.type.toLowerCase(), row.parentId ?? ''].join(
        '|',
      ),
      row,
    );
  }

  const usedDbIds = new Set<string>();
  const rows: SiteBookRow[] = [];

  for (const [key, site] of siteByKey) {
    const matched = dbByKey.get(key) ?? null;
    const regionName = regionCodeToName.get(site.region) ?? site.region;
    const parentId = regionIdByName.get(regionName) ?? '';

    if (matched) {
      usedDbIds.add(matched.id);

      const decoded = decodeStressEntities(matched.name);
      const legacyName = decoded !== matched.name;
      const sameName = decoded === site.name;
      // Имена совпадают, если не считать знаков ударения: «Хабарай»
      // и «Хабара́й» — один объект, а ударение — отдельная колонка.
      const sameNameWithoutStress =
        stripStress(decoded) === stripStress(site.name);
      const stressFromSite =
        sameNameWithoutStress &&
        !sameName &&
        matched.nameStressed !== site.name;

      const siteHasCoords =
        site.latitude !== undefined && site.longitude !== undefined;
      const coordsFromSite =
        matched.latitude === null &&
        matched.type === 'озеро' &&
        siteHasCoords;

      // «Обновить» заранее — только там, где кроме ударения (или
      // сущности в имени) ничего не меняется: решение заказчика
      // 04.12.2026, иначе эти строки никто не переведёт руками.
      const action: BookAction =
        legacyName || stressFromSite ? 'обновить' : 'пропустить';

      rows.push({
        id: matched.id,
        name: legacyName ? stripStress(decoded) : decoded,
        nameStressed: legacyName
          ? decoded
          : stressFromSite
            ? site.name
            : (matched.nameStressed ?? ''),
        siteName: site.name,
        type: matched.type,
        url: matched.url ?? '',
        parentId: matched.parentId ?? '',
        parentName: matched.parentName ?? '',
        latitude:
          coordsFromSite && site.latitude !== undefined
            ? Number(site.latitude)
            : matched.latitude,
        longitude:
          coordsFromSite && site.longitude !== undefined
            ? Number(site.longitude)
            : matched.longitude,
        coordSource: coordsFromSite
          ? (site.coordSource ?? '')
          : (matched.coordSource ?? ''),
        mapScale:
          matched.mapScale ?? (matched.type === 'озеро' ? 13 : null),
        nakarteUrl: '',
        action,
        note: legacyName
          ? 'в базе имя с HTML-сущностью — запись исправит'
          : stressFromSite
            ? 'только ударение — запись добавит его в карточку'
            : coordsFromSite
              ? 'координаты со схемы сайта — поставьте «обновить», если нужны'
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
    // с тем же именем, типом и родителем, второй страницей его не заводим.
    const twin = byNameTypeParent.get(
      [site.name.toLowerCase(), site.type.toLowerCase(), parentId].join('|'),
    );

    if (twin) {
      usedDbIds.add(twin.id);

      rows.push({
        id: twin.id,
        name: twin.name,
        nameStressed: twin.nameStressed ?? '',
        siteName: site.name,
        type: twin.type,
        url: twin.url ?? '',
        parentId: twin.parentId ?? '',
        parentName: twin.parentName ?? '',
        latitude: twin.latitude,
        longitude: twin.longitude,
        coordSource: twin.coordSource ?? '',
        mapScale: twin.mapScale ?? (twin.type === 'озеро' ? 13 : null),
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
      mapScale: site.type === 'озеро' ? 13 : null,
      nakarteUrl: '',
      action: 'создать',
      note: 'в базе нет',
    });
  }

  // Объекты базы, которым не нашлось пары на сайте: без ссылки или страница
  // исчезла. Их не трогаем — показываем, чтобы не потерялись.
  for (const row of dbRows) {
    if (usedDbIds.has(row.id)) continue;

    rows.push({
      id: row.id,
      name: row.name,
      nameStressed: row.nameStressed ?? '',
      siteName: '',
      type: row.type,
      url: row.url ?? '',
      parentId: row.parentId ?? '',
      parentName: row.parentName ?? '',
      latitude: row.latitude,
      longitude: row.longitude,
      coordSource: row.coordSource ?? '',
      mapScale: row.mapScale ?? (row.type === 'озеро' ? 13 : null),
      nakarteUrl: '',
      action: 'пропустить',
      note: row.url ? 'на сайте не найдено' : 'нет ссылки на сайт',
    });
  }

  const actionOrder: Record<BookAction, number> = {
    создать: 0,
    обновить: 1,
    пропустить: 2,
  };

  rows.sort(
    (left, right) =>
      actionOrder[left.action] - actionOrder[right.action] ||
      left.type.localeCompare(right.type, 'ru') ||
      left.name.localeCompare(right.name, 'ru'),
  );

  return rows;
}

const BOOK_COLUMNS = [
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
] as const;

/** Собрать сводную книгу: лист «Объекты» и лист «Справка». */
export async function buildSiteBookWorkbook(
  rows: SiteBookRow[],
  collectedAt?: string,
): Promise<Buffer> {
  const workbook = new Workbook();
  workbook.creator = 'PeakHunter';
  workbook.created = new Date();

  const sheet = workbook.addWorksheet(BOOK_SHEET, {
    views: [{ state: 'frozen', ySplit: 1 }],
  });

  sheet.columns = BOOK_COLUMNS.map((column) => ({
    header: column.header,
    key: column.key,
    width: column.width,
  }));
  sheet.getRow(1).font = { bold: true };
  sheet.autoFilter = {
    from: 'A1',
    to: `${String.fromCharCode(64 + BOOK_COLUMNS.length)}1`,
  };

  for (const row of rows) {
    const added = sheet.addRow(row);
    added.getCell('latitude').numFmt = '0.000000';
    added.getCell('longitude').numFmt = '0.000000';
  }

  addBookHelpSheet(workbook, collectedAt);

  return Buffer.from(await workbook.xlsx.writeBuffer());
}

function addBookHelpSheet(
  workbook: Workbook,
  collectedAt?: string,
): void {
  const sheet = workbook.addWorksheet(BOOK_HELP_SHEET);
  sheet.getColumn(1).width = 108;

  const lines = [
    'Импорт справочника объектов: база и сайт рядом',
    '',
    '«Название на nature.baikal.ru» — как объект назван на сайте. Только для сверки.',
    '«Название в БД» — то, что попадёт в базу. Правится здесь: это ваша колонка.',
    '«Название с ударением» — вариант для карточки (Хабара́й). Почти всегда пусто;',
    '  если заполнено — это всё имя или его часть, отличающаяся только знаком',
    '  ударения: «губа Турка» → «Турка́» (в карточке «губа Турка (Турка́)»).',
    '',
    'Действие уже расставлено, его можно менять:',
    '  создать    — объекта нет в базе: строка заведёт его (ID пуст);',
    '  пропустить — объект есть в базе: строка ничего не меняет;',
    '  обновить   — строка меняет объект. Ударение и старые имена с HTML-',
    '               сущностью уже помечены «обновить»; остальное ставьте сами,',
    '               когда правите имя, координаты или масштаб.',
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
    'Пустая ячейка у «обновить» очищает поле. Если объект сайта не нужен —',
    'поставьте «пропустить», а не удаляйте строку: удаления в импорте нет.',
    '',
    'Дальше: админка → «Обмен объектами» → выбрать файл → «Проверить файл» →',
    '«Применить». До «Применить» база не меняется, ошибки видно в проверке.',
    '',
    collectedAt
      ? `Снимок сайта: ${collectedAt}.`
      : 'Снимок сайта: дата неизвестна.',
    'Импорт ничего не удаляет.',
  ];

  lines.forEach((line, index) => {
    const row = sheet.getRow(index + 1);
    row.getCell(1).value = line;
    if (index === 0) row.font = { bold: true, size: 13 };
    if (line.startsWith('  ')) row.getCell(1).alignment = { indent: 1 };
  });
}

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
  isStressedVariant,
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
  /**
   * Название места со страницы («Район: Китойские Гольцы»), если оно
   * точнее района из `region`. Заполняет `nature-orphans.mjs`.
   */
  location?: string;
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

/** Ключ строки книги по ссылке базы. */
function linkKey(url: string | null): string | null {
  const parts = linkParts(url);
  return parts ? `${parts.section}|${parts.slug}` : null;
}

/** «имя|тип|родитель» — ключ, по которому ловятся дубли страниц сайта. */
function nameTypeParentKey(
  name: string,
  type: string,
  parentId: string,
): string {
  return [name.toLowerCase(), type.toLowerCase(), parentId].join('|');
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
 *
 * **Один объект — одна строка.** У сайта бывает несколько страниц одного
 * объекта (`river/dodoandy` и `river/dodoandi`), а в базе — несколько копий
 * одного объекта в разных районах (Ока заведена в пяти). Это разные вещи:
 *  - вторую страницу сайта не заводим строкой, её ссылка уходит
 *    в примечание к основной строке;
 *  - копию в другом районе показываем отдельной строкой: у неё свой ID
 *    и свой родитель, и раньше именно она попадала в «на сайте не найдено»,
 *    потому что книга брала только первую строку на страницу.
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

  /** Сайт по ключу: объект в двух районах — одна страница. */
  const siteByKey = new Map<string, SiteBookObject>();
  for (const object of snapshot.objects) {
    const key = `${object.section}|${object.slug}`;
    const previous = siteByKey.get(key);

    if (!previous) {
      siteByKey.set(key, { ...object });
    } else {
      if (object.orphan) previous.orphan = true;
      if (object.location && !previous.location) {
        previous.location = object.location;
      }

      // Одна и та же страница в разных районах: координата бывает только
      // в одной записи (у «Жохоя» — в Мунку, у «Байкала» — на Ольхоне).
      // Пустая запись не должна затирать заполненную, а точная — приближённую.
      const rank = (site: SiteBookObject): number =>
        site.coordSource === 'exact' ? 3 : site.latitude !== undefined ? 1 : 0;

      if (rank(object) > rank(previous)) {
        previous.latitude = object.latitude;
        previous.longitude = object.longitude;
        previous.coordSource = object.coordSource;
      }
    }
  }

  /**
   * База по ключу ссылки. Строк на один ключ может быть несколько: это
   * один объект, заведённый в разных районах. Все они нужны в книге.
   */
  const dbByKey = new Map<string, ObjectsExportRow[]>();
  for (const row of dbRows) {
    const key = linkKey(row.url);
    if (!key) continue;

    const list = dbByKey.get(key);
    if (list) list.push(row);
    else dbByKey.set(key, [row]);
  }

  /** «имя|тип|родитель» → объект базы: так ловим дубли страниц сайта. */
  const byNameTypeParent = new Map<string, ObjectsExportRow>();
  for (const row of dbRows) {
    const key = nameTypeParentKey(row.name, row.type, row.parentId ?? '');
    if (!byNameTypeParent.has(key)) byNameTypeParent.set(key, row);
  }

  /** Все объекты базы по имени — для точного родителя у orphan-страниц. */
  const byName = new Map<string, ObjectsExportRow[]>();
  for (const row of dbRows) {
    const name = row.name.toLowerCase();
    const list = byName.get(name);
    if (list) list.push(row);
    else byName.set(name, [row]);
  }

  /**
   * Родитель для новой строки. У страницы вне списков района
   * «Географическое положение» может назвать хребет точнее района
   * («Район: Китойские Гольцы»); если такой объект есть в базе, берём его.
   */
  const parentIdForSite = (site: SiteBookObject): string => {
    const regionName = regionCodeToName.get(site.region) ?? site.region;
    const regionId = regionIdByName.get(regionName) ?? '';

    if (site.orphan && site.location) {
      const candidates = byName.get(site.location.toLowerCase()) ?? [];
      const local = candidates.find(
        (candidate) => (candidate.parentId ?? '') === regionId,
      );
      if (local) return local.id;
      if (candidates.length === 1) return candidates[0].id;
    }

    return regionId;
  };

  /**
   * Вторые страницы сайта того же объекта. Их не заводим строкой: иначе
   * в книге два раза один ID и кажется, что в базе дубль. Ссылку покажем
   * в примечании к основной строке.
   */
  const twinPagesByDbId = new Map<string, SiteBookObject[]>();
  const usedSiteKeys = new Set<string>();

  for (const [key, site] of siteByKey) {
    if (dbByKey.has(key)) continue;

    const twin = byNameTypeParent.get(
      nameTypeParentKey(site.name, site.type, parentIdForSite(site)),
    );
    if (!twin) continue;

    const pages = twinPagesByDbId.get(twin.id);
    if (pages) pages.push(site);
    else twinPagesByDbId.set(twin.id, [site]);
    usedSiteKeys.add(key);
  }

  /** Основная копия — та, что лежит в «своём» районе страницы сайта. */
  const primaryByKey = new Map<string, ObjectsExportRow>();
  for (const [key, rows] of dbByKey) {
    const site = siteByKey.get(key);
    const parentId = site ? parentIdForSite(site) : '';
    primaryByKey.set(
      key,
      rows.find((row) => (row.parentId ?? '') === parentId) ?? rows[0],
    );
  }

  const rows: SiteBookRow[] = [];

  for (const matched of dbRows) {
    const key = linkKey(matched.url);
    const exact = key ? (siteByKey.get(key) ?? null) : null;
    const twinPages = twinPagesByDbId.get(matched.id) ?? [];
    const site = exact ?? twinPages[0] ?? null;

    if (key && exact) usedSiteKeys.add(key);

    if (!site) {
      rows.push({
        id: matched.id,
        name: matched.name,
        nameStressed: matched.nameStressed ?? '',
        siteName: '',
        type: matched.type,
        url: matched.url ?? '',
        parentId: matched.parentId ?? '',
        parentName: matched.parentName ?? '',
        latitude: matched.latitude,
        longitude: matched.longitude,
        coordSource: matched.coordSource ?? '',
        mapScale: matched.mapScale ?? (matched.type === 'озеро' ? 13 : null),
        nakarteUrl: '',
        action: 'пропустить',
        note: matched.url ? 'на сайте не найдено' : 'нет ссылки на сайт',
      });
      continue;
    }

    const decoded = decodeStressEntities(matched.name);
    const legacyName = decoded !== matched.name;
    const sameName = decoded === site.name;
    const sameNameWithoutStress =
      stripStress(decoded) === stripStress(site.name);
    const siteHasStress = stripStress(site.name) !== site.name;
    const stressAlready =
      siteHasStress &&
      matched.nameStressed === site.name &&
      isStressedVariant(site.name, decoded);
    const stressFromSite =
      siteHasStress &&
      matched.nameStressed !== site.name &&
      isStressedVariant(site.name, decoded);

    const primary = key ? primaryByKey.get(key) : undefined;
    const isCopy = primary !== undefined && primary.id !== matched.id;

    const siteHasCoords =
      site.latitude !== undefined && site.longitude !== undefined;
    const coordsFromSite =
      matched.latitude === null &&
      matched.type === 'озеро' &&
      siteHasCoords;

    const notes: string[] = [];

    if (legacyName) {
      notes.push('в базе имя с HTML-сущностью — запись исправит');
    } else if (stressFromSite) {
      notes.push('только ударение — запись добавит его в карточку');
    } else if (!sameName && !stressAlready && !sameNameWithoutStress) {
      notes.push(`на сайте имя «${site.name}» — решите, какое оставить`);
    }

    if (coordsFromSite) {
      notes.push('координаты со схемы сайта — поставьте «обновить», если нужны');
    }

    if (site.orphan) {
      const location = site.location?.trim();
      if (!location) {
        notes.push('страница вне списка района (по снимку сайта) — в базе уже есть');
      } else if (location === matched.parentName) {
        notes.push(
          `страница вне списка района (по снимку сайта); ` +
            `на сайте место: «${location}»`,
        );
      } else {
        notes.push(
          `страница вне списка района (по снимку сайта); ` +
            `на сайте место: «${location}», ` +
            `в базе родитель: «${matched.parentName ?? '—'}»`,
        );
      }
    }

    if (!isCopy && twinPages.length > 0) {
      notes.push(
        `на сайте ещё ${twinPages.length === 1 ? 'страница' : 'страницы'} ` +
          `${twinPages.map((page) => page.url).join(', ')} — тот же объект, ` +
          'в базе одна запись, вторая страница не заводится',
      );
    }

    if (isCopy && primary) {
      notes.unshift(
        `та же страница сайта, что у ID ${primary.id}, — объект повторён ` +
          'в другом районе, это не ошибка',
      );
    }

    rows.push({
      id: matched.id,
      name: legacyName ? stripStress(decoded) : decoded,
      nameStressed: legacyName
        ? decoded
        : stressFromSite || stressAlready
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
      mapScale: matched.mapScale ?? (matched.type === 'озеро' ? 13 : null),
      nakarteUrl: '',
      action: legacyName || stressFromSite ? 'обновить' : 'пропустить',
      note: notes.join('; '),
    });
  }

  // Страницы сайта, которым не нашлось пары в базе: они появятся по «создать».
  for (const [key, site] of siteByKey) {
    if (usedSiteKeys.has(key)) continue;

    const cleanName = stripStress(site.name);
    const notes = ['в базе нет'];
    if (site.orphan) {
      notes.push(
        site.location
          ? `страница вне списка района (по снимку сайта); ` +
            `на сайте место: «${site.location}»`
          : 'страница вне списка района (по снимку сайта)',
      );
    }

    rows.push({
      id: '',
      name: cleanName,
      nameStressed: cleanName !== site.name ? site.name : '',
      siteName: site.name,
      type: site.type,
      url: site.url,
      parentId: parentIdForSite(site),
      parentName: '',
      latitude: site.latitude ?? null,
      longitude: site.longitude ?? null,
      coordSource: site.coordSource ?? '',
      mapScale: site.type === 'озеро' ? 13 : null,
      nakarteUrl: '',
      action: 'создать',
      note: notes.join('; '),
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
      left.name.localeCompare(right.name, 'ru') ||
      left.id.localeCompare(right.id, 'ru', { numeric: true }),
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
    'Один объект может быть заведён в нескольких районах — это отдельные',
    'строки с разными ID и одним адресом страницы. Такие копии помечены',
    '«пропустить» и примечанием «повторён в другом районе»: это не ошибка.',
    'Если у сайта две страницы одного объекта (опечатка в слаге), в книге',
    'одна строка, а вторая ссылка — в примечании; в базу она не попадает.',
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
    'Дальше: админка → «nature.baikal.ru» → выбрать файл → «Проверить файл» →',
    '«Применить». До «Применить» база не меняется, ошибки видно в проверке.',
    '',
    collectedAt
      ? `Снимок сайта: ${collectedAt}.`
      : 'Снимок сайта: дата неизвестна.',
    'Снимок — копия сайта на эту дату: страница, изменившаяся позже,',
    'попадёт в книгу только после следующего снимка (на проде — раз в неделю).',
    'Импорт ничего не удаляет.',
  ];

  lines.forEach((line, index) => {
    const row = sheet.getRow(index + 1);
    row.getCell(1).value = line;
    if (index === 0) row.font = { bold: true, size: 13 };
    if (line.startsWith('  ')) row.getCell(1).alignment = { indent: 1 };
  });
}

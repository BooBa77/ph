/**
 * Обмен справочником объектов через XLSX (04.12.2026).
 *
 * Заказчик: объектов больше четырёх тысяч, править их по одному в вебе
 * неудобно; проще выгрузить книгу, поправить в Excel и загрузить обратно.
 * Поэтому здесь две стороны одного формата:
 *
 *  - `buildObjectsWorkbook` собирает книгу «как есть» с листом «Объекты»
 *    и листом «Справка»;
 *  - `parseObjectsWorkbook` читает её обратно (и любую книгу с тем же
 *    набором колонок — человек мог сохранить файл заново);
 *  - `planObjectsImport` — чистая функция: сравнивает строки файла
 *    со справочником и говорит, что будет создано, обновлено или почему
 *    строка не годится. Запись в базу делает сервис, и только после
 *    явного «Применить».
 *
 * Почему разбор и план отдельно от базы: это единственная часть, которую
 * можно проверить юнит-тестом без Postgres. Ошибка в правилах импорта
 * стоит дорого — она молча портит справочник.
 *
 * **Ничего не удаляет.** Импорт умеет создавать и обновлять; удаление
 * объекта — отдельное решение (на объекты ссылаются походы), и кнопкой
 * в Excel его быть не должно.
 */
import { BadRequestException } from '@nestjs/common';
import { Workbook, type CellValue } from 'exceljs';

/** Лист с данными. По нему же ищем книгу, если листов несколько. */
export const OBJECTS_SHEET = 'Объекты';

/** Лист с пояснениями — чтобы файл читался без документации рядом. */
const HELP_SHEET = 'Справка';

/**
 * Потолок строк. Справочник — 4213 объекта; 20 000 берётся с запасом
 * на несколько лет и при этом не даёт загрузить в память что угодно:
 * разбор книги и превью целиком живут в памяти запроса.
 */
export const OBJECTS_IMPORT_LIMIT = 20_000;

/** Поля, которые читаются из книги. */
export interface ParsedObjectsRow {
  /** Номер строки в книге — по нему админ ищет ошибку. */
  rowNumber: number;
  id: string | null;
  name: string;
  /** Имя с ударением для показа (U+0301); пусто — как в имени. */
  nameStressed: string | null;
  type: string;
  url: string | null;
  parentId: string | null;
  latitude: number | null;
  longitude: number | null;
  coordSource: 'exact' | 'scheme' | null;
  /** Зум карты nakarte.me, 1…19; пусто — правило карточки. */
  mapScale: number | null;
  /**
   * Ссылка nakarte.me из книги. Не хранится: из неё берутся координаты,
   * когда действие «создать» или «обновить».
   */
  nakarteUrl: string | null;
  action: 'create' | 'update' | 'skip' | null;
  comment: string | null;
  /** Ошибки разбора ячеек: «широта не число», «источник не распознан». */
  errors: string[];
}

/** Строка выгрузки: то, что лежит в базе. */
export interface ObjectsExportRow {
  id: string;
  name: string;
  nameStressed: string | null;
  type: string;
  url: string | null;
  parentId: string | null;
  parentName: string | null;
  latitude: number | null;
  longitude: number | null;
  coordSource: 'exact' | 'scheme' | null;
  mapScale?: number | null;
}

/** Объект справочника в том виде, в каком его видит сравнение. */
export interface ExistingObject {
  id: string;
  name: string;
  nameStressed: string | null;
  type: string;
  url: string | null;
  parentId: string | null;
  latitude: number | null;
  longitude: number | null;
  coordSource: 'exact' | 'scheme' | null;
  mapScale: number | null;
}

export type ObjectsImportStatus =
  | 'create'
  | 'update'
  | 'unchanged'
  | 'skip'
  | 'error';

/** Одно изменённое поле: «Широта: 51.7 → 51.719281». */
export interface ObjectsImportChange {
  field: string;
  from: string | null;
  to: string | null;
}

export interface ObjectsImportItem {
  rowNumber: number;
  status: ObjectsImportStatus;
  name: string;
  targetId: string | null;
  changes: ObjectsImportChange[];
  errors: string[];
}

export interface ObjectsImportPlan {
  totals: Record<ObjectsImportStatus, number> & { rows: number };
  items: ObjectsImportItem[];
}

/**
 * Колонки книги. `parentName` — только для чтения: человеку проще видеть
 * «Олхинское плато», чем помнить id. Меняется родитель колонкой
 * `Родитель (ID)`; одинаковые заголовки специально не совпадают.
 */
const COLUMNS = [
  { key: 'id', header: 'ID', width: 10 },
  { key: 'name', header: 'Название', width: 40 },
  { key: 'nameStressed', header: 'Название с ударением', width: 26 },
  { key: 'type', header: 'Тип', width: 16 },
  { key: 'url', header: 'Ссылка', width: 55 },
  { key: 'parentId', header: 'Родитель (ID)', width: 14 },
  { key: 'parentName', header: 'Родитель', width: 28 },
  { key: 'latitude', header: 'Широта', width: 14 },
  { key: 'longitude', header: 'Долгота', width: 14 },
  { key: 'mapScale', header: 'Масштаб', width: 10 },
  { key: 'coordSource', header: 'Источник', width: 12 },
  { key: 'nakarteUrl', header: 'nakarte.me', width: 58 },
  { key: 'action', header: 'Действие', width: 14 },
  { key: 'comment', header: 'Примечание', width: 36 },
] as const;

type ColumnKey = (typeof COLUMNS)[number]['key'];

/** Заголовок → поле. Регистр и лишние пробелы не важны. */
const HEADER_FIELDS: Record<string, ColumnKey> = {
  id: 'id',
  название: 'name',
  'название с ударением': 'nameStressed',
  name_stressed: 'nameStressed',
  // «Сборная» книга (`nature-import-book.mjs`) называет колонку явно:
  // рядом стоит «Название на nature.baikal.ru», и без уточнения их легко
  // перепутать. Обе колонки читаются как одно поле «имя в базе».
  'название в бд': 'name',
  name: 'name',
  тип: 'type',
  type: 'type',
  ссылка: 'url',
  url: 'url',
  'родитель (id)': 'parentId',
  parent_id: 'parentId',
  широта: 'latitude',
  latitude: 'latitude',
  долгота: 'longitude',
  longitude: 'longitude',
  масштаб: 'mapScale',
  map_scale: 'mapScale',
  источник: 'coordSource',
  coord_source: 'coordSource',
  'nakarte.me': 'nakarteUrl',
  nakarte: 'nakarteUrl',
  действие: 'action',
  action: 'action',
  примечание: 'comment',
  comment: 'comment',
  // «Название на nature.baikal.ru» и «Родитель» без ID — справочные
  // колонки, их не читаем.
};

/**
 * Собрать книгу для выгрузки.
 *
 * Числа пишутся числами с форматом `0.000000`: Excel не должен
 * превращать координату в «51,976397» при сохранении и обратно.
 */
export async function buildObjectsWorkbook(
  rows: ObjectsExportRow[],
): Promise<Buffer> {
  const workbook = new Workbook();
  workbook.creator = 'PeakHunter';
  workbook.created = new Date();

  const sheet = workbook.addWorksheet(OBJECTS_SHEET, {
    views: [{ state: 'frozen', ySplit: 1 }],
  });

  sheet.columns = COLUMNS.map((column) => ({
    header: column.header,
    key: column.key,
    width: column.width,
  }));
  sheet.getRow(1).font = { bold: true };
  sheet.autoFilter = { from: 'A1', to: `${columnLetter(COLUMNS.length)}1` };

  for (const row of rows) {
    const added = sheet.addRow({
      id: row.id,
      name: row.name,
      nameStressed: row.nameStressed ?? '',
      type: row.type,
      url: row.url ?? '',
      parentId: row.parentId ?? '',
      parentName: row.parentName ?? '',
      latitude: row.latitude,
      longitude: row.longitude,
      mapScale: row.mapScale ?? '',
      coordSource: row.coordSource ?? '',
      nakarteUrl: '',
      // Выгрузка — это уже существующие объекты. «Обновить» здесь означало
      // бы «перезаписать всё»; по правилу обмена такие строки «пропустить»,
      // а «обновить» ставит человек там, где действительно правил.
      action: 'пропустить',
      comment: '',
    });

    added.getCell('latitude').numFmt = '0.000000';
    added.getCell('longitude').numFmt = '0.000000';
  }

  addHelpSheet(workbook);

  const buffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(buffer);
}

/**
 * Лист «Справка»: коротко о формате. Это не украшение — человек откроет
 * книгу через месяц и не вспомнит, что значит «Источник» и можно ли
 * оставить пустой «ID».
 */
function addHelpSheet(workbook: Workbook): void {
  const sheet = workbook.addWorksheet(HELP_SHEET);
  sheet.getColumn(1).width = 110;

  const lines = [
    'Обмен справочником объектов PeakHunter',
    '',
    'Лист «Объекты» — сам справочник. Строки можно править, добавлять и помечать.',
    '',
    'ID — id объекта в базе. Пустой ID означает новый объект.',
    'Название, Тип — обязательны. Название до 200 символов, тип до 50.',
    'Название с ударением — вариант для карточки (например, Хабара́й).',
    '  Почти всегда пусто. Если заполнено — это всё название или его часть,',
    '  отличающиеся только знаками ударения: «губа Турка» → «Турка́».',
    'Ссылка — страница на nature.baikal.ru (до 500 символов), можно пустую.',
    'Родитель (ID) — id района, хребта или другого родителя. Пусто — без родителя.',
    '  Список родителей есть на этом же листе «Объекты»: отфильтруйте',
    '  колонку «Тип» по «район» и возьмите нужный ID.',
    'Широта, Долгота — WGS 84, только вместе. Пусто — координат нет.',
    'Масштаб — зум карты nakarte.me, целое 1…19. Пусто — правило карточки.',
    '  У озёр по умолчанию 13: в кадр должно попадать само озеро.',
    'Источник — exact (точная точка сайта) или scheme (по схеме района).',
    '  Заполняется, только если есть координаты: без источника пара не принимается.',
    'nakarte.me — ссылка вида https://nakarte.me/#m=зум/широта/долгота.',
    '  Если она заполнена, координаты берутся из неё, а не из колонок',
    '  «Широта/Долгота»; источник становится exact. Работает при действии',
    '  «создать» и «обновить», при «пропустить» ссылка не применяется.',
    'Действие — «создать», «обновить» или «пропустить».',
    '  «Пропустить» — строку не трогать, даже если в ней что-то изменено.',
    '  «Обновить» ставит человек там, где он действительно правил строку.',
    'Примечание — свободный текст, в базу не попадает.',
    '',
    'Импорт ничего не удаляет: снять объект можно только вручную и отдельно.',
    'Пустая ячейка у существующего объекта означает «очистить поле»:',
    'стёртая ссылка или координата будет стёрта и в базе.',
    'Сначала «Проверить файл», потом «Применить» — до применения ничего не меняется.',
  ];

  lines.forEach((line, index) => {
    const row = sheet.getRow(index + 1);
    row.getCell(1).value = line;
    if (index === 0) row.font = { bold: true, size: 13 };
    if (line.startsWith('  ')) row.getCell(1).alignment = { indent: 1 };
  });
}

/** A, B, … Z, AA, AB — для autoFilter. Колонок меньше 26, но пусть будет. */
function columnLetter(index: number): string {
  let value = index;
  let letters = '';

  while (value > 0) {
    const remainder = (value - 1) % 26;
    letters = String.fromCharCode(65 + remainder) + letters;
    value = Math.floor((value - 1) / 26);
  }

  return letters;
}

// ─────────────────────────── разбор ───────────────────────────

/**
 * Прочитать книгу. Ошибки уровня файла (не XLSX, нет колонок, пусто) —
 * `BadRequestException`: это ответ админу, а не сбой сервера.
 */
export async function parseObjectsWorkbook(
  buffer: Buffer,
): Promise<ParsedObjectsRow[]> {
  const workbook = new Workbook();

  try {
    // `exceljs` объявляет `load(buffer: Buffer)` по старым типам Node, а Node 24
    // видит Buffer generic-ом (`Buffer<ArrayBufferLike>`). На рантайме это
    // один и тот же Uint8Array, расходятся только объявления.
    await workbook.xlsx.load(buffer as unknown as Parameters<
      typeof workbook.xlsx.load
    >[0]);
  } catch {
    throw new BadRequestException(
      'Файл не открывается как XLSX. Скачайте книгу заново и не пересохраняйте в CSV.',
    );
  }

  const sheet =
    workbook.getWorksheet(OBJECTS_SHEET) ?? workbook.worksheets[0] ?? null;
  if (!sheet) {
    throw new BadRequestException('В книге нет ни одного листа');
  }

  const columns = readHeader(sheet);

  for (const required of ['id', 'name', 'type'] as const) {
    if (!columns.has(required)) {
      throw new BadRequestException(
        'В файле нет колонки «ID», «Название» или «Тип» — это не книга обмена объектов.',
      );
    }
  }

  const rows: ParsedObjectsRow[] = [];

  sheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
    if (rowNumber === 1) return;

    const text = (field: ColumnKey): string => {
      const column = columns.get(field);
      return column === undefined ? '' : cellText(row.getCell(column).value);
    };

    const errors: string[] = [];
    const nakarteUrl = text('nakarteUrl') || null;
    const nakarte = parseNakarteLink(nakarteUrl, errors);
    // Ссылка nakarte.me — способ задать координаты руками. Если она есть,
    // она главнее колонок «Широта/Долгота»: человек поставил точку на карте.
    const latitude = nakarte
      ? nakarte.lat
      : parseCoordinate(text('latitude'), 'Широта', errors);
    const longitude = nakarte
      ? nakarte.lng
      : parseCoordinate(text('longitude'), 'Долгота', errors);
    const parsed: ParsedObjectsRow = {
      rowNumber,
      id: parseId(text('id'), 'ID', errors),
      name: text('name'),
      nameStressed: text('nameStressed') || null,
      type: text('type'),
      url: text('url') || null,
      parentId: parseId(text('parentId'), 'Родитель (ID)', errors),
      latitude,
      longitude,
      coordSource: nakarte
        ? 'exact'
        : parseCoordSource(text('coordSource'), errors),
      mapScale: parseMapScale(text('mapScale'), errors),
      nakarteUrl,
      action: parseAction(text('action'), errors),
      comment: text('comment') || null,
      errors,
    };

    // Полностью пустая строка — это хвост форматирования, а не объект.
    if (
      parsed.id === null &&
      parsed.name === '' &&
      parsed.type === '' &&
      parsed.url === null &&
      parsed.parentId === null &&
      parsed.latitude === null &&
      parsed.longitude === null &&
      parsed.mapScale === null &&
      parsed.nakarteUrl === null &&
      parsed.comment === null &&
      parsed.errors.length === 0
    ) {
      return;
    }

    rows.push(parsed);
  });

  if (rows.length === 0) {
    throw new BadRequestException('В файле нет ни одной строки с объектами');
  }

  if (rows.length > OBJECTS_IMPORT_LIMIT) {
    throw new BadRequestException(
      `Слишком много строк: ${rows.length}, максимум ${OBJECTS_IMPORT_LIMIT}`,
    );
  }

  return rows;
}

function readHeader(sheet: {
  getRow(index: number): {
    eachCell(
      options: { includeEmpty: boolean },
      callback: (cell: { value: CellValue }, column: number) => void,
    ): void;
  };
}): Map<ColumnKey, number> {
  const columns = new Map<ColumnKey, number>();

  sheet.getRow(1).eachCell({ includeEmpty: false }, (cell, column) => {
    const header = cellText(cell.value).toLowerCase().replace(/\s+/g, ' ');
    const field = HEADER_FIELDS[header];
    // Справочную «Родитель» без ID не читаем — в карте её просто нет.
    if (field && !columns.has(field)) columns.set(field, column);
  });

  return columns;
}

/**
 * Текст ячейки. ExcelJS отдаёт то строку, то число, то объект ссылки
 * или формулы — наружу нужно одно: то, что человек видит в клетке.
 */
function cellText(value: CellValue): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number') return String(value);
  if (typeof value === 'boolean') return value ? 'да' : 'нет';
  if (value instanceof Date) return value.toISOString();

  const composite = value as {
    text?: unknown;
    richText?: { text: string }[];
    result?: CellValue;
    error?: string;
  };

  if (Array.isArray(composite.richText)) {
    return composite.richText
      .map((part) => part.text)
      .join('')
      .trim();
  }
  if (composite.result !== undefined) return cellText(composite.result);
  if (typeof composite.text === 'string') return composite.text.trim();

  return '';
}

/** id — только цифры. Excel может отдать число, поэтому приводим к строке. */
function parseId(
  text: string,
  label: string,
  errors: string[],
): string | null {
  if (text === '') return null;

  const normalized = text.replace(/\s+/g, '');
  if (!/^\d{1,18}$/.test(normalized)) {
    errors.push(`${label}: ожидается число, а не «${text}»`);
    return null;
  }

  return normalized;
}

/**
 * Координата. Excel в русской локали сохраняет десятичную запятую —
 * «51,976397» должно читаться так же, как «51.976397».
 */
function parseCoordinate(
  text: string,
  label: string,
  errors: string[],
): number | null {
  if (text === '') return null;

  const normalized = text.replace(/\s+/g, '').replace(',', '.');
  const value = Number(normalized);

  if (normalized === '' || !Number.isFinite(value)) {
    errors.push(`${label}: не число («${text}»)`);
    return null;
  }

  return value;
}

function parseCoordSource(
  text: string,
  errors: string[],
): 'exact' | 'scheme' | null {
  const value = text.toLowerCase();
  if (value === '') return null;
  if (value === 'exact' || value === 'точная' || value === 'точное') {
    return 'exact';
  }
  if (value === 'scheme' || value === 'схема' || value === 'по схеме') {
    return 'scheme';
  }

  errors.push(`Источник: «${text}» — допустимо exact или scheme`);
  return null;
}

/**
 * Масштаб карты nakarte.me: целое 1…19. Пусто — правило карточки
 * (13 для точных, 12 для приближённых, 13 для озёр).
 */
function parseMapScale(text: string, errors: string[]): number | null {
  if (text === '') return null;

  const value = Number(text.replace(',', '.'));
  if (!Number.isInteger(value) || value < 1 || value > 19) {
    errors.push(`Масштаб: «${text}» — нужно целое число от 1 до 19`);
    return null;
  }

  return value;
}

/**
 * Координаты из ссылки nakarte.me.
 *
 * Формат — `#m=<зум>/<широта>/<долгота>&...` (docs.nakarte.me/hashParams).
 * Фрагмент после `#` на сервер nakarte не уходит, поэтому разбор локальный:
 * сеть не нужна, и в проде это работает так же.
 *
 * `m` — центр карты, а не отдельный маркер. Человек ставит объект в центр
 * и копирует адрес; этого достаточно, чтобы получить точку.
 */
function parseNakarteLink(
  text: string | null,
  errors: string[],
): { lat: number; lng: number } | null {
  if (text === null || text.trim() === '') return null;

  const raw = text.trim();
  const withScheme = /^[a-z][a-z\d+.-]*:\/\//i.test(raw)
    ? raw
    : `https://${raw}`;

  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    errors.push(`nakarte.me: «${text}» — не похоже на ссылку`);
    return null;
  }

  const host = url.hostname.toLowerCase();
  if (host !== 'nakarte.me' && !host.endsWith('.nakarte.me')) {
    errors.push(`nakarte.me: «${text}» — ссылка должна вести на nakarte.me`);
    return null;
  }

  const hash = url.hash.replace(/^#/, '');
  const position = hash
    .split('&')
    .find((part) => part.startsWith('m='))
    ?.slice(2)
    .split('/');

  if (!position || position.length < 3 || !position[1] || !position[2]) {
    errors.push(
      `nakarte.me: в ссылке нет положения «m=зум/широта/долгота» — скопируйте адрес из карты целиком`,
    );
    return null;
  }

  const lat = Number(position[1].replace(',', '.'));
  const lng = Number(position[2].replace(',', '.'));

  if (!Number.isFinite(lat) || lat < -90 || lat > 90) {
    errors.push(`nakarte.me: широта «${position[1]}» вне диапазона -90…90`);
    return null;
  }
  if (!Number.isFinite(lng) || lng < -180 || lng > 180) {
    errors.push(`nakarte.me: долгота «${position[2]}» вне диапазона -180…180`);
    return null;
  }

  return { lat, lng };
}

function parseAction(
  text: string,
  errors: string[],
): 'create' | 'update' | 'skip' | null {
  const value = text.toLowerCase();
  if (value === '') return null;
  if (value === 'создать' || value === 'create') return 'create';
  if (value === 'обновить' || value === 'update') return 'update';
  if (value === 'пропустить' || value === 'skip') return 'skip';

  errors.push(`Действие: «${text}» — допустимо создать, обновить или пропустить`);
  return null;
}

// ─────────────────────────── план ───────────────────────────

/**
 * Что произойдёт, если нажать «Применить».
 *
 * Правила (их же описывает лист «Справка»):
 *  - ID есть → обновление; ID пуст → создание; «пропустить» — не трогать;
 *  - пустая ячейка у существующего объекта очищает поле (это видно в превью);
 *  - координаты только парой и только с источником;
 *  - родитель должен существовать, собой быть не может;
 *  - новый объект не создаётся, если такой же (имя+тип+родитель) уже есть;
 *  - строки с ошибками в базу не идут, остальные применяются.
 */
export function planObjectsImport(
  rows: ParsedObjectsRow[],
  existing: Map<string, ExistingObject>,
  knownIds: Set<string>,
): ObjectsImportPlan {
  const totals: ObjectsImportPlan['totals'] = {
    rows: rows.length,
    create: 0,
    update: 0,
    unchanged: 0,
    skip: 0,
    error: 0,
  };
  const items: ObjectsImportItem[] = [];

  /** Ключ «имя|тип|родитель» уже существующих объектов — для дублей. */
  const existingKeys = new Set(
    [...existing.values()].map((object) => objectKey(object)),
  );
  /** Ссылки уже существующих объектов — главный признак дубля при создании. */
  const existingUrls = new Set(
    [...existing.values()]
      .map((object) => (object.url ?? '').toLowerCase())
      .filter((url) => url !== ''),
  );
  const seenIds = new Map<string, number>();
  const seenCreates = new Map<string, number>();

  for (const row of rows) {
    if (row.action === 'skip') {
      totals.skip += 1;
      continue;
    }

    const errors = [...row.errors];
    const action = row.action ?? (row.id === null ? 'create' : 'update');

    if (row.id !== null) {
      const firstRow = seenIds.get(row.id);
      if (firstRow !== undefined) {
        errors.push(`ID ${row.id} уже встречался в строке ${firstRow}`);
      } else {
        seenIds.set(row.id, row.rowNumber);
      }
    }

    const target = row.id === null ? null : (existing.get(row.id) ?? null);

    if (row.id !== null && target === null) {
      errors.push(`Объекта с ID ${row.id} нет в справочнике`);
    }
    if (action === 'create' && row.id !== null) {
      errors.push('У новой строки не должно быть ID — иначе это обновление');
    }
    if (action === 'update' && row.id === null) {
      errors.push('Для обновления нужен ID объекта');
    }

    if (row.name === '') {
      errors.push('Название не заполнено');
    } else if (row.name.length > 200) {
      errors.push('Название длиннее 200 символов');
    }

    // Ударение — отдельная колонка: это либо всё имя без знаков ударения,
    // либо его часть на границе слова («губа Турка» + «Турка́»). Свободный
    // текст дал бы в карточке «Хабарай (Хабарой)».
    if (row.nameStressed !== null) {
      if (row.nameStressed.length > 200) {
        errors.push('Название с ударением длиннее 200 символов');
      } else if (
        row.name !== '' &&
        !isStressedVariant(row.nameStressed, row.name)
      ) {
        errors.push(
          'Название с ударением должно совпадать с названием в БД или быть его частью, кроме знаков ударения',
        );
      }
    }

    if (row.type === '') {
      errors.push('Тип не заполнен');
    } else if (row.type.length > 50) {
      errors.push('Тип длиннее 50 символов');
    }

    if (row.url !== null && row.url.length > 500) {
      errors.push('Ссылка длиннее 500 символов');
    }

    if ((row.latitude === null) !== (row.longitude === null)) {
      errors.push('Широта и долгота заполняются только вместе');
    }
    if (row.latitude !== null && (row.latitude < -90 || row.latitude > 90)) {
      errors.push('Широта должна быть от -90 до 90');
    }
    if (row.longitude !== null && (row.longitude < -180 || row.longitude > 180)) {
      errors.push('Долгота должна быть от -180 до 180');
    }
    if (row.latitude !== null && row.coordSource === null) {
      errors.push('Укажите источник координат: exact или scheme');
    }
    if (row.latitude === null && row.coordSource !== null) {
      errors.push('Источник координат указан, а самих координат нет');
    }

    if (row.parentId !== null) {
      if (!knownIds.has(row.parentId)) {
        errors.push(`Объекта с ID ${row.parentId} нет в справочнике — родитель не найден`);
      } else if (row.id !== null && row.parentId === row.id) {
        errors.push('Объект не может быть родителем сам себе');
      }
    }

    if (action === 'create' && errors.length === 0) {
      // Имена в справочнике повторяются намеренно («семь рек Осиновка» —
      // норма), поэтому дубль ищем по ссылке: две строки с одной страницей
      // сайта — это точно один объект. Без ссылки сравниваем имя+тип+
      // родителя, иначе создать такой объект можно было бы только руками.
      const urlKey = (row.url ?? '').toLowerCase();
      const key = urlKey !== '' ? `url:${urlKey}` : rowKey(row);

      if (urlKey !== '' && existingUrls.has(urlKey)) {
        errors.push('Объект с такой ссылкой уже есть в справочнике — это обновление');
      } else if (urlKey === '' && existingKeys.has(rowKey(row))) {
        errors.push('Такой объект (имя, тип и родитель) уже есть — это обновление, а не создание');
      } else if (seenCreates.has(key)) {
        errors.push(`Такой же новый объект уже есть в строке ${seenCreates.get(key)}`);
      } else {
        seenCreates.set(key, row.rowNumber);
      }
    }

    if (errors.length > 0) {
      totals.error += 1;
      items.push({
        rowNumber: row.rowNumber,
        status: 'error',
        name: row.name,
        targetId: row.id,
        changes: [],
        errors,
      });
      continue;
    }

    if (action === 'create' || target === null) {
      totals.create += 1;
      items.push({
        rowNumber: row.rowNumber,
        status: 'create',
        name: row.name,
        targetId: null,
        changes: [],
        errors: [],
      });
      continue;
    }

    const changes = diffObject(target, row);
    if (changes.length === 0) {
      totals.unchanged += 1;
      items.push({
        rowNumber: row.rowNumber,
        status: 'unchanged',
        name: row.name,
        targetId: target.id,
        changes: [],
        errors: [],
      });
      continue;
    }

    totals.update += 1;
    items.push({
      rowNumber: row.rowNumber,
      status: 'update',
      name: row.name,
      targetId: target.id,
      changes,
      errors: [],
    });
  }

  return { totals, items };
}

/** Ключ сравнения для дублей: «имя (в нижнем регистре)|тип|родитель». */
function rowKey(row: ParsedObjectsRow): string {  return [
    row.name.toLowerCase(),
    row.type.toLowerCase(),
    row.parentId ?? '',
  ].join('|');
}

function objectKey(object: ExistingObject): string {
  return [object.name.toLowerCase(), object.type.toLowerCase(), object.parentId ?? ''].join(
    '|',
  );
}

/** Список изменений «было → станет» для превью. */
function diffObject(
  target: ExistingObject,
  row: ParsedObjectsRow,
): ObjectsImportChange[] {
  const changes: ObjectsImportChange[] = [];

  if (target.name !== row.name) {
    changes.push({ field: 'Название', from: target.name, to: row.name });
  }
  if ((target.nameStressed ?? '') !== (row.nameStressed ?? '')) {
    changes.push({
      field: 'Название с ударением',
      from: target.nameStressed,
      to: row.nameStressed,
    });
  }
  if (target.type !== row.type) {
    changes.push({ field: 'Тип', from: target.type, to: row.type });
  }
  if ((target.url ?? '') !== (row.url ?? '')) {
    changes.push({ field: 'Ссылка', from: target.url, to: row.url });
  }
  if ((target.parentId ?? '') !== (row.parentId ?? '')) {
    changes.push({
      field: 'Родитель (ID)',
      from: target.parentId,
      to: row.parentId,
    });
  }
  if (!sameCoordinate(target.latitude, row.latitude)) {
    changes.push({
      field: 'Широта',
      from: coordText(target.latitude),
      to: coordText(row.latitude),
    });
  }
  if (!sameCoordinate(target.longitude, row.longitude)) {
    changes.push({
      field: 'Долгота',
      from: coordText(target.longitude),
      to: coordText(row.longitude),
    });
  }
  if ((target.coordSource ?? '') !== (row.coordSource ?? '')) {
    changes.push({
      field: 'Источник',
      from: target.coordSource,
      to: row.coordSource,
    });
  }
  if ((target.mapScale ?? null) !== (row.mapScale ?? null)) {
    changes.push({
      field: 'Масштаб',
      from: target.mapScale === null ? null : String(target.mapScale),
      to: row.mapScale === null ? null : String(row.mapScale),
    });
  }

  return changes;
}

/** Шесть знаков — столько хранит numeric(9,6); мельче сравнивать нечего. */
function sameCoordinate(left: number | null, right: number | null): boolean {
  if (left === null || right === null) return left === right;
  return Math.abs(left - right) < 1e-9;
}

/**
 * Имя без знаков ударения.
 *
 * Сайт передаёт ударение комбинирующим знаком U+0301 («Хабара́й»), и для
 * сравнения его надо снять. Убираем **только** U+0301: «й» и «ё» — это
 * обычные буквы. Прежний вариант снимал все `\p{M}` и превращал
 * «Мраморный» в «Мраморныи», а «Берёзовом» — в «Березовом»; ошибка была
 * тихой, потому что сравнение считало такие имена равными.
 *
 * NFC нужен до замены: в NFD «й» — это «и» + U+0306, и без нормализации
 * имя из книги не совпало бы с именем из базы.
 */
export function stripStress(value: string): string {
  return value.normalize('NFC').replace(/\u0301/g, '');
}

/**
 * Подходит ли «Название с ударением» к имени.
 *
 * Вариантов два (решение заказчика 04.12.2026):
 *  - всё имя целиком, отличаясь только знаками ударения: «Хабарай» /
 *    «Хабара́й»;
 *  - **часть** имени на границе слова: «губа Турка» + «Турка́». В карточке
 *    это читается как «губа Турка (Турка́)» — ударение относится к слову,
 *    а не ко всему названию, и дублировать «губа» незачем.
 *
 * Часть ищется по границам слов: «абара́й» для «Хабарай» — не часть,
 * а опечатка, и пройти не должно. Регистр важен: «Турка́» — имя, «турка́» —
 * уже другое написание.
 */
export function isStressedVariant(nameStressed: string, name: string): boolean {
  const fragment = stripStress(nameStressed);
  if (fragment === '') return false;

  const full = stripStress(name);
  if (fragment === full) return true;

  const escaped = fragment.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  return new RegExp(
    `(^|[^\\p{L}\\p{N}])${escaped}([^\\p{L}\\p{N}]|$)`,
    'u',
  ).test(full);
}

function coordText(value: number | null): string | null {
  return value === null ? null : String(Number(value.toFixed(6)));
}

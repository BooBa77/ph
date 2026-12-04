import { BadRequestException } from '@nestjs/common';
import { Workbook } from 'exceljs';
import { describe, expect, it } from 'vitest';

import {
  buildObjectsWorkbook,
  isStressedVariant,
  parseObjectsWorkbook,
  planObjectsImport,
  stripStress,
  type ExistingObject,
  type ObjectsExportRow,
  type ParsedObjectsRow,
} from './objects-xlsx';
import { buildSiteBookRows, decodeStressEntities } from './objects-book';

/**
 * Обмен справочником книгой XLSX (04.12.2026).
 *
 * Проверяем то, что нельзя увидеть в браузере до нажатия «Применить»:
 * книга переживает выгрузку и загрузку без потерь, русская десятичная
 * запятая читается как число, а правила плана не дают молча испортить
 * справочник (координата без источника, дубль, чужой ID).
 */
const EXISTING: ExistingObject = {
  id: '10',
  name: 'Коротой',
  nameStressed: null,
  type: 'вершина',
  url: 'https://nature.baikal.ru/obj.shtml?obj=peak&id=korotoy',
  parentId: '9',
  latitude: 51.976397,
  longitude: 102.940848,
  coordSource: 'exact',
  mapScale: null,
};

const EXPORTED: ObjectsExportRow = {
  id: '10',
  name: 'Коротой',
  nameStressed: null,
  type: 'вершина',
  url: 'https://nature.baikal.ru/obj.shtml?obj=peak&id=korotoy',
  parentId: '9',
  parentName: 'Тункинские гольцы',
  latitude: 51.976397,
  longitude: 102.940848,
  coordSource: 'exact',
  mapScale: null,
};

function row(overrides: Partial<ParsedObjectsRow> = {}): ParsedObjectsRow {
  return {
    rowNumber: 2,
    id: '10',
    name: 'Коротой',
    nameStressed: null,
    type: 'вершина',
    url: EXISTING.url,
    parentId: '9',
    latitude: 51.976397,
    longitude: 102.940848,
    coordSource: 'exact',
    mapScale: null,
    nakarteUrl: null,
    action: 'update',
    comment: null,
    errors: [],
    ...overrides,
  };
}

function existingMap(...objects: ExistingObject[]): Map<string, ExistingObject> {
  return new Map(objects.map((object) => [object.id, object]));
}

describe('objects-xlsx: выгрузка и разбор', () => {
  it('книга переживает выгрузку и загрузку без потерь', async () => {
    const buffer = await buildObjectsWorkbook([EXPORTED]);
    const rows = await parseObjectsWorkbook(buffer);

    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: '10',
      name: 'Коротой',
      type: 'вершина',
      url: EXPORTED.url,
      parentId: '9',
      latitude: 51.976397,
      longitude: 102.940848,
      coordSource: 'exact',
      mapScale: null,
      // Выгрузка — существующие объекты; «обновить» ставит человек.
      action: 'skip',
    });
  });

  it('читает координаты с десятичной запятой и ссылку-гиперссылку', async () => {
    const workbook = new Workbook();
    const sheet = workbook.addWorksheet('Объекты');
    sheet.addRow([
      'ID',
      'Название',
      'Тип',
      'Ссылка',
      'Родитель (ID)',
      'Широта',
      'Долгота',
      'Источник',
      'Действие',
      'Примечание',
    ]);
    sheet.addRow([
      '11',
      'Солнцепадь',
      'перевал',
      'https://nature.baikal.ru/obj.shtml?obj=pass&id=solntsepad',
      '',
      '54,072146',
      '108,182599',
      'точная',
      'обновить',
      '',
    ]);

    const buffer = Buffer.from(await workbook.xlsx.writeBuffer());
    const rows = await parseObjectsWorkbook(buffer);

    expect(rows[0].latitude).toBeCloseTo(54.072146, 6);
    expect(rows[0].longitude).toBeCloseTo(108.182599, 6);
    expect(rows[0].coordSource).toBe('exact');
    expect(rows[0].errors).toEqual([]);
  });

  it('выгружает и читает название с ударением', async () => {
    const buffer = await buildObjectsWorkbook([
      { ...EXPORTED, nameStressed: 'Хабара́й' },
    ]);
    const rows = await parseObjectsWorkbook(buffer);

    expect(rows[0].nameStressed).toBe('Хабара́й');
  });

  it('берёт координаты из ссылки nakarte.me и читает масштаб', async () => {
    const workbook = new Workbook();
    const sheet = workbook.addWorksheet('Объекты');
    sheet.addRow([
      'ID',
      'Название',
      'Тип',
      'Широта',
      'Долгота',
      'Масштаб',
      'Источник',
      'nakarte.me',
      'Действие',
    ]);
    sheet.addRow([
      '10',
      'Байкал',
      'озеро',
      '',
      '',
      '13',
      '',
      'https://nakarte.me/#m=7/52.47943/108.45703&l=O/Q/R',
      'обновить',
    ]);

    const buffer = Buffer.from(await workbook.xlsx.writeBuffer());
    const rows = await parseObjectsWorkbook(buffer);

    expect(rows[0].latitude).toBeCloseTo(52.47943, 6);
    expect(rows[0].longitude).toBeCloseTo(108.45703, 6);
    expect(rows[0].coordSource).toBe('exact');
    expect(rows[0].mapScale).toBe(13);
    expect(rows[0].errors).toEqual([]);
  });

  it('сообщает об ошибке в ссылке nakarte.me, а не пишет наугад', async () => {
    const workbook = new Workbook();
    const sheet = workbook.addWorksheet('Объекты');
    sheet.addRow(['ID', 'Название', 'Тип', 'nakarte.me', 'Действие']);
    sheet.addRow([
      '10',
      'Байкал',
      'озеро',
      'https://example.com/#m=7/52.47943/108.45703',
      'обновить',
    ]);

    const buffer = Buffer.from(await workbook.xlsx.writeBuffer());
    const rows = await parseObjectsWorkbook(buffer);

    expect(rows[0].latitude).toBeNull();
    expect(rows[0].errors.join(' ')).toContain('nakarte.me');
  });

  it('отказывает книге без колонки ID, а не создаёт всё подряд', async () => {
    const workbook = new Workbook();
    workbook.addWorksheet('Объекты').addRow(['Название', 'Тип', 'Широта']);

    const buffer = Buffer.from(await workbook.xlsx.writeBuffer());

    await expect(parseObjectsWorkbook(buffer)).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });
});

describe('objects-xlsx: план импорта', () => {
  it('находит изменения и не считает их, если значения те же', () => {
    const changed = planObjectsImport(
      [row({ latitude: 51.98, longitude: 102.94 })],
      existingMap(EXISTING),
      new Set(['9', '10']),
    );

    expect(changed.totals.update).toBe(1);
    expect(changed.items[0].changes.map((change) => change.field)).toEqual([
      'Широта',
      'Долгота',
    ]);

    const same = planObjectsImport(
      [row()],
      existingMap(EXISTING),
      new Set(['9', '10']),
    );

    expect(same.totals.unchanged).toBe(1);
    expect(same.items[0].status).toBe('unchanged');
  });

  it('создаёт строку без ID и ловит дубль по ссылке', () => {
    const created = planObjectsImport(
      [
        row({
          id: null,
          action: 'create',
          name: 'Новая вершина',
          url: 'https://nature.baikal.ru/obj.shtml?obj=peak&id=new-peak',
        }),
      ],
      existingMap(EXISTING),
      new Set(['9', '10']),
    );
    expect(created.totals.create).toBe(1);
    expect(created.items[0].targetId).toBeNull();

    const sameUrl = planObjectsImport(
      [row({ id: null, action: 'create', name: 'Другое имя' })],
      existingMap(EXISTING),
      new Set(['9', '10']),
    );
    expect(sameUrl.totals.error).toBe(1);
    expect(sameUrl.items[0].errors.join(' ')).toContain('такой ссылкой');

    // Одинаковые имена — норма («семь рек Осиновка»); другая страница сайта
    // при том же имени и типе — это другой объект, создавать можно.
    const sameNameOtherUrl = planObjectsImport(
      [row({ id: null, action: 'create', url: 'https://nature.baikal.ru/obj.shtml?obj=peak&id=korotoy-2' })],
      existingMap(EXISTING),
      new Set(['9', '10']),
    );
    expect(sameNameOtherUrl.totals.create).toBe(1);
    expect(sameNameOtherUrl.totals.error).toBe(0);
  });

  it('не принимает координаты без источника и источник без координат', () => {
    const noSource = planObjectsImport(
      [row({ coordSource: null })],
      existingMap(EXISTING),
      new Set(['9', '10']),
    );
    expect(noSource.totals.error).toBe(1);

    const noCoords = planObjectsImport(
      [row({ latitude: null, longitude: null })],
      existingMap(EXISTING),
      new Set(['9', '10']),
    );
    expect(noCoords.totals.error).toBe(1);
    expect(noCoords.items[0].errors.join(' ')).toContain('Источник координат');
  });

  it('пропущенная строка не проверяется и не попадает в план', () => {
    const plan = planObjectsImport(
      [row({ action: 'skip', name: '' })],
      existingMap(EXISTING),
      new Set(['9', '10']),
    );

    expect(plan.totals.skip).toBe(1);
    expect(plan.totals.error).toBe(0);
    expect(plan.items).toHaveLength(0);
  });

  it('ударение живёт в отдельной колонке и не считается переименованием', () => {
    const plan = planObjectsImport(
      [row({ name: 'Хабарай', nameStressed: 'Хабара́й' })],
      existingMap({ ...EXISTING, name: 'Хабарай', nameStressed: null }),
      new Set(['9', '10']),
    );

    expect(plan.totals.error).toBe(0);
    expect(plan.totals.update).toBe(1);
    expect(plan.items[0].changes).toEqual([
      { field: 'Название с ударением', from: null, to: 'Хабара́й' },
    ]);

    const wrong = planObjectsImport(
      [row({ nameStressed: 'Другой' })],
      existingMap(EXISTING),
      new Set(['9', '10']),
    );

    expect(wrong.totals.error).toBe(1);
    expect(wrong.items[0].errors.join(' ')).toContain('кроме знаков ударения');
  });

  it('принимает ударение на части имени при обновлении', () => {
    const plan = planObjectsImport(
      [row({ name: 'губа Турка', nameStressed: 'Турка́' })],
      existingMap({ ...EXISTING, name: 'губа Турка' }),
      new Set(['9', '10']),
    );

    expect(plan.totals.error).toBe(0);
    expect(plan.totals.update).toBe(1);
    expect(plan.items[0].changes).toEqual([
      { field: 'Название с ударением', from: null, to: 'Турка́' },
    ]);
  });

  it('пишет масштаб карты отдельным изменением', () => {
    const plan = planObjectsImport(
      [row({ mapScale: 13 })],
      existingMap(EXISTING),
      new Set(['9', '10']),
    );

    expect(plan.totals.update).toBe(1);
    expect(plan.items[0].changes).toEqual([
      { field: 'Масштаб', from: null, to: '13' },
    ]);
  });

  it('ловит чужой ID и родителя, которого нет в справочнике', () => {
    const plan = planObjectsImport(
      [row({ id: '999', parentId: '777' })],
      existingMap(EXISTING),
      new Set(['9', '10']),
    );

    expect(plan.totals.error).toBe(1);
    expect(plan.items[0].errors.join(' ')).toContain('нет в справочнике');
  });
});

describe('objects-xlsx: ударение и й/ё', () => {
  it('снимает только знак ударения, а «й» и «ё» не трогает', () => {
    expect(stripStress('Хабара́й')).toBe('Хабарай');
    expect(stripStress('На́ледный')).toBe('Наледный');
    // Старая ошибка: \p{M} превращал эти имена в «Мраморныи»/«Березовом».
    expect(stripStress('Мраморный')).toBe('Мраморный');
    expect(stripStress('Борзой')).toBe('Борзой');
    expect(stripStress('Берёзовом')).toBe('Берёзовом');
    // В NFD «й» — это «и» + U+0306; NFC возвращает букву до сравнения.
    expect(stripStress('и\u0306')).toBe('й');
  });

  it('разбирает ударение из HTML-сущности', () => {
    expect(decodeStressEntities('Ина&#769;')).toBe('Ина\u0301');
    expect(decodeStressEntities('Турка&#x301;')).toBe('Турка\u0301');
  });

  it('принимает ударение на части имени, но не на обрубке слова', () => {
    // «губа Турка (Турка́)» — так и задумано: ударение относится к слову.
    expect(isStressedVariant('Турка\u0301', 'губа Турка')).toBe(true);
    expect(isStressedVariant('Турка\u0301', 'Турка')).toBe(true);
    expect(isStressedVariant('Хабара\u0301й', 'Хабарай')).toBe(true);
    expect(isStressedVariant('Додо-Анди', 'Додо-Анди')).toBe(true);

    // Обрубок слова и опечатка не проходят, регистр тоже важен.
    expect(isStressedVariant('Турк', 'губа Турка')).toBe(false);
    expect(isStressedVariant('абара\u0301й', 'Хабарай')).toBe(false);
    expect(isStressedVariant('турка\u0301', 'губа Турка')).toBe(false);
    expect(isStressedVariant('\u0301', 'Хабарай')).toBe(false);
  });
});

describe('objects-book: сводная книга база + сайт', () => {
  const SNAPSHOT = {
    regions: [{ code: 'hamardaban', name: 'Хамар-Дабан' }],
    objects: [
      {
        region: 'hamardaban',
        section: 'peak',
        slug: 'mramornyi',
        name: 'Мраморный',
        type: 'вершина',
        url: 'https://nature.baikal.ru/obj.shtml?obj=peak&id=mramornyi',
      },
      {
        region: 'hamardaban',
        section: 'river',
        slug: 'khabarai',
        name: 'Хабара́й',
        type: 'река',
        url: 'https://nature.baikal.ru/obj.shtml?obj=river&id=khabarai',
      },
      {
        region: 'hamardaban',
        section: 'river',
        slug: 'ina',
        name: 'Ина́',
        type: 'река',
        url: 'https://nature.baikal.ru/obj.shtml?obj=river&id=ina',
      },
    ],
  };

  const DB: ObjectsExportRow[] = [
    {
      id: '1',
      name: 'Хабарай',
      nameStressed: null,
      type: 'река',
      url: 'https://nature.baikal.ru/obj.shtml?obj=river&id=khabarai',
      parentId: '9',
      parentName: 'Хамар-Дабан',
      latitude: null,
      longitude: null,
      coordSource: null,
    },
    {
      id: '2',
      name: 'Ина&#769;',
      nameStressed: null,
      type: 'река',
      url: 'https://nature.baikal.ru/obj.shtml?obj=river&id=ina',
      parentId: '9',
      parentName: 'Хамар-Дабан',
      latitude: null,
      longitude: null,
      coordSource: null,
    },
    {
      id: '3',
      name: 'Коротой',
      nameStressed: null,
      type: 'вершина',
      url: 'https://nature.baikal.ru/obj.shtml?obj=peak&id=korotoy',
      parentId: '9',
      parentName: 'Хамар-Дабан',
      latitude: 51.976397,
      longitude: 102.940848,
      coordSource: 'exact',
    },
  ];

  const rows = buildSiteBookRows(DB, [{ id: '9', name: 'Хамар-Дабан' }], SNAPSHOT);
  const byName = (name: string) => rows.find((row) => row.name === name);

  it('новый объект с «й» сохраняет букву и не считает её ударением', () => {
    const created = byName('Мраморный');

    expect(created?.action).toBe('создать');
    expect(created?.nameStressed).toBe('');
    expect(created?.parentId).toBe('9');
  });

  it('ставит «обновить» там, где меняется только ударение', () => {
    const khabarai = byName('Хабарай');

    expect(khabarai?.action).toBe('обновить');
    expect(khabarai?.nameStressed).toBe('Хабара́й');
    expect(khabarai?.note).toContain('только ударение');
  });

  it('чинит имя с HTML-сущностью и переносит ударение в колонку', () => {
    const ina = byName('Ина');

    expect(ina?.action).toBe('обновить');
    expect(ina?.nameStressed).toBe('Ина\u0301');
    expect(ina?.note).toContain('HTML-сущностью');
  });

  it('объект базы без пары на сайте остаётся «пропустить»', () => {
    expect(byName('Коротой')?.action).toBe('пропустить');
    expect(byName('Коротой')?.note).toContain('на сайте не найдено');
  });

  it('показывает копии объекта в разных районах, а не «не найдено»', () => {
    const snapshot = {
      regions: [
        { code: 'hamardaban', name: 'Хамар-Дабан' },
        { code: 'tunki', name: 'Тункинские Гольцы' },
      ],
      objects: [
        {
          region: 'hamardaban',
          section: 'river',
          slug: 'oka',
          name: 'Ока',
          type: 'река',
          url: 'https://nature.baikal.ru/obj.shtml?obj=river&id=oka',
        },
      ],
    };
    const okaUrl = 'https://nature.baikal.ru/obj.shtml?obj=river&id=oka';
    const db: ObjectsExportRow[] = [
      {
        id: '1',
        name: 'Ока',
        nameStressed: null,
        type: 'река',
        url: okaUrl,
        parentId: '9',
        parentName: 'Хамар-Дабан',
        latitude: null,
        longitude: null,
        coordSource: null,
      },
      {
        id: '2',
        name: 'Ока',
        nameStressed: null,
        type: 'река',
        url: okaUrl,
        parentId: '10',
        parentName: 'Тункинские Гольцы',
        latitude: null,
        longitude: null,
        coordSource: null,
      },
    ];

    const copies = buildSiteBookRows(
      db,
      [
        { id: '9', name: 'Хамар-Дабан' },
        { id: '10', name: 'Тункинские Гольцы' },
      ],
      snapshot,
    );

    expect(copies.map((row) => row.id)).toEqual(['1', '2']);
    expect(copies[1].note).toContain('повторён в другом районе');
    expect(copies.some((row) => row.note.includes('на сайте не найдено'))).toBe(
      false,
    );
  });

  it('берёт координаты из той записи страницы, где они есть', () => {
    const url = 'https://nature.baikal.ru/obj.shtml?obj=lake&id=zhohoi';
    const snapshot = {
      regions: [
        { code: 'munku', name: 'Мунку-Сардык' },
        { code: 'bigsayan', name: 'Большой Саян' },
      ],
      objects: [
        {
          region: 'munku',
          section: 'lake',
          slug: 'zhohoi',
          name: 'озёра на левом притоке реки Жохой',
          type: 'озеро',
          url,
          latitude: 51.769813,
          longitude: 100.506568,
          coordSource: 'scheme' as const,
        },
        {
          region: 'bigsayan',
          section: 'lake',
          slug: 'zhohoi',
          name: 'озёра на левом притоке реки Жохой',
          type: 'озеро',
          url,
        },
      ],
    };
    const db: ObjectsExportRow[] = [
      {
        id: '1',
        name: 'озёра на левом притоке реки Жохой',
        nameStressed: null,
        type: 'озеро',
        url,
        parentId: '9',
        parentName: 'Мунку-Сардык',
        latitude: null,
        longitude: null,
        coordSource: null,
      },
    ];

    const [row] = buildSiteBookRows(
      db,
      [
        { id: '9', name: 'Мунку-Сардык' },
        { id: '10', name: 'Большой Саян' },
      ],
      snapshot,
    );

    expect(row.coordSource).toBe('scheme');
    expect(row.latitude).toBeCloseTo(51.769813, 6);
    expect(row.longitude).toBeCloseTo(100.506568, 6);
  });

  it('не заводит вторую строку на вторую страницу того же объекта', () => {
    const snapshot = {
      regions: [{ code: 'tunki', name: 'Тункинские Гольцы' }],
      objects: [
        {
          region: 'tunki',
          section: 'river',
          slug: 'dodoandy',
          name: 'Додо-Анди',
          type: 'река',
          url: 'https://nature.baikal.ru/obj.shtml?obj=river&id=dodoandy',
        },
        {
          region: 'tunki',
          section: 'river',
          slug: 'dodoandi',
          name: 'Додо-Анди',
          type: 'река',
          url: 'https://nature.baikal.ru/obj.shtml?obj=river&id=dodoandi',
        },
      ],
    };
    const db: ObjectsExportRow[] = [
      {
        id: '7',
        name: 'Додо-Анди',
        nameStressed: null,
        type: 'река',
        url: 'https://nature.baikal.ru/obj.shtml?obj=river&id=dodoandy',
        parentId: '11',
        parentName: 'Тункинские Гольцы',
        latitude: null,
        longitude: null,
        coordSource: null,
      },
    ];

    const twins = buildSiteBookRows(
      db,
      [{ id: '11', name: 'Тункинские Гольцы' }],
      snapshot,
    );

    expect(twins).toHaveLength(1);
    expect(twins[0].id).toBe('7');
    expect(twins[0].note).toContain('dodoandi');
    expect(twins[0].note).toContain('в базе одна запись');
  });

  it('у страницы вне списка района показывает место с сайта', () => {
    const snapshot = {
      regions: [{ code: 'tunki', name: 'Тункинские Гольцы' }],
      objects: [
        {
          region: 'tunki',
          section: 'pass',
          slug: 'domysheva',
          name: 'Домышева',
          type: 'перевал',
          url: 'https://nature.baikal.ru/obj.shtml?obj=pass&id=domysheva',
          orphan: true,
          location: 'Китойские Гольцы',
        },
      ],
    };
    const db: ObjectsExportRow[] = [
      {
        id: '5',
        name: 'Домышева',
        nameStressed: null,
        type: 'перевал',
        url: 'https://nature.baikal.ru/obj.shtml?obj=pass&id=domysheva',
        parentId: '11',
        parentName: 'Тункинские Гольцы',
        latitude: null,
        longitude: null,
        coordSource: null,
      },
    ];

    const [domysheva] = buildSiteBookRows(
      db,
      [{ id: '11', name: 'Тункинские Гольцы' }],
      snapshot,
    );

    expect(domysheva.note).toContain('Китойские Гольцы');
    expect(domysheva.note).toContain('в базе родитель: «Тункинские Гольцы»');
    expect(domysheva.action).toBe('пропустить');
  });

  it('не предлагает решать имя, если ударение уже стоит', () => {
    const snapshot = {
      regions: [{ code: 'tunki', name: 'Тункинские Гольцы' }],
      objects: [
        {
          region: 'tunki',
          section: 'river',
          slug: 'turka',
          name: 'Турка\u0301',
          type: 'река',
          url: 'https://nature.baikal.ru/obj.shtml?obj=river&id=turka',
        },
      ],
    };
    const db: ObjectsExportRow[] = [
      {
        id: '6',
        name: 'губа Турка',
        nameStressed: 'Турка\u0301',
        type: 'река',
        url: 'https://nature.baikal.ru/obj.shtml?obj=river&id=turka',
        parentId: '11',
        parentName: 'Тункинские Гольцы',
        latitude: null,
        longitude: null,
        coordSource: null,
      },
    ];

    const [turka] = buildSiteBookRows(
      db,
      [{ id: '11', name: 'Тункинские Гольцы' }],
      snapshot,
    );

    expect(turka.action).toBe('пропустить');
    expect(turka.note).not.toContain('решите');
    expect(turka.nameStressed).toBe('Турка\u0301');
  });
});

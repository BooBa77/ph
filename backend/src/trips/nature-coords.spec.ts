import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import {
  parseExactRef,
  parseGpsHeights,
  parseMapConstants,
  parseMapData,
  parseSchemeRef,
  parseWpt,
  pickHighestPoint,
  projectToLatLng,
} from '../../scripts/nature-coords.mjs';

/**
 * Разбор импортёра координат — без сети, на сохранённых ответах сайта.
 *
 * Сеть в тестах не трогаем принципиально: сайт старый и отвечает отказом
 * на частые запросы, а проверять надо формулу и разбор, а не доступность
 * чужого сервера. Дампы — `test/fixtures/nature/munku/`, сняты 03.12.2026
 * для Мунку-Сардык (`peak/munku`, район `munku`).
 *
 * **Главный тест — пересчёт.** `x,y` схемы и константы `mapg` дают точку
 * в сотнях метров от настоящей вершины; если формула поедет, объект
 * окажется в другом ущелье, и заметить это в интерфейсе будет некому.
 * Точная GPS-точка сайта (`.wpt`) служит эталоном: она рядом, но не
 * совпадает — именно поэтому приближение помечается «≈».
 */
const FIXTURES = new URL('../../test/fixtures/nature/munku/', import.meta.url);

/**
 * Дампы сохранены в UTF-8: это копии ответов сайта, перекодированные один
 * раз при сохранении. Windows-1251 осталась в кэше импортёра — там важны
 * байты сайта, — а тесту нужен текст, а не кодировка.
 */
function readFixture(name: string): string {
  return readFileSync(new URL(name, FIXTURES), 'utf8');
}

describe('разбор схемы района', () => {
  it('находит вершину Мунку-Сардык с координатами схемы', () => {
    const objects = parseMapData(readFixture('data.js'));
    const munku = objects.find(
      (object: { section: string; slug: string }) =>
        object.section === 'peak' && object.slug === 'munku',
    );

    expect(munku).toBeDefined();
    expect(munku.x).toBe(304);
    expect(munku.y).toBe(1384);
    expect(munku.name).toContain('Мунку-Сардык');
  });

  it('не принимает отметки высоты за объекты', () => {
    const objects = parseMapData(readFixture('data.js'));

    // В группе `mark` записи вида A(1800,55,1682,1398): имени и слага нет.
    expect(objects.every((object: { slug: string }) => object.slug.length > 0)).toBe(true);
    expect(objects.some((object: { name: string }) => object.name === '')).toBe(false);
  });

  it('разбирает перевалы и реки вместе с вершинами', () => {
    const objects = parseMapData(readFixture('data.js'));

    expect(
      objects.some(
        (object: { section: string; slug: string }) =>
          object.section === 'pass' && object.slug === 'sedlomunku',
      ),
    ).toBe(true);
    expect(
      objects.some(
        (object: { section: string; slug: string }) =>
          object.section === 'river' && object.slug === 'munku_sasan_gol',
      ),
    ).toBe(false); // эта река лежит в другом районе, здесь её быть не должно
  });
});

describe('пересчёт x,y → широта/долгота', () => {
  it('достаёт константы района из mapg.shtml', () => {
    const constants = parseMapConstants(readFixture('mapg.html'));

    expect(constants).not.toBeNull();
    expect(constants.x0).toBeCloseTo(100.498, 3);
    expect(constants.y0).toBeCloseTo(52.002, 3);
    expect(constants.mas).toBeCloseTo(44.7227, 3);
  });

  it('читает константы в экспоненциальной записи (bratsk, baikalolenskii)', () => {
    const html =
      'var x0=100.723, y0=56.648, mas=23.5793444942231, ' +
      'masY=0.000377649154051647, masX=0.0162866449511401, ang=0.014, ' +
      'm2=1.5e-05, m3=-1e-05, m4=-0.012, m5=0.000231;';
    const constants = parseMapConstants(html);

    expect(constants).not.toBeNull();
    expect(constants?.m2).toBeCloseTo(1.5e-5);
    expect(constants?.m3).toBeCloseTo(-1e-5);
  });

  it('ставит вершину в ~100 м от точной GPS-точки', () => {
    const constants = parseMapConstants(readFixture('mapg.html'));
    const point = projectToLatLng(304, 1384, constants);

    // Точная точка сайта: .wpt MMUNKUSARD.
    const exact = { lat: 51.719281, lng: 100.596998 };

    expect(point.lat).toBeCloseTo(51.7196, 3);
    expect(point.lng).toBeCloseTo(100.5982, 3);

    // Расстояние по теореме косинусов на малых углах: 1° широты ≈ 111 км.
    const meters =
      Math.hypot((point.lat - exact.lat) * 111_320, (point.lng - exact.lng) * 69_000);
    expect(meters).toBeLessThan(500);
    expect(meters).toBeGreaterThan(10);
  });
});

describe('точные GPS-точки', () => {
  it('находит ссылку «Точное положение» в addnm', () => {
    const ref = parseExactRef(readFixture('obj-addnm.html'));

    expect(ref).toEqual({ gpsfile: 'gpsfile.shtml?obj=peak&id=munku' });
  });

  it('берёт ll из «Географического положения» — так у Коротой', () => {
    const fixture = new URL(
      '../../test/fixtures/nature/tunki/obj-korotoy.html',
      import.meta.url,
    );
    const ref = parseExactRef(readFileSync(fixture, 'utf8'));

    expect(ref).toEqual({ lat: 51.976397, lng: 102.940848 });
  });

  it('находит прямую ссылку на .wpt в «Географическом положении»', () => {
    const html =
      "<SCRIPT>addnm=new Array(new Array('Географическое положение'," +
      "'/olha','Район','gpsfiles/peaks/kuitun.wpt TARGET=_blank'," +
      "'Файл с GPS-точкой'))</SCRIPT>";

    expect(parseExactRef(html)).toEqual({
      wpt: 'gpsfiles/peaks/kuitun.wpt',
    });
  });

  it('берёт x,y со схемы из страницы объекта', () => {
    const ref = parseSchemeRef(readFixture('obj-addnm.html'));

    expect(ref).toEqual({ region: 'munku', x: 304, y: 1384 });
  });

  it('не принимает «Точное положение» без ссылки', () => {
    const html =
      "<SCRIPT>addnm=new Array(new Array('Географическое положение'," +
      "'/x','Район','scheme.shtml?srg=x&xy=1,2','Объект на схеме'," +
      "'Точное положение'))</SCRIPT>";

    expect(parseExactRef(html)).toBeNull();
    expect(parseSchemeRef(html)).toEqual({ region: 'x', x: 1, y: 2 });
  });

  it('не берёт ll из ссылки вне addnm', () => {
    const html =
      '<A HREF="mapg.shtml?rg=x&ll=1,2,13">карта района</A>' +
      "<SCRIPT>addnm=new Array(new Array('Географическое положение','/x'))</SCRIPT>";

    expect(parseExactRef(html)).toBeNull();
  });

  it('читает .wpt: три точки, координаты WGS 84', () => {
    const points = parseWpt(readFixture('munku.wpt'));

    expect(points).toHaveLength(3);
    expect(points.map((point: { name: string }) => point.name)).toContain('MMUNKUSARD');
  });

  it('выбирает самую высокую точку — вершину', () => {
    const points = parseWpt(readFixture('munku.wpt'));
    const heights = parseGpsHeights(readFixture('gpsfile.html'));
    const summit = pickHighestPoint(points, heights);

    expect(summit.name).toBe('MMUNKUSARD');
    expect(summit.lat).toBeCloseTo(51.719281, 6);
    expect(summit.lng).toBeCloseTo(100.596998, 6);
  });
});

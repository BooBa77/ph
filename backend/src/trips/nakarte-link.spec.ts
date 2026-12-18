import { describe, expect, it } from 'vitest';

import { parseNakarteLink } from './nakarte-link';

/**
 * Разбор ссылки nakarte.me (05.12.2026).
 *
 * Одна и та же ссылка приходит из книги обмена, от картографа и от
 * исследователя. Тесты фиксируют два разных случая: `m` — центр карты
 * (картограф ставит объект в центр), `nktp` — путевая точка с подписью
 * (по ней исследователь может не вписывать имя руками).
 *
 * Пример картографа — из задачи заказчика: «Пик Черского»,
 * `#m=14/51.51881/103.63360`.
 */
describe('parseNakarteLink', () => {
  it('берёт координаты и масштаб из m=, как в ссылке заказчика', () => {
    const errors: string[] = [];
    const link = parseNakarteLink(
      'https://nakarte.me/#m=14/51.51881/103.63360&min=1/1/1/1&l=O',
      errors,
    );

    expect(errors).toEqual([]);
    expect(link).toMatchObject({
      lat: 51.51881,
      lng: 103.6336,
      zoom: 14,
      name: null,
      pointCount: 0,
    });
  });

  it('читает подпись единственной путевой точки nktp', () => {
    const errors: string[] = [];
    const link = parseNakarteLink(
      'https://nakarte.me/#m=14/51.51881/103.63360&nktp=51.51881/103.63360/%D0%9F%D0%B8%D0%BA%20%D0%A7%D0%B5%D1%80%D1%81%D0%BA%D0%BE%D0%B3%D0%BE',
      errors,
    );

    expect(errors).toEqual([]);
    expect(link?.pointCount).toBe(1);
    expect(link?.name).toBe('Пик Черского');
    expect(link?.point).toEqual({
      lat: 51.51881,
      lng: 103.6336,
      name: 'Пик Черского',
    });
  });

  it('несколько точек — это не имя, а повод попросить оставить одну', () => {
    const errors: string[] = [];
    const link = parseNakarteLink(
      'https://nakarte.me/#m=14/51.5/103.6&nktp=51.5/103.6/Первая&nktp=51.6/103.7/Вторая',
      errors,
    );

    expect(errors).toEqual([]);
    expect(link?.pointCount).toBe(2);
    expect(link?.name).toBeNull();
  });

  it('ссылка не на nakarte — ошибка, а не координаты наугад', () => {
    const errors: string[] = [];
    const link = parseNakarteLink('https://example.com/#m=14/51.5/103.6', errors);

    expect(link).toBeNull();
    expect(errors.join(' ')).toContain('nakarte.me');
  });

  it('без m= ссылку не разобрать', () => {
    const errors: string[] = [];
    const link = parseNakarteLink('https://nakarte.me/#l=O', errors);

    expect(link).toBeNull();
    expect(errors.join(' ')).toContain('m=зум/широта/долгота');
  });
});

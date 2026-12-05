import { describe, expect, it } from 'vitest';

import { GeoObjectDto } from './geo-object.dto';
import type { GeoObject } from '../entities/geo-object.entity';

/**
 * Координаты в DTO справочника (03.12.2026).
 *
 * Проверяем две вещи, которые легко сломать незаметно: координаты доезжают
 * до ответа API (а не теряются в `from`) и `coordSource` остаётся `null`,
 * если координат нет. Второе — не придирка: интерфейс по `coordSource`
 * решает, рисовать ли «≈», и «exact» по умолчанию показал бы приближение
 * как точное.
 */
function object(overrides: Partial<GeoObject> = {}): GeoObject {
  return {
    id: '1774',
    name: 'Мунку-Сардык',
    type: 'вершина',
    url: 'https://nature.baikal.ru/obj.shtml?obj=peak&id=munku',
    latitude: 51.719281,
    longitude: 100.596998,
    coordSource: 'exact',
    parentId: '1760',
    parent: { name: 'Мунку-Сардык' } as GeoObject,
    ...overrides,
  } as GeoObject;
}

describe('GeoObjectDto: координаты', () => {
  it('отдаёт широту, долготу и источник', () => {
    const dto = GeoObjectDto.from(object());

    expect(dto.latitude).toBe(51.719281);
    expect(dto.longitude).toBe(100.596998);
    expect(dto.coordSource).toBe('exact');
    expect(dto.parentName).toBe('Мунку-Сардык');
  });

  it('без координат отдаёт null во всех трёх полях', () => {
    const dto = GeoObjectDto.from(
      object({ latitude: null, longitude: null, coordSource: null }),
    );

    expect(dto.latitude).toBeNull();
    expect(dto.longitude).toBeNull();
    expect(dto.coordSource).toBeNull();
  });

  it('приближение помечено scheme', () => {
    const dto = GeoObjectDto.from(object({ coordSource: 'scheme' }));

    expect(dto.coordSource).toBe('scheme');
  });

  it('не подставляет координаты, которых нет, из имени или ссылки', () => {
    const dto = GeoObjectDto.from(
      object({ latitude: null, longitude: null, coordSource: null }),
    );

    expect(dto.latitude).toBeNull();
    expect(dto.url).toContain('munku');
  });
});

describe('GeoObjectDto: автор', () => {
  it('у импортированного объекта автора и даты нет', () => {
    const dto = GeoObjectDto.from(object());

    expect(dto.author).toBeNull();
    expect(dto.createdAt).toBeNull();
  });

  it('авторский объект отдаёт имя, аватарку и дату создания', () => {
    const dto = GeoObjectDto.from(
      object({
        author: {
          id: 'author-1',
          displayName: 'Борис',
          avatarUrl: '/uploads/boris.webp',
        } as unknown as GeoObject['author'],
        createdAt: new Date('2026-12-05T10:15:00.000Z'),
      }),
    );

    expect(dto.author).toEqual({
      id: 'author-1',
      displayName: 'Борис',
      avatarUrl: '/uploads/boris.webp',
    });
    expect(dto.createdAt).toBe('2026-12-05T10:15:00.000Z');
  });
});

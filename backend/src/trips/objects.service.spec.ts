import { NotFoundException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { GeoObject } from './entities/geo-object.entity';
import { ObjectsService } from './objects.service';

/**
 * Дочерние объекты (03.12.2026).
 *
 * Проверяем не SQL, а контракт: у существующего родителя дети приходят
 * в форме `GeoObjectDto` с именем родителя, у несуществующего — 404,
 * а не пустой список. Пустой список на опечатку в id выглядел бы как
 * «у района нет детей» и увёл бы от настоящей ошибки.
 */
const repository = {
  existsBy: vi.fn(),
  find: vi.fn(),
};

const service = new ObjectsService(repository as never);

function child(overrides: Partial<GeoObject> = {}): GeoObject {
  return {
    id: '1775',
    name: 'Пик Мунку-Сардык',
    type: 'вершина',
    url: null,
    latitude: null,
    longitude: null,
    coordSource: null,
    parentId: '1760',
    parent: { name: 'Мунку-Сардык' } as GeoObject,
    ...overrides,
  } as GeoObject;
}

describe('ObjectsService: дочерние объекты', () => {
  beforeEach(() => {
    repository.existsBy.mockReset();
    repository.find.mockReset();
  });

  it('отдаёт детей с именем родителя и сортировкой по типу и имени', async () => {
    repository.existsBy.mockResolvedValue(true);
    repository.find.mockResolvedValue([child()]);

    const result = await service.children('1760');

    expect(repository.find).toHaveBeenCalledWith({
      where: { parentId: '1760' },
      relations: { parent: true },
      order: { type: 'ASC', name: 'ASC' },
    });
    expect(result.objects).toHaveLength(1);
    expect(result.objects[0]).toMatchObject({
      id: '1775',
      name: 'Пик Мунку-Сардык',
      type: 'вершина',
      parentName: 'Мунку-Сардык',
    });
  });

  it('у листа отдаёт пустой список', async () => {
    repository.existsBy.mockResolvedValue(true);
    repository.find.mockResolvedValue([]);

    const result = await service.children('1774');

    expect(result.objects).toEqual([]);
  });

  it('несуществующий объект — 404, а не пустой список', async () => {
    repository.existsBy.mockResolvedValue(false);

    await expect(service.children('999999')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(repository.find).not.toHaveBeenCalled();
  });
});

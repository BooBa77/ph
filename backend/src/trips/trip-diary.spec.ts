import { describe, expect, it } from 'vitest';

import { TripDiaryDto } from './dto/trip-diary.dto';
import {
  isValidDiaryTimes,
  shouldApplyDiaryUpdate,
} from './trip-diary.types';
import type { TripDiaryEntry } from './entities/trip-diary-entry.entity';

/**
 * Правило синхронизации дневника (16.11.2026).
 *
 * Спор двух устройств одного человека — единственный конфликт, который
 * у личного дневника бывает. Правило простое: побеждает более поздняя
 * правка. Проверяем его отдельно от базы: ошибка здесь тихо перезаписывает
 * записи, сделанные в поле.
 */
describe('синхронизация дневника', () => {
  it('более поздняя правка применяется', () => {
    expect(
      shouldApplyDiaryUpdate(
        new Date('2026-11-16T10:00:01.000Z'),
        new Date('2026-11-16T10:00:00.000Z'),
      ),
    ).toBe(true);
  });

  it('та же отметка не перезаписывает серверную версию', () => {
    const at = new Date('2026-11-16T10:00:00.000Z');

    // Это и есть идемпотентность: повторная отправка той же пачки
    // после обрыва не должна ничего менять.
    expect(shouldApplyDiaryUpdate(at, at)).toBe(false);
  });

  it('старая копия с другого устройства не затирает новую', () => {
    expect(
      shouldApplyDiaryUpdate(
        new Date('2026-11-15T20:00:00.000Z'),
        new Date('2026-11-16T10:00:00.000Z'),
      ),
    ).toBe(false);
  });
});

describe('времена записи дневника', () => {
  const created = new Date('2026-11-16T10:00:00.000Z');

  it('правка позже создания — нормально', () => {
    expect(
      isValidDiaryTimes(created, new Date('2026-11-16T10:05:00.000Z'), null),
    ).toBe(true);
  });

  it('правка раньше создания — ошибка', () => {
    expect(
      isValidDiaryTimes(created, new Date('2026-11-16T09:59:59.000Z'), null),
    ).toBe(false);
  });

  it('удаление раньше создания — ошибка', () => {
    expect(
      isValidDiaryTimes(
        created,
        new Date('2026-11-16T10:05:00.000Z'),
        new Date('2026-11-16T09:00:00.000Z'),
      ),
    ).toBe(false);
  });

  it('удаление позже создания — нормально', () => {
    expect(
      isValidDiaryTimes(
        created,
        new Date('2026-11-16T10:05:00.000Z'),
        new Date('2026-11-16T10:10:00.000Z'),
      ),
    ).toBe(true);
  });

  it('мусор вместо даты — ошибка', () => {
    expect(
      isValidDiaryTimes(created, new Date('не дата'), null),
    ).toBe(false);
  });
});

/**
 * Фото в ответе дневника (06.12.2026).
 *
 * Фото — отдельная таблица, но едет вместе с записью: экран не должен
 * делать второй запрос на каждую строку. Проверяем сборку и порядок
 * по `position`: слоты выдаёт сервер, и переставлять их на чтении нельзя.
 */
describe('фото в дневнике', () => {
  const entry = {
    id: '4c1f3a84-1111-4111-8111-111111111111',
    body: 'День 3',
    createdAt: new Date('2026-11-16T03:00:00.000Z'),
    updatedAt: new Date('2026-11-16T03:00:00.000Z'),
    sharedWithTrip: true,
  } as TripDiaryEntry;

  it('фото приходят у записи по порядку слотов', () => {
    const dto = TripDiaryDto.from([entry], [
      { id: 'p2', entryId: entry.id, url: '/2.webp', position: 2 },
      { id: 'p0', entryId: entry.id, url: '/0.webp', position: 0 },
    ]);

    expect(dto.entries[0]?.photos.map((photo) => photo.id)).toEqual([
      'p0',
      'p2',
    ]);
  });

  it('без фото — пустой массив, а не отсутствие поля', () => {
    const dto = TripDiaryDto.from([entry]);

    expect(dto.entries[0]?.photos).toEqual([]);
  });

  it('фото другой записи не приклеиваются', () => {
    const dto = TripDiaryDto.from([entry], [
      {
        id: 'p1',
        entryId: '4c1f3a84-2222-4222-8222-222222222222',
        url: '/1.webp',
        position: 0,
      },
    ]);

    expect(dto.entries[0]?.photos).toEqual([]);
  });
});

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
 * Фото в дневнике (07.12.2026).
 *
 * Заказчик: фото — **часть текста записи**, а не сетка под ней. Поэтому
 * отдельного поля `photos` в ответе нет: картинки едут внутри `body`,
 * и второго источника правды, который спорил бы с порядком в тексте,
 * быть не должно. Тест держит это решение.
 */
describe('фото в ответе дневника', () => {
  const entry = {
    id: '4c1f3a84-1111-4111-8111-111111111111',
    body: 'День 3\n\n![](/api/uploads/photos/diary/1674/x/y.webp)',
    createdAt: new Date('2026-11-16T03:00:00.000Z'),
    updatedAt: new Date('2026-11-16T03:00:00.000Z'),
    sharedWithTrip: true,
  } as TripDiaryEntry;

  it('отдельного поля фото нет — они внутри текста', () => {
    const dto = TripDiaryDto.from([entry]);

    expect(dto.entries[0]?.body).toBe(entry.body);
    expect(dto.entries[0]).not.toHaveProperty('photos');
  });
});

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { StorageService as StorageServiceType } from './storage.service';

const USER_ID = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
const OTHER_USER_ID = '9c858901-8a57-4791-81fe-4c455b099bc9';

/**
 * Корень хранилища и URL-префикс.
 *
 * Заполняются в beforeAll, до первого динамического импорта модуля
 * конфигурации: `UPLOADS_DIR` — это константа модуля, она вычисляется
 * в момент импорта. Поэтому переменную окружения выставляем заранее,
 * а сам модуль подгружаем уже после этого.
 */
let dir = '';
let service: StorageServiceType;
let avatarUrlPrefix = '';
let photoUrlPrefix = '';

/**
 * Пути в URL и на диске — самая опасная часть работы с загрузками:
 * ошибка здесь означает запись или удаление файла за пределами
 * хранилища. Поэтому разбор URL проверяем отдельно и злобно.
 */
describe('StorageService', () => {
  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'ph-storage-'));
    process.env.UPLOADS_DIR = dir;

    const [{ StorageService }, { AVATAR_URL_PREFIX, PHOTO_URL_PREFIX }] =
      await Promise.all([
        import('./storage.service'),
        import('../config/uploads.config'),
      ]);
    avatarUrlPrefix = AVATAR_URL_PREFIX;
    photoUrlPrefix = PHOTO_URL_PREFIX;

    service = new StorageService();
    await service.init();
  });

  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('сохраняет файл и возвращает публичный URL', async () => {
    const saved = await service.saveAvatar(USER_ID, Buffer.from('данные'));

    expect(saved.url).toMatch(
      new RegExp(`^${avatarUrlPrefix}/${USER_ID}/[0-9a-f-]{36}\\.webp$`),
    );
    expect(readFileSync(saved.filePath).toString()).toBe('данные');
  });

  it('отказывается сохранять с некорректным id пользователя', async () => {
    await expect(
      service.saveAvatar('../../etc', Buffer.from('x')),
    ).rejects.toThrow(/Некорректный id/);
  });

  it('разбирает свой URL', () => {
    const url = `${avatarUrlPrefix}/${USER_ID}/3f2504e0-4f89-41d3-9a0c-0305e82c3301.webp`;
    expect(service.parseAvatarUrl(url)).toEqual({
      userId: USER_ID,
      fileName: '3f2504e0-4f89-41d3-9a0c-0305e82c3301.webp',
    });
  });

  it.each([
    [
      'чужой префикс',
      `/uploads/avatars/${USER_ID}/3f2504e0-4f89-41d3-9a0c-0305e82c3301.webp`,
    ],
    [
      'абсолютный URL на чужой хост',
      `https://evil.example.com/avatars/${USER_ID}/3f2504e0-4f89-41d3-9a0c-0305e82c3301.webp`,
    ],
    ['выход из каталога', `${avatarUrlPrefix}/${USER_ID}/../../../etc/passwd`],
    [
      'чужое расширение',
      `${avatarUrlPrefix}/${USER_ID}/3f2504e0-4f89-41d3-9a0c-0305e82c3301.png`,
    ],
    ['произвольное имя файла', `${avatarUrlPrefix}/${USER_ID}/avatar.webp`],
    [
      'не UUID в id',
      `${avatarUrlPrefix}/../../etc/3f2504e0-4f89-41d3-9a0c-0305e82c3301.webp`,
    ],
    [
      'лишний сегмент пути',
      `${avatarUrlPrefix}/${USER_ID}/sub/3f2504e0-4f89-41d3-9a0c-0305e82c3301.webp`,
    ],
    ['пустая строка', ''],
  ])('не считает своим URL: %s', (_title, url) => {
    expect(service.parseAvatarUrl(url)).toBeNull();
    expect(service.isAvatarUrl(url)).toBe(false);
  });

  it('удаляет только свой файл', async () => {
    const saved = await service.saveAvatar(USER_ID, Buffer.from('x'));

    // Чужой пользователь по тому же URL — не удаляем.
    await expect(
      service.deleteAvatarByUrl(OTHER_USER_ID, saved.url),
    ).resolves.toBe(false);
    expect(readFileSync(saved.filePath)).toBeDefined();

    await expect(service.deleteAvatarByUrl(USER_ID, saved.url)).resolves.toBe(
      true,
    );
    // Повторное удаление — не ошибка: файла просто нет.
    await expect(service.deleteAvatarByUrl(USER_ID, saved.url)).resolves.toBe(
      false,
    );
  });

  /**
   * Фото похода и дневника (06.12.2026): пути, проверки и удаление.
   *
   * Здесь та же логика, что у аватарок, но раскладка глубже: id похода,
   * id записи и клиентский id фото. Ошибка в разборе — это запись или
   * удаление файла за пределами тома, поэтому проверяем и «свои» пути,
   * и заведомо чужие.
   */
  describe('фотографии', () => {
    const PHOTO_ID = '4c1f3a84-2222-4222-8222-222222222222';

    it('сохраняет фото в общий склад по пути photos/<uuid>.webp', async () => {
      const saved = await service.savePhoto(PHOTO_ID, Buffer.from('photo'));

      expect(saved.url).toBe(`${photoUrlPrefix}/${PHOTO_ID}.webp`);
      expect(readFileSync(saved.filePath).toString()).toBe('photo');
      expect(service.parsePhotoUrl(saved.url)).toEqual({
        photoId: PHOTO_ID,
        fileName: `${PHOTO_ID}.webp`,
      });
    });

    it('отказывается писать по некорректному id фото', async () => {
      await expect(
        service.savePhoto('../../etc', Buffer.from('x')),
      ).rejects.toThrow(/Некорректный id/);
    });

    it.each([
      ['чужой префикс', `/uploads/photos/${PHOTO_ID}.webp`],
      ['выход из каталога', `${photoUrlPrefix}/../${PHOTO_ID}.webp`],
      ['не UUID фото', `${photoUrlPrefix}/x.webp`],
      ['лишний сегмент', `${photoUrlPrefix}/1/2/3.webp`],
      ['старый адрес с подкаталогом', `${photoUrlPrefix}/geo/1/x.webp`],
      ['пустая строка', ''],
    ])('не считает URL общим фотоскладом: %s', (_title, url) => {
      expect(service.parsePhotoUrl(url)).toBeNull();
    });

    it('понимает старые адреса фото', () => {
      expect(
        service.isPhotoUrl(`${photoUrlPrefix}/geo/1674/x.webp`),
      ).toBe(false);
      expect(
        service.isPhotoUrl(
          `${photoUrlPrefix}/geo/1674/3f2504e0-4f89-41d3-9a0c-0305e82c3301.webp`,
        ),
      ).toBe(true);
      expect(
        service.isPhotoUrl(
          `${photoUrlPrefix}/trips/1674/3f2504e0-4f89-41d3-9a0c-0305e82c3301.webp`,
        ),
      ).toBe(true);
    });

    it('удаляет фото по URL и не трогает чужое', async () => {
      const saved = await service.savePhoto(PHOTO_ID, Buffer.from('x'));

      await expect(
        service.deletePhotoByUrl('https://evil.example/x.webp'),
      ).resolves.toBe(false);

      await expect(service.deletePhotoByUrl(saved.url)).resolves.toBe(true);
      // Повторное удаление — не ошибка: файла просто нет.
      await expect(service.deletePhotoByUrl(saved.url)).resolves.toBe(false);
    });
  });

  /**
   * GPX треков маршрута (21.12.2026).
   *
   * Свой каталог `tracks/routes/<routeId>/<trackId>.gpx`, чтобы id
   * маршрута не столкнулся с id похода в `tracks/<tripId>/`. Проверяем
   * запись, чтение, удаление и отказ на некорректных id.
   */
  describe('GPX треков маршрута', () => {
    it('сохраняет, читает и удаляет файл в своём каталоге', async () => {
      const saved = await service.saveRouteTrackGpx(
        '7',
        '9',
        Buffer.from('route-gpx'),
      );

      expect(saved.filePath).toContain(join('tracks', 'routes', '7', '9.gpx'));
      expect(readFileSync(saved.filePath).toString()).toBe('route-gpx');
      await expect(service.readRouteTrackGpx('7', '9')).resolves.toEqual(
        Buffer.from('route-gpx'),
      );
      await expect(service.deleteRouteTrackGpx('7', '9')).resolves.toBe(true);
      await expect(service.readRouteTrackGpx('7', '9')).resolves.toBeNull();
      await expect(service.deleteRouteTrackGpx('7', '9')).resolves.toBe(false);
    });

    it('отказывает на некорректных id и не читает чужой путь', async () => {
      await expect(
        service.saveRouteTrackGpx('../../etc', '9', Buffer.from('x')),
      ).rejects.toThrow(/Некорректный id маршрута/);
      await expect(
        service.saveRouteTrackGpx('7', '../track', Buffer.from('x')),
      ).rejects.toThrow(/Некорректный id трека/);
      await expect(service.readRouteTrackGpx('7', '../track')).resolves.toBeNull();
      await expect(service.deleteRouteTrackGpx('7', '../track')).resolves.toBe(
        false,
      );
    });
  });
});

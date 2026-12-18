import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import type { DataSource } from 'typeorm';

import type { PhotoService as PhotoServiceType } from './photo.service';
import type { StorageService as StorageServiceType } from './storage.service';

const PHOTO_ID = '4c1f3a84-2222-4222-8222-222222222222';

let dir = '';
let photoService: PhotoServiceType;
let storage: StorageServiceType;
let query: ReturnType<typeof vi.fn>;

async function jpeg(): Promise<Express.Multer.File> {
  const buffer = await sharp({
    create: { width: 800, height: 600, channels: 3, background: '#ffffff' },
  })
    .jpeg()
    .toBuffer();

  return {
    buffer,
    mimetype: 'image/jpeg',
    size: buffer.length,
    originalname: 'photo.jpg',
  } as Express.Multer.File;
}

describe('PhotoService — общий фотосклад 400×400', () => {
  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'ph-photo-'));
    process.env.UPLOADS_DIR = dir;

    const [{ PhotoService }, { StorageService }] = await Promise.all([
      import('./photo.service'),
      import('./storage.service'),
    ]);

    storage = new StorageService();
    await storage.init();

    query = vi.fn(async (sql: string, params: unknown[]) => {
      if (sql.includes('SELECT url FROM photos')) return [];
      if (sql.includes('INSERT INTO photos')) return [{ id: params[0] }];
      return [];
    });

    photoService = new PhotoService(
      { manager: { query } } as unknown as DataSource,
      storage,
    );
  });

  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('приводит любое изображение к квадрату 400×400 WebP', async () => {
    const buffer = await photoService.processFile(await jpeg());
    const meta = await sharp(buffer).metadata();

    expect(meta.format).toBe('webp');
    expect(meta.width).toBe(400);
    expect(meta.height).toBe(400);
  });

  it('отказывает не-изображению и HEIC', async () => {
    await expect(
      photoService.processFile({
        buffer: Buffer.from('x'),
        mimetype: 'image/heic',
        size: 1,
      } as Express.Multer.File),
    ).rejects.toThrow(/HEIC/);
  });

  it('сохраняет обработанный буфер в общий каталог и заводит строку', async () => {
    const buffer = await photoService.processFile(await jpeg());
    const saved = await photoService.saveProcessed(buffer, {
      id: PHOTO_ID,
      uploadedBy: '3f2504e0-4f89-41d3-9a0c-0305e82c3301',
    });

    expect(saved).toEqual({
      id: PHOTO_ID,
      url: `/api/uploads/photos/${PHOTO_ID}.webp`,
    });
    expect(query).toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO photos'),
      [
        PHOTO_ID,
        `/api/uploads/photos/${PHOTO_ID}.webp`,
        '3f2504e0-4f89-41d3-9a0c-0305e82c3301',
      ],
    );
  });

  it('удаляет строку и файл, чужой адрес не трогает', async () => {
    const buffer = await photoService.processFile(await jpeg());
    const saved = await photoService.saveProcessed(buffer, { id: PHOTO_ID });

    await expect(
      photoService.deleteByUrl('https://evil.example/x.webp'),
    ).resolves.toBe(false);
    await expect(photoService.deleteByUrl(saved.url)).resolves.toBe(true);
    await expect(photoService.deleteByUrl(saved.url)).resolves.toBe(false);
    expect(query).toHaveBeenCalledWith(
      expect.stringContaining('DELETE FROM photos'),
      [saved.url],
    );
  });
});

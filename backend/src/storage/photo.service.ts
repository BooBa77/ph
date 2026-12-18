import { randomUUID } from 'node:crypto';

import {
  BadRequestException,
  Injectable,
  PayloadTooLargeException,
} from '@nestjs/common';
import sharp from 'sharp';
import { DataSource, type EntityManager } from 'typeorm';

import {
  ALLOWED_IMAGE_MIME_TYPES,
  AVATAR_WEBP_QUALITY,
  MAX_INPUT_PIXELS,
  MAX_UPLOAD_BYTES,
} from '../config/uploads.config';
import { PHOTO_SIZE } from '../trips/trip-photos.types';
import { StorageService, type SavedFile } from './storage.service';

/** UUID в нижнем регистре — id фотографии в общем складе. */
const PHOTO_ID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Понятные человеку названия форматов — как у фото походов и аватарок. */
const FORMAT_TITLES: Record<string, string> = {
  'image/jpeg': 'JPEG',
  'image/png': 'PNG',
  'image/webp': 'WebP',
  'image/gif': 'GIF',
  'image/svg+xml': 'SVG',
  'image/avif': 'AVIF',
  'image/heic': 'HEIC',
  'image/heif': 'HEIF',
  'image/tiff': 'TIFF',
  'image/bmp': 'BMP',
};

const ALLOWED_TITLES = ALLOWED_IMAGE_MIME_TYPES.map(
  (mime) => FORMAT_TITLES[mime] ?? mime,
).join(', ');

/** Фото, сохранённое в общем складе. */
export interface SavedPhoto {
  id: string;
  url: string;
}

/**
 * Общий сервис постоянных фотографий (18.12.2026).
 *
 * Один и тот же путь для всех доменов: проверить файл, повернуть по EXIF,
 * вписать в квадрат 400×400 и перекодировать в WebP q85, положить в общий
 * каталог и завести строку в `photos`. До этого шага такая обработка была
 * скопирована в `TripPhotosService` и `GeoService`, причём гео-слой резал
 * фото до 400×225 — теперь формат у всех одинаковый.
 *
 * Аватарки остаются отдельным сервисом: другой размер и другая история.
 * Аудио/видео сюда не принимаются — только изображения.
 */
@Injectable()
export class PhotoService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly storage: StorageService,
  ) {}

  /**
   * Проверить файл и привести его к квадрату 400×400 WebP q85.
   *
   * Тот же контракт, что был у фото походов и дневников, поэтому
   * сообщения об ошибках понятны пользователю: формат, размер, битый файл.
   */
  async processFile(
    file: Express.Multer.File | undefined,
  ): Promise<Buffer> {
    if (!file || !file.buffer) {
      throw new BadRequestException('Файл не передан');
    }

    if (file.size > MAX_UPLOAD_BYTES) {
      const megabytes = Math.round(MAX_UPLOAD_BYTES / (1024 * 1024));
      throw new PayloadTooLargeException(
        `Файл больше ${megabytes} МБ. Выбери фото поменьше.`,
      );
    }

    const allowed = ALLOWED_IMAGE_MIME_TYPES as readonly string[];
    if (!allowed.includes(file.mimetype)) {
      const title = FORMAT_TITLES[file.mimetype] ?? file.mimetype;
      throw new BadRequestException(
        `Формат ${title} не поддерживается. Допустимы ${ALLOWED_TITLES}.`,
      );
    }

    try {
      return await sharp(file.buffer, { limitInputPixels: MAX_INPUT_PIXELS })
        .rotate()
        .resize(PHOTO_SIZE, PHOTO_SIZE, {
          fit: 'cover',
          position: 'centre',
        })
        .webp({ quality: AVATAR_WEBP_QUALITY })
        .toBuffer();
    } catch {
      throw new BadRequestException(
        `Не удалось прочитать изображение. Допустимы ${ALLOWED_TITLES}.`,
      );
    }
  }

  /** Обработать загруженный файл и сразу сохранить его в общий склад. */
  async saveUpload(
    file: Express.Multer.File | undefined,
    options: PhotoSaveOptions = {},
  ): Promise<SavedPhoto> {
    const data = await this.processFile(file);
    return this.saveProcessed(data, options);
  }

  /**
   * Сохранить уже обработанный буфер.
   *
   * `id` можно передать с устройства (дневник, воспоминание, предложение
   * обложки) — тогда повтор с тем же id не создаёт вторую фотографию.
   * Если строка с таким id уже есть, возвращаем её: транзакция могла
   * откатиться, а файл остаться, и это дешевле, чем плодить дубли.
   *
   * Файл пишется до строки в базе; на ошибке базы файл убирается. Внутри
   * транзакции передавайте `manager`, чтобы строка откатилась вместе с
   * доменной записью.
   */
  async saveProcessed(
    data: Buffer,
    options: PhotoSaveOptions = {},
  ): Promise<SavedPhoto> {
    const id = options.id ?? randomUUID();
    if (!PHOTO_ID_RE.test(id)) {
      throw new BadRequestException('Некорректный id фотографии');
    }

    const manager = options.manager ?? this.dataSource.manager;
    const existing = (await manager.query(
      `SELECT url FROM photos WHERE id = $1`,
      [id],
    )) as Array<{ url: string }>;
    if (existing[0]) {
      return { id, url: existing[0].url };
    }

    const saved: SavedFile = await this.storage.savePhoto(id, data);
    try {
      const inserted = (await manager.query(
        `INSERT INTO photos (id, url, uploaded_by_user_id)
         VALUES ($1, $2, $3)
         ON CONFLICT (id) DO NOTHING
         RETURNING id`,
        [id, saved.url, options.uploadedBy ?? null],
      )) as Array<{ id: string }>;

      if (inserted[0]) {
        return { id, url: saved.url };
      }

      // Гонка: строку с тем же id успели завести параллельно. Файл тот же
      // (имя равно id), поэтому не удаляем его — он нужен победителю.
      const raced = (await manager.query(
        `SELECT url FROM photos WHERE id = $1`,
        [id],
      )) as Array<{ url: string }>;
      if (raced[0]) return { id, url: raced[0].url };
      throw new Error('Не удалось сохранить фотографию');
    } catch (error) {
      await this.storage.deletePhotoByUrl(saved.url).catch(() => {});
      throw error;
    }
  }

  /**
   * Удалить фотографию по URL: строку общего склада и файл.
   *
   * Доменные таблицы ссылаются на `photos.id` с `ON DELETE CASCADE`,
   * поэтому строка склада уходит вместе со связями. Чужие и нераспознанные
   * адреса не трогаем — как и раньше в `StorageService`.
   */
  async deleteByUrl(url: string): Promise<boolean> {
    if (!this.storage.isPhotoUrl(url)) return false;

    await this.dataSource.manager.query(`DELETE FROM photos WHERE url = $1`, [
      url,
    ]);
    return this.storage.deletePhotoByUrl(url);
  }

  /** Удалить несколько фотографий; ошибки отдельных файлов не валят уборку. */
  async deleteMany(urls: readonly string[]): Promise<void> {
    for (const url of urls) {
      await this.deleteByUrl(url).catch(() => undefined);
    }
  }
}

export interface PhotoSaveOptions {
  /** Клиентский UUID фотографии; без него сервер выдаёт свой. */
  id?: string;
  /** Автор загрузки; `null`/не задано — без автора. */
  uploadedBy?: string | null;
  /** Менеджер транзакции, в которой должна появиться строка. */
  manager?: EntityManager;
}

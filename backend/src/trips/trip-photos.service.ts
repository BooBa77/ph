import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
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
import { StorageService } from '../storage/storage.service';
import { DiaryPhotoDto } from './dto/diary-photo.dto';
import type { TripResponseDto } from './dto/trip-response.dto';
import { TripDiaryEntry } from './entities/trip-diary-entry.entity';
import { TripDiaryPhoto } from './entities/trip-diary-photo.entity';
import { returningRows } from './query-rows';
import { MAX_DIARY_PHOTOS, PHOTO_SIZE } from './trip-photos.types';
import { TripsService } from './trips.service';

/**
 * Понятные человеку названия форматов — для сообщения об ошибке.
 * Как у аватарок: `image/gif` пользователю ни о чём не говорит, «GIF» — да.
 */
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

/**
 * Фотографии похода и дневника (06.12.2026).
 *
 * Решения заказчика, из которых сложился сервис:
 *
 * 1. **Полноразмерные фото не храним.** Клиент режет квадрат 400×400
 *    и присылает JPEG; сервер повторяет кроп (на случай, если пришёл
 *    не квадрат), применяет EXIF-поворот и перекодирует в WebP q85 —
 *    ровно как `AvatarService`. Файл лежит в томе `ph_uploads`, в базе
 *    только URL.
 * 2. **Фото похода — одно, ставит только автор** (`organizer_user_id`).
 *    Соорганизатор получает 403: это не «право править поход», а авторство.
 * 3. **Фото дневника — только автор записи**, даже организатор чужого
 *    дневника не видит и не меняет. Фото приходит с клиентским UUID,
 *    поэтому повторная отправка из офлайн-очереди идемпотентна.
 *
 * Порядок операций на диске и в базе — как у аватарок: сначала новый файл,
 * потом строка в базе, потом удаление старого. Худший исход — мусорный файл,
 * а не потерянное фото.
 */
@Injectable()
export class TripPhotosService {
  private readonly logger = new Logger(TripPhotosService.name);

  constructor(
    private readonly dataSource: DataSource,
    private readonly trips: TripsService,
    private readonly storage: StorageService,
  ) {}

  /**
   * Поставить, заменить фото похода. Возвращает поход с новым `photoUrl`.
   *
   * `findOne` после записи — не лишний круг: ответ должен быть тем же
   * `TripResponseDto`, что и у остальных ручек похода (типы, даты,
   * `canComplete`), иначе фронт после загрузки собирал бы карточку из двух
   * неполных источников.
   */
  async setTripPhoto(
    userId: string,
    tripId: number,
    file: Express.Multer.File | undefined,
  ): Promise<TripResponseDto> {
    const trip = await this.trips.getVisibleTrip(userId, tripId);

    if (trip.organizerUserId !== userId) {
      throw new ForbiddenException('Фото похода может менять только автор похода');
    }

    const processed = await this.processFile(file);
    const saved = await this.storage.saveTripPhoto(trip.id, processed);

    try {
      const rows = returningRows<{ photoUrl: string }>(
        await this.dataSource.query(
          `UPDATE trips
              SET photo_url = $1, updated_at = now()
            WHERE id = $2 AND organizer_user_id = $3
          RETURNING photo_url AS "photoUrl"`,
          [saved.url, trip.id, userId],
        ),
      );

      if (rows.length === 0) {
        throw new ForbiddenException('Фото похода может менять только автор похода');
      }
    } catch (e) {
      // Запись в базу не прошла — подчищаем новый файл, старый цел.
      await this.storage.deletePhotoByUrl(saved.url).catch(() => {});
      throw e;
    }

    // Фото уже новое — с этого места ошибки не должны ломать ответ.
    if (trip.photoUrl) {
      await this.removePhotoFile(trip.photoUrl);
    }

    return this.trips.findOne(userId, tripId);
  }

  /** Убрать фото похода: `photo_url = null` и удалить файл. */
  async removeTripPhoto(userId: string, tripId: number): Promise<void> {
    const trip = await this.trips.getVisibleTrip(userId, tripId);

    if (trip.organizerUserId !== userId) {
      throw new ForbiddenException('Фото похода может менять только автор похода');
    }

    const previous = trip.photoUrl;

    await this.dataSource.query(
      `UPDATE trips
          SET photo_url = NULL, updated_at = now()
        WHERE id = $1 AND organizer_user_id = $2`,
      [trip.id, userId],
    );

    if (previous) {
      await this.removePhotoFile(previous);
    }
  }

  /**
   * Добавить фото записи дневника.
   *
   * Идемпотентность: если фото с таким `photoId` уже есть у этой записи,
   * возвращаем его как есть. Файл при этом не перезаписывается, позиция
   * не меняется — повтор отправки из офлайн-очереди не двигает сетку.
   *
   * Позиция — первый свободный слот 0…9. Запись блокируется
   * (`SELECT … FOR UPDATE`), поэтому два одновременных PUT в одну запись
   * не займут один слот. Одиннадцатое фото — `400` с понятным текстом:
   * лимит проверяется здесь, а не только CHECK-ом схемы, чтобы клиент
   * получил объяснение, а не ошибку базы.
   */
  async uploadDiaryPhoto(
    userId: string,
    tripId: number,
    entryId: string,
    photoId: string,
    file: Express.Multer.File | undefined,
  ): Promise<DiaryPhotoDto> {
    const trip = await this.trips.getVisibleTrip(userId, tripId);
    const entry = await this.dataSource.manager.findOne(TripDiaryEntry, {
      where: { id: entryId, tripId: trip.id },
    });

    if (!entry || entry.deletedAt !== null) {
      throw new NotFoundException('Запись дневника не найдена');
    }

    if (entry.userId !== userId) {
      throw new ForbiddenException(
        'Фото может добавлять только автор записи дневника',
      );
    }

    // Быстрый путь для повтора: файл не читаем и sharp не зовём.
    const existing = await this.dataSource.manager.findOne(TripDiaryPhoto, {
      where: { id: photoId, entryId, tripId: trip.id },
    });
    if (existing) return DiaryPhotoDto.from(existing);

    const processed = await this.processFile(file);
    const saved = await this.storage.saveDiaryPhoto(
      trip.id,
      entryId,
      photoId,
      processed,
    );

    let photo: TripDiaryPhoto;
    try {
      const result = await this.dataSource.transaction(async (manager) => {
        // Сериализуем добавление фото в одну запись: иначе два запроса
        // увидят один и тот же «первый свободный» слот.
        await manager.query(
          `SELECT id FROM trip_diary_entries WHERE id = $1 FOR UPDATE`,
          [entryId],
        );

        const raced = await manager.findOne(TripDiaryPhoto, {
          where: { id: photoId },
        });
        if (raced) return { photo: raced, created: false };

        const used = new Set(
          (
            (await manager.query(
              `SELECT position FROM trip_diary_photos WHERE entry_id = $1`,
              [entryId],
            )) as Array<{ position: number | string }>
          ).map((row) => Number(row.position)),
        );

        if (used.size >= MAX_DIARY_PHOTOS) {
          throw new BadRequestException(
            `У записи уже ${MAX_DIARY_PHOTOS} фото — больше добавить нельзя`,
          );
        }

        let position = 0;
        while (used.has(position)) position += 1;

        const inserted = returningRows<{
          id: string;
          url: string;
          position: number | string;
        }>(
          await manager.query(
            `INSERT INTO trip_diary_photos
               (id, trip_id, entry_id, url, position)
             VALUES ($1, $2, $3, $4, $5)
             RETURNING id, url, position`,
            [photoId, trip.id, entryId, saved.url, position],
          ),
        );

        const row = inserted[0];
        if (!row) throw new BadRequestException('Не удалось сохранить фото');

        return {
          photo: {
            id: row.id,
            url: row.url,
            position: Number(row.position),
          } as TripDiaryPhoto,
          created: true,
        };
      });

      if (!result.created && result.photo.url !== saved.url) {
        // Гонка: пока мы обрабатывали файл, фото с тем же id успело
        // появиться. Свой файл не нужен.
        await this.storage.deletePhotoByUrl(saved.url).catch(() => {});
      }

      photo = result.photo;
    } catch (e) {
      await this.storage.deletePhotoByUrl(saved.url).catch(() => {});
      throw e;
    }

    return DiaryPhotoDto.from(photo);
  }

  /**
   * Убрать фото записи дневника.
   *
   * Повторное удаление — тоже 204: офлайн-очередь может прислать удаление
   * фото, которое уже убрали с другого устройства, и вечный 404 заставил бы
   * её повторяться бесконечно.
   */
  async removeDiaryPhoto(
    userId: string,
    tripId: number,
    entryId: string,
    photoId: string,
  ): Promise<void> {
    const trip = await this.trips.getVisibleTrip(userId, tripId);
    const entry = await this.dataSource.manager.findOne(TripDiaryEntry, {
      where: { id: entryId, tripId: trip.id },
    });

    if (!entry) {
      throw new NotFoundException('Запись дневника не найдена');
    }

    if (entry.userId !== userId) {
      throw new ForbiddenException(
        'Фото может убирать только автор записи дневника',
      );
    }

    const rows = returningRows<{ url: string }>(
      await this.dataSource.query(
        `DELETE FROM trip_diary_photos
          WHERE id = $1 AND entry_id = $2 AND trip_id = $3
        RETURNING url`,
        [photoId, entryId, trip.id],
      ),
    );

    if (rows[0]) {
      await this.removePhotoFile(rows[0].url);
    }
  }

  /**
   * Удалить строки фото мягко удалённой записи и вернуть URL файлов.
   *
   * Вызывается из синхронизации дневника **внутри транзакции**: строки
   * уходят вместе с могильником записи, а файлы удаляются после коммита —
   * если транзакция откатится, удалять будет нечего.
   */
  async deleteEntryPhotos(
    manager: EntityManager,
    tripId: string,
    entryId: string,
  ): Promise<string[]> {
    const rows = returningRows<{ url: string }>(
      await manager.query(
        `DELETE FROM trip_diary_photos
          WHERE entry_id = $1 AND trip_id = $2
        RETURNING url`,
        [entryId, tripId],
      ),
    );

    return rows.map((row) => row.url);
  }

  /** Удалить файлы по URL, не пробрасывая ошибку: фото уже убрано из базы. */
  async removePhotoFiles(urls: readonly string[]): Promise<void> {
    for (const url of urls) {
      await this.removePhotoFile(url);
    }
  }

  // ─── private ───

  /** Проверить файл и привести его к квадрату 400×400 WebP q85. */
  private async processFile(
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

  /**
   * Удалить прежний файл. Ошибка не пробрасывается: фото уже новое,
   * а мусор в томе — не повод отвечать 500. Но и молчать нельзя.
   */
  private async removePhotoFile(url: string): Promise<void> {
    if (!this.storage.isPhotoUrl(url)) {
      this.logger.warn(
        `Значение не похоже на наш файл фото, не удаляю: ${url}`,
      );
      return;
    }

    try {
      await this.storage.deletePhotoByUrl(url);
    } catch (e) {
      this.logger.error(`Не удалось удалить фото ${url}: ${String(e)}`);
    }
  }
}

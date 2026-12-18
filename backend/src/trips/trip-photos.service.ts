import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { DataSource, type EntityManager } from 'typeorm';

import { PhotoService } from '../storage/photo.service';
import { StorageService } from '../storage/storage.service';
import { AlmanacPhotoDto } from './dto/almanac-photo.dto';
import { DiaryPhotoDto } from './dto/diary-photo.dto';
import type { TripResponseDto } from './dto/trip-response.dto';
import { TripAlmanacEntry } from './entities/trip-almanac-entry.entity';
import { TripDiaryEntry } from './entities/trip-diary-entry.entity';
import { returningRows } from './query-rows';
import {
  MAX_DIARY_PHOTOS,
  MAX_TRIP_PHOTOS,
  PHOTO_LIMIT_MESSAGE,
} from './trip-photos.types';
import { TripEventsService } from './trip-events.service';
import { TripsService } from './trips.service';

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
 * 4. **Фото дневника — часть текста записи** (07.12.2026): загружается
 *    оно до сохранения записи (устройство знает её id заранее), а
 *    привязывается при сохранении текста. Состав фото определяет текст:
 *    убрали картинку — убрали строку и файл.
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
    private readonly photoService: PhotoService,
    /**
     * Живые события похода (12.12.2026): фото воспоминания — изменение
     * Альманаха, и «Гостевая» у других участников перечитывает `GET /almanac`.
     */
    private readonly events: TripEventsService,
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

    // Обложка — часть альманаха, а он есть только у завершённого похода.
    if (trip.completedAt === null) {
      throw new ConflictException('Фото похода доступно после завершения похода');
    }

    if (trip.organizerUserId !== userId) {
      throw new ForbiddenException('Фото похода может менять только автор похода');
    }

    const processed = await this.photoService.processFile(file);
    const saved = await this.photoService.saveProcessed(processed, {
      uploadedBy: userId,
    });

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
      await this.photoService.deleteByUrl(saved.url).catch(() => {});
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

    if (trip.completedAt === null) {
      throw new ConflictException('Фото похода доступно после завершения похода');
    }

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
   * Добавить фото дневника (06.12.2026, переработано 07.12.2026).
   *
   * Заказчик: фото — **часть текста записи**, поэтому вставляется в текст
   * новой записи ещё до нажатия «Записать». Записи на сервере в этот
   * момент может не быть, и требовать её нельзя: человек выберет фото
   * первым и получит 404. Поэтому строка создаётся **без `entryId`**
   * (`NULL`) и привязывается при сохранении текста — там сервер видит
   * `![alt](/api/uploads/photos/<photoId>.webp)` и выставляет `entry_id`.
   * Старые записи со ссылкой `/photos/diary/<tripId>/<entryId>/<photoId>.webp`
   * тоже разбираются: их адреса не менялись.
   *
   * `entryId` из запроса нужен только для адреса файла: устройство выдаёт
   * id записи заранее, поэтому URL известен до сохранения и не меняется.
   * Если запись уже существует, проверяем авторство — чужую запись
   * трогать нельзя даже именем файла.
   *
   * Идемпотентность: фото с таким `photoId` уже есть — возвращаем его как
   * есть, файл не перечитываем. Повтор отправки из офлайн-очереди ничего
   * не дублирует.
   *
   * Лимит (решение заказчика): **10 фото на участника похода по всем его
   * записям**, а не на запись. Считаем строки автора в походе вместе
   * с ещё не привязанными: иначе одиннадцатое можно загрузить в черновик.
   */
  async uploadDiaryPhoto(
    userId: string,
    tripId: number,
    entryId: string,
    photoId: string,
    file: Express.Multer.File | undefined,
  ): Promise<DiaryPhotoDto> {
    const trip = await this.trips.getVisibleTrip(userId, tripId);

    await this.assertParticipant(trip.id, userId);

    // Быстрый путь для повтора: файл не читаем и sharp не зовём.
    const existingRows = (await this.dataSource.query(
      `SELECT d.id, d.user_id AS "userId", p.url
         FROM trip_diary_photos d
         JOIN photos p ON p.id = d.photo_id
        WHERE d.id = $1 AND d.trip_id = $2`,
      [photoId, trip.id],
    )) as Array<{ id: string; userId: string; url: string }>;
    const existing = existingRows[0];
    if (existing) {
      if (existing.userId !== userId) {
        throw new ForbiddenException('Это фото добавил другой участник');
      }

      return DiaryPhotoDto.from(existing);
    }

    const entry = await this.dataSource.manager.findOne(TripDiaryEntry, {
      where: { id: entryId, tripId: trip.id },
    });
    if (entry && entry.userId !== userId) {
      throw new ForbiddenException(
        'Фото можно добавлять только в свою запись дневника',
      );
    }

    const used = await this.countPersonPhotos(trip.id, userId);
    if (used >= MAX_TRIP_PHOTOS) {
      throw new BadRequestException(PHOTO_LIMIT_MESSAGE);
    }

    // Заодно убираем брошенные черновики: они занимают место и лимит.
    await this.sweepAbandonedDiaryPhotos(trip.id, userId);

    const processed = await this.photoService.processFile(file);
    const saved = await this.photoService.saveProcessed(processed, {
      id: photoId,
      uploadedBy: userId,
    });

    try {
      const inserted = returningRows<{ id: string }>(
        await this.dataSource.query(
          `INSERT INTO trip_diary_photos
             (id, trip_id, entry_id, draft_entry_id, user_id, photo_id, position)
           VALUES ($1, $2, NULL, $3, $4, $5, 0)
           ON CONFLICT (id) DO NOTHING
           RETURNING id`,
          [photoId, trip.id, entryId, userId, saved.id],
        ),
      );

      if (inserted[0]) {
        // Запись могла уже существовать: фото вставили при правке, а текст
        // сохранился раньше загрузки (офлайн-очередь делает и так). Тогда
        // привязываем сразу — иначе строка осталась бы непривязанной,
        // а при удалении записи файл остался бы сиротой.
        await this.attachPendingPhoto(
          trip.id,
          userId,
          entryId,
          photoId,
          saved.url,
        );

        return DiaryPhotoDto.from({
          id: inserted[0].id,
          url: saved.url,
        });
      }
    } catch (e) {
      await this.photoService.deleteByUrl(saved.url).catch(() => {});
      throw e;
    }

    // Гонка: пока мы обрабатывали файл, фото с тем же id успело появиться.
    // Это та же фотография (имя файла совпадает с id), поэтому не удаляем
    // её — сервер отдаёт адрес победителя.
    const racedRows = (await this.dataSource.query(
      `SELECT d.id, p.url
         FROM trip_diary_photos d
         JOIN photos p ON p.id = d.photo_id
        WHERE d.id = $1 AND d.trip_id = $2`,
      [photoId, trip.id],
    )) as Array<{ id: string; url: string }>;
    if (!racedRows[0]) throw new BadRequestException('Не удалось сохранить фото');

    return DiaryPhotoDto.from(racedRows[0]);
  }

  /**
   * Привязать фото к записи по её тексту (07.12.2026).
   *
   * Вызывается из синхронизации дневника **внутри транзакции** вместе
   * с записью текста. Правило простое: **текст и есть состав фото**.
   *
   * - фото, которое в тексте есть, привязывается к записи (слоты 0…9
   *   выдаются заново по порядку блоков, порядок в тексте главный);
   * - фото этой записи, которого в тексте нет, удаляется — человек убрал
   *   картинку и сохранил, значит её больше нет. Файлы возвращаются
   *   наружу: удалять их можно только после коммита.
   *
   * Фото другого автора не трогаем даже при совпадении id: чужой дневник
   * не наш. Фото другого своей записи тоже не переносим: вставленная
   * в текст ссылка покажет картинку, но строку не отберёт.
   */
  async attachDiaryPhotos(
    manager: EntityManager,
    userId: string,
    tripId: string,
    entryId: string,
    photoIds: readonly string[],
  ): Promise<string[]> {
    const rows = (await manager.query(
      `SELECT d.id, d.entry_id AS "entryId",
              d.draft_entry_id AS "draftEntryId", p.url
         FROM trip_diary_photos d
         JOIN photos p ON p.id = d.photo_id
        WHERE d.trip_id = $1 AND d.user_id = $2`,
      [tripId, userId],
    )) as Array<{
      id: string;
      entryId: string | null;
      draftEntryId: string | null;
      url: string;
    }>;

    const belongs = new Set(
      rows
        .filter(
          (row) =>
            row.entryId === entryId ||
            (row.entryId === null &&
              (row.draftEntryId === entryId ||
                this.photoEntryOf(row.url) === entryId)),
        )
        .map((row) => row.id),
    );

    const keep = [...new Set(photoIds)].filter((id) => belongs.has(id));
    const removed: string[] = [];

    for (const row of rows) {
      if (!belongs.has(row.id) || keep.includes(row.id)) continue;

      removed.push(row.url);
      await manager.query(`DELETE FROM trip_diary_photos WHERE id = $1`, [
        row.id,
      ]);
    }

    for (const [slot, id] of keep.entries()) {
      await manager.query(
        `UPDATE trip_diary_photos
            SET entry_id = $1, draft_entry_id = NULL, position = $2
          WHERE id = $3 AND trip_id = $4 AND user_id = $5`,
        [entryId, slot, id, tripId, userId],
      );
    }

    return removed;
  }

  /**
   * Убрать брошенные фото, которые так и не попали в текст.
   *
   * Непривязанное фото старше суток — это забытый черновик: человек
   * вставил фото, закрыл вкладку и запись не сохранил. Свежие не трогаем:
   * запись может ещё лежать в офлайн-очереди, и привязка придёт позже.
   *
   * Сутки, а не час: черновик с фото человек может держать открытым долго.
   * Файлы удаляются здесь же — строки уже нет, ссылаться на них нечему.
   */
  private async sweepAbandonedDiaryPhotos(
    tripId: string,
    userId: string,
  ): Promise<void> {
    const rows = returningRows<{ url: string }>(
      await this.dataSource.query(
        `WITH removed AS (
           DELETE FROM trip_diary_photos
            WHERE trip_id = $1 AND user_id = $2 AND entry_id IS NULL
              AND created_at < now() - interval '24 hours'
           RETURNING photo_id
         )
         SELECT p.url
           FROM removed
           JOIN photos p ON p.id = removed.photo_id`,
        [tripId, userId],
      ),
    );

    await this.removePhotoFiles(rows.map((row) => row.url));
  }

  /**
   * Id фото, на которые ссылается текст записи.
   *
   * Только свои файлы: `![alt](url)` с чужим адресом — это картинка
   * с другого сайта или из другого похода, и привязывать к записи нечего.
   * Порядок ссылок в тексте — это и есть порядок фото.
   */
  photoIdsInBody(body: string): string[] {
    const ids: string[] = [];

    for (const match of body.matchAll(/!\[[^\]]*\]\(([^)\s]+)\)/g)) {
      const url = match[1] as string;
      const legacy = this.storage.parseDiaryPhotoUrl(url);
      if (legacy) {
        ids.push(legacy.photoId);
        continue;
      }
      // Новые фото лежат в общем складе: `<prefix>/<uuid>.webp`.
      const shared = this.storage.parsePhotoUrl(url);
      if (shared) ids.push(shared.photoId);
    }

    return ids;
  }

  /**
   * Убрать одно фото автора.
   *
   * Обычно фото уходят из базы при сохранении текста (убрали картинку —
   * убралась строка). Ручка нужна на случай, когда картинку вырезали
   * из черновика, не сохраняя запись: строка не привязана ни к одной
   * записи, и уборщик доберётся до неё только через час.
   *
   * Повторное удаление — тоже 204: офлайн-очередь может прислать удаление
   * фото, которое уже убрали с другого устройства, и вечный 404 заставил
   * бы её повторяться бесконечно.
   */
  async removeDiaryPhoto(
    userId: string,
    tripId: number,
    photoId: string,
  ): Promise<void> {
    const trip = await this.trips.getVisibleTrip(userId, tripId);

    const rows = returningRows<{ url: string }>(
      await this.dataSource.query(
        `WITH removed AS (
           DELETE FROM trip_diary_photos
            WHERE id = $1 AND trip_id = $2 AND user_id = $3
           RETURNING photo_id
         )
         SELECT p.url
           FROM removed
           JOIN photos p ON p.id = removed.photo_id`,
        [photoId, trip.id, userId],
      ),
    );

    if (rows[0]) {
      await this.removePhotoFile(rows[0].url);
    }
  }

  /**
   * Добавить фото воспоминания Альманаха (12.12.2026).
   *
   * Заказчик вернул фото в воспоминания: у дневниковых строк они остаются
   * личными, а у воспоминания — свои. Права — **только автор воспоминания**
   * (чужое — 403). `photoId` приходит с устройства, поэтому повтор
   * идемпотентен; позиция — первый свободный слот 0…9, слоты держит
   * `UNIQUE (entry_id, position)`.
   *
   * Лимит общий с дневником: 10 изображений на человека на поход.
   */
  async uploadAlmanacPhoto(
    userId: string,
    tripId: number,
    entryId: string,
    photoId: string,
    file: Express.Multer.File | undefined,
  ): Promise<AlmanacPhotoDto> {
    const trip = await this.trips.getVisibleTrip(userId, tripId);

    const entry = await this.dataSource.manager.findOne(TripAlmanacEntry, {
      where: { id: entryId, tripId: trip.id },
    });
    if (!entry) {
      throw new NotFoundException('Воспоминание не найдено');
    }
    if (entry.userId !== userId) {
      throw new ForbiddenException(
        'Фото может добавлять только автор воспоминания',
      );
    }

    // Быстрый путь для повтора: файл не читаем и sharp не зовём.
    const existingRows = (await this.dataSource.query(
      `SELECT a.id, a.user_id AS "userId", a.position, p.url
         FROM trip_almanac_photos a
         JOIN photos p ON p.id = a.photo_id
        WHERE a.id = $1 AND a.trip_id = $2`,
      [photoId, trip.id],
    )) as Array<{ id: string; userId: string; position: number; url: string }>;
    const existing = existingRows[0];
    if (existing) {
      if (existing.userId !== userId) {
        throw new ForbiddenException('Это фото добавил другой участник');
      }

      return AlmanacPhotoDto.from(existing);
    }

    const used = await this.countPersonPhotos(trip.id, userId);
    if (used >= MAX_TRIP_PHOTOS) {
      throw new BadRequestException(PHOTO_LIMIT_MESSAGE);
    }

    const processed = await this.photoService.processFile(file);
    const saved = await this.photoService.saveProcessed(processed, {
      id: photoId,
      uploadedBy: userId,
    });

    try {
      // «Первый свободный слот» — чтение плюс вставка; гонка двух вкладок
      // упирается в UNIQUE, и тогда пробуем следующий свободный слот.
      for (let attempt = 0; attempt < MAX_DIARY_PHOTOS; attempt += 1) {
        const slot = await this.firstFreeAlmanacSlot(trip.id, entryId);
        if (slot === null) break;

        const inserted = returningRows<{
          id: string;
          position: number;
        }>(
          await this.dataSource.query(
            `INSERT INTO trip_almanac_photos
               (id, trip_id, entry_id, user_id, photo_id, position)
             VALUES ($1, $2, $3, $4, $5, $6)
             ON CONFLICT DO NOTHING
             RETURNING id, position`,
            [photoId, trip.id, entryId, userId, saved.id, slot],
          ),
        );

        if (inserted[0]) {
          // Своё действие вернулось ответом, но у других участников
          // «Гостевая» должна перечитать альманах без перезагрузки.
          this.events.emitAlmanac(String(trip.id), userId);

          return AlmanacPhotoDto.from({
            id: inserted[0].id,
            url: saved.url,
            position: inserted[0].position,
          });
        }
      }
    } catch (e) {
      await this.photoService.deleteByUrl(saved.url).catch(() => {});
      throw e;
    }

    await this.photoService.deleteByUrl(saved.url).catch(() => {});
    throw new BadRequestException(PHOTO_LIMIT_MESSAGE);
  }

  /**
   * Убрать фото воспоминания: 204 и на повтор.
   *
   * Как у дневника: чужое фото просто не попадает под `user_id` в `DELETE`
   * и отвечает 204 — очередь удалений не должна зацикливаться на 404.
   */
  async removeAlmanacPhoto(
    userId: string,
    tripId: number,
    photoId: string,
  ): Promise<void> {
    const trip = await this.trips.getVisibleTrip(userId, tripId);

    const rows = returningRows<{ url: string }>(
      await this.dataSource.query(
        `WITH removed AS (
           DELETE FROM trip_almanac_photos
            WHERE id = $1 AND trip_id = $2 AND user_id = $3
           RETURNING photo_id
         )
         SELECT p.url
           FROM removed
           JOIN photos p ON p.id = removed.photo_id`,
        [photoId, trip.id, userId],
      ),
    );

    if (rows[0]) {
      await this.removePhotoFile(rows[0].url);
      this.events.emitAlmanac(String(trip.id), userId);
    }
  }

  /**
   * URL файлов воспоминания — перед удалением строки организатором.
   *
   * Строки уходят каскадом, а файлы надо убрать после коммита: сервис
   * альманаха собирает их этим запросом и зовёт `removePhotoFiles`.
   */
  async listAlmanacPhotoUrls(
    tripId: string,
    entryId: string,
  ): Promise<string[]> {
    const rows = (await this.dataSource.query(
      `SELECT p.url
         FROM trip_almanac_photos a
         JOIN photos p ON p.id = a.photo_id
        WHERE a.trip_id = $1 AND a.entry_id = $2
        ORDER BY a.position ASC`,
      [tripId, entryId],
    )) as Array<{ url: string }>;

    return rows.map((row) => row.url);
  }

  /** Первый свободный слот сетки воспоминания; `null` — все 0…9 заняты. */
  private async firstFreeAlmanacSlot(
    tripId: string,
    entryId: string,
  ): Promise<number | null> {
    const rows = (await this.dataSource.query(
      `SELECT gs.slot
         FROM generate_series(0, $3::int) AS gs(slot)
        WHERE NOT EXISTS (
                SELECT 1 FROM trip_almanac_photos photo
                 WHERE photo.entry_id = $1
                   AND photo.trip_id = $2
                   AND photo.position = gs.slot)
        ORDER BY gs.slot ASC
        LIMIT 1`,
      [entryId, tripId, MAX_DIARY_PHOTOS - 1],
    )) as Array<{ slot: number }>;

    return rows[0]?.slot ?? null;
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
        `WITH removed AS (
           DELETE FROM trip_diary_photos
            WHERE entry_id = $1 AND trip_id = $2
           RETURNING photo_id
         )
         SELECT p.url
           FROM removed
           JOIN photos p ON p.id = removed.photo_id`,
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

  /**
   * Сколько изображений у человека в этом походе — по всем таблицам.
   *
   * 12.12.2026: лимит владельца — «10 изображений на человека на поход»,
   * считая дневник и воспоминания Альманаха. Считаем строки, а не картинки
   * в текстах: строка появляется в момент загрузки, поэтому одиннадцатое
   * фото не проскочит даже в черновике дневника.
   *
   * Предложения обложки сюда **не входят**: они временные, у них свой
   * счётчик (`TripCoverService`).
   */
  async countPersonPhotos(tripId: string, userId: string): Promise<number> {
    const rows = (await this.dataSource.query(
      `SELECT (
                (SELECT count(*) FROM trip_diary_photos
                  WHERE trip_id = $1 AND user_id = $2)
              + (SELECT count(*) FROM trip_almanac_photos
                  WHERE trip_id = $1 AND user_id = $2)
              )::text AS "count"`,
      [tripId, userId],
    )) as Array<{ count: string }>;

    return Number(rows[0]?.count ?? 0);
  }

  /**
   * Привязать только что загруженное фото, если запись уже есть.
   *
   * Обычный путь — привязка при сохранении текста. Но офлайн-очередь может
   * отправить запись раньше фото (или фото раньше записи), и тогда строка
   * осталась бы с `entry_id = NULL`: картинка на месте, а удаление записи
   * файл не убрало бы. Поэтому, если текст записи уже содержит этот адрес,
   * привязываем сразу — по номеру блока в тексте.
   */
  private async attachPendingPhoto(
    tripId: string,
    userId: string,
    entryId: string,
    photoId: string,
    url: string,
  ): Promise<void> {
    const rows = (await this.dataSource.query(
      `SELECT body
         FROM trip_diary_entries
        WHERE id = $1 AND trip_id = $2 AND user_id = $3 AND deleted_at IS NULL`,
      [entryId, tripId, userId],
    )) as Array<{ body: string }>;

    const body = rows[0]?.body;
    if (typeof body !== 'string' || !body.includes(url)) return;

    const slot = this.photoIdsInBody(body).indexOf(photoId);
    if (slot < 0) return;

    await this.dataSource.query(
      `UPDATE trip_diary_photos
          SET entry_id = $1, draft_entry_id = NULL, position = $2
        WHERE id = $3 AND trip_id = $4 AND user_id = $5`,
      [entryId, slot, photoId, tripId, userId],
    );
  }

  /** Старые URL дневника хранили id записи в пути: нужен для переноса. */
  private photoEntryOf(url: string): string | null {
    return this.storage.parseDiaryPhotoUrl(url)?.entryId ?? null;
  }

  /**
   * Фото дневника — только участникам похода.
   *
   * Как и сам дневник: отказавшийся участник фото уже не добавляет.
   */
  private async assertParticipant(
    tripId: string,
    userId: string,
  ): Promise<void> {
    const rows = (await this.dataSource.query(
      `SELECT status FROM trip_participants
        WHERE trip_id = $1 AND user_id = $2`,
      [tripId, userId],
    )) as Array<{ status: string }>;

    if (!rows[0] || rows[0].status === 'declined') {
      throw new ForbiddenException(
        'Фото дневника доступно только участникам похода',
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
      await this.photoService.deleteByUrl(url);
    } catch (e) {
      this.logger.error(`Не удалось удалить фото ${url}: ${String(e)}`);
    }
  }
}

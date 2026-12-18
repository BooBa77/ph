import { BadRequestException, ForbiddenException } from '@nestjs/common';
import sharp from 'sharp';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { TripPhotosService } from './trip-photos.service';
import { TripAlmanacEntry } from './entities/trip-almanac-entry.entity';
import { TripDiaryEntry } from './entities/trip-diary-entry.entity';
import type { DataSource, EntityManager } from 'typeorm';
import type { PhotoService } from '../storage/photo.service';
import type { StorageService } from '../storage/storage.service';
import type { TripEventsService } from './trip-events.service';
import type { TripsService } from './trips.service';

/**
 * Фото похода и дневника (06.12.2026).
 *
 * Проверяем то, что нельзя увидеть в чистой функции: права (автор похода,
 * автор записи, соорганизатор — 403), лимит девяти фото, идемпотентность
 * повторного `PUT` с клиентским UUID и уборку старого файла. База и диск
 * подменяются моками: тут проверяется порядок решений, а не SQL.
 */
const TRIP_ID = '1674';
const AUTHOR = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
const OTHER = '9c858901-8a57-4791-81fe-4c455b099bc9';
const ENTRY_ID = '4c1f3a84-1111-4111-8111-111111111111';
const PHOTO_ID = '4c1f3a84-2222-4222-8222-222222222222';

function file(
  mimetype = 'image/jpeg',
  size = 1024,
): Express.Multer.File {
  return {
    buffer: Buffer.from('image'),
    mimetype,
    size,
    originalname: 'photo.jpg',
  } as Express.Multer.File;
}

async function jpeg(): Promise<Express.Multer.File> {
  const buffer = await sharp({
    create: { width: 800, height: 600, channels: 3, background: '#ffffff' },
  })
    .jpeg()
    .toBuffer();

  return { buffer, mimetype: 'image/jpeg', size: buffer.length } as Express.Multer.File;
}

describe('TripPhotosService', () => {
  let service: TripPhotosService;
  let manager: {
    findOne: ReturnType<typeof vi.fn>;
    query: ReturnType<typeof vi.fn>;
  };
  let dataSource: {
    manager: typeof manager;
    query: ReturnType<typeof vi.fn>;
    transaction: ReturnType<typeof vi.fn>;
  };
  let trips: {
    getVisibleTrip: ReturnType<typeof vi.fn>;
    findOne: ReturnType<typeof vi.fn>;
  };
  let storage: {
    isPhotoUrl: ReturnType<typeof vi.fn>;
    parseDiaryPhotoUrl: ReturnType<typeof vi.fn>;
    parsePhotoUrl: ReturnType<typeof vi.fn>;
  };
  let photoService: {
    processFile: ReturnType<typeof vi.fn>;
    saveProcessed: ReturnType<typeof vi.fn>;
    deleteByUrl: ReturnType<typeof vi.fn>;
  };
  let events: { emitAlmanac: ReturnType<typeof vi.fn> };

  beforeEach(() => {
    manager = { findOne: vi.fn(), query: vi.fn() };
    dataSource = {
      manager,
      query: vi.fn(),
      transaction: vi.fn(async (cb: (m: typeof manager) => unknown) => cb(manager)),
    };
    trips = {
      getVisibleTrip: vi.fn().mockResolvedValue({
        id: TRIP_ID,
        organizerUserId: AUTHOR,
        photoUrl: null,
      }),
      findOne: vi.fn().mockResolvedValue({ id: TRIP_ID, photoUrl: '/new.webp' }),
    };
    storage = {
      isPhotoUrl: vi.fn().mockReturnValue(true),
      // Разбор адреса — как у настоящего хранилища: фото дневника лежит
      // по `/diary/<tripId>/<entryId>/<photoId>.webp`, id фото — имя файла.
      parseDiaryPhotoUrl: vi.fn((url: string) => {
        const prefix = '/api/uploads/photos/diary/';
        if (!url.startsWith(prefix)) return null;

        const rest = url.slice(prefix.length).split('/');
        if (rest.length !== 3) return null;

        const [tripId, entryId, fileName] = rest as [string, string, string];
        return {
          tripId,
          entryId,
          fileName,
          photoId: fileName.replace(/\.webp$/, ''),
        };
      }),
      parsePhotoUrl: vi.fn((url: string) => {
        const prefix = '/api/uploads/photos/';
        if (!url.startsWith(prefix)) return null;
        const rest = url.slice(prefix.length);
        if (!/^[0-9a-f-]{36}\.webp$/.test(rest)) return null;
        return {
          photoId: rest.replace(/\.webp$/, ''),
          fileName: rest,
        };
      }),
    };

    photoService = {
      processFile: vi.fn(async (file: Express.Multer.File) => {
        if (file.mimetype === 'image/heic') {
          throw new BadRequestException('Формат HEIC не поддерживается');
        }
        return Buffer.from('webp');
      }),
      saveProcessed: vi.fn(
        async (data: Buffer, options: { id?: string; uploadedBy?: string } = {}) => {
          const id = options.id ?? '5e6f7a8b-1111-4222-8333-944455556666';
          return { id, url: `/api/uploads/photos/${id}.webp` };
        },
      ),
      deleteByUrl: vi.fn().mockResolvedValue(true),
    };

    events = { emitAlmanac: vi.fn() };

    service = new TripPhotosService(
      dataSource as unknown as DataSource,
      trips as unknown as TripsService,
      storage as unknown as StorageService,
      photoService as unknown as PhotoService,
      events as unknown as TripEventsService,
    );
  });

  describe('фото похода', () => {
    it('автор ставит фото и получает поход с photoUrl', async () => {
      dataSource.query.mockResolvedValue([{ photoUrl: '/new.webp' }]);

      const result = await service.setTripPhoto(
        AUTHOR,
        Number(TRIP_ID),
        await jpeg(),
      );

      expect(result).toMatchObject({ photoUrl: '/new.webp' });
      expect(photoService.saveProcessed).toHaveBeenCalledWith(
        expect.any(Buffer),
        { uploadedBy: AUTHOR },
      );
      expect(dataSource.query).toHaveBeenCalledWith(
        expect.stringContaining('UPDATE trips'),
        [expect.any(String), TRIP_ID, AUTHOR],
      );
    });

    it('не автор получает 403, файл не пишется', async () => {
      await expect(service.setTripPhoto(OTHER, Number(TRIP_ID), file())).rejects.toBeInstanceOf(
        ForbiddenException,
      );
      expect(photoService.saveProcessed).not.toHaveBeenCalled();
    });

    it('замена удаляет старый файл', async () => {
      trips.getVisibleTrip.mockResolvedValue({
        id: TRIP_ID,
        organizerUserId: AUTHOR,
        photoUrl: '/api/uploads/photos/trips/1674/old.webp',
      });
      dataSource.query.mockResolvedValue([{ photoUrl: '/new.webp' }]);

      await service.setTripPhoto(AUTHOR, Number(TRIP_ID), await jpeg());

      expect(photoService.deleteByUrl).toHaveBeenCalledWith(
        '/api/uploads/photos/trips/1674/old.webp',
      );
    });

    it('убирает фото и старый файл', async () => {
      trips.getVisibleTrip.mockResolvedValue({
        id: TRIP_ID,
        organizerUserId: AUTHOR,
        photoUrl: '/api/uploads/photos/trips/1674/old.webp',
      });
      dataSource.query.mockResolvedValue([undefined, 1]);

      await service.removeTripPhoto(AUTHOR, Number(TRIP_ID));

      expect(dataSource.query).toHaveBeenCalledWith(
        expect.stringContaining('photo_url = NULL'),
        [TRIP_ID, AUTHOR],
      );
      expect(photoService.deleteByUrl).toHaveBeenCalledWith(
        '/api/uploads/photos/trips/1674/old.webp',
      );
    });
  });

  describe('фото дневника', () => {
    const PHOTO_URL = `/api/uploads/photos/${PHOTO_ID}.webp`;

    /** Общие ответы базы: участие, лимит, уборка, вставка строки. */
    function answers(options: { used?: number; insert?: boolean } = {}) {
      const { used = 0, insert = true } = options;

      dataSource.query.mockImplementation(async (sql: string) => {
        if (sql.includes('FROM trip_participants')) {
          return [{ status: 'confirmed' }];
        }
        if (sql.includes('count(*)')) return [{ count: String(used) }];
        if (sql.includes('DELETE FROM trip_diary_photos')) return [];
        if (sql.includes('INSERT INTO trip_diary_photos')) {
          return insert ? [{ id: PHOTO_ID }] : [];
        }
        return [];
      });
    }

    beforeEach(() => {
      manager.findOne.mockResolvedValue(null);
      answers();
    });

    it('фото новой записи: загружается без записи на сервере', async () => {
      const photo = await service.uploadDiaryPhoto(
        AUTHOR,
        Number(TRIP_ID),
        ENTRY_ID,
        PHOTO_ID,
        await jpeg(),
      );

      expect(photo).toEqual({ id: PHOTO_ID, url: PHOTO_URL });
      // Запись не существует — это норма: фото вставляют в черновик.
      expect(manager.findOne).toHaveBeenCalledWith(TripDiaryEntry, {
        where: { id: ENTRY_ID, tripId: TRIP_ID },
      });
      expect(photoService.saveProcessed).toHaveBeenCalledWith(
        expect.any(Buffer),
        { id: PHOTO_ID, uploadedBy: AUTHOR },
      );
      // Строка создаётся непривязанной (`entry_id` — NULL) и с автором.
      expect(dataSource.query).toHaveBeenCalledWith(
        expect.stringContaining('INSERT INTO trip_diary_photos'),
        [PHOTO_ID, TRIP_ID, ENTRY_ID, AUTHOR, PHOTO_ID],
      );
    });

    it('фото, загруженное после сохранения текста, привязывается сразу', async () => {
      const body = `Текст записи\n\n![](${PHOTO_URL})`;
      // Адрес общего склада: id фото — имя файла.
      dataSource.query.mockImplementation(async (sql: string) => {
        if (sql.includes('FROM trip_participants')) return [{ status: 'confirmed' }];
        if (sql.includes('count(*)')) return [{ count: '0' }];
        if (sql.includes('DELETE FROM trip_diary_photos')) return [];
        if (sql.includes('INSERT INTO trip_diary_photos')) {
          return [{ id: PHOTO_ID }];
        }
        if (sql.includes('SELECT body')) return [{ body }];
        return [];
      });

      await service.uploadDiaryPhoto(
        AUTHOR,
        Number(TRIP_ID),
        ENTRY_ID,
        PHOTO_ID,
        await jpeg(),
      );

      // Офлайн-очередь прислала запись раньше фото — строка не должна
      // остаться без записи: иначе удаление записи не уберёт файл.
      expect(dataSource.query).toHaveBeenCalledWith(
        expect.stringContaining('SET entry_id = $1, draft_entry_id = NULL'),
        [ENTRY_ID, 0, PHOTO_ID, TRIP_ID, AUTHOR],
      );
    });

    it('фото в чужую существующую запись — 403', async () => {
      manager.findOne.mockImplementation(async (entity: unknown) => {
        if (entity === TripDiaryEntry) return { userId: OTHER };
        return null;
      });

      await expect(
        service.uploadDiaryPhoto(
          AUTHOR,
          Number(TRIP_ID),
          ENTRY_ID,
          PHOTO_ID,
          file(),
        ),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(photoService.saveProcessed).not.toHaveBeenCalled();
    });

    it('десятое фото проходит, одиннадцатое — 400 с понятным текстом', async () => {
      answers({ used: 10 });

      await expect(
        service.uploadDiaryPhoto(
          AUTHOR,
          Number(TRIP_ID),
          ENTRY_ID,
          PHOTO_ID,
          await jpeg(),
        ),
      ).rejects.toThrow('ограничение сервера 10 изображений на поход');
      expect(photoService.saveProcessed).not.toHaveBeenCalled();
    });

    it('лимит считается по походу и по обеим таблицам, а не по записи', async () => {
      answers({ used: 9 });

      await service.uploadDiaryPhoto(
        AUTHOR,
        Number(TRIP_ID),
        ENTRY_ID,
        PHOTO_ID,
        await jpeg(),
      );

      // Запрос лимита — по походу и автору, без привязки к записи;
      // в нём обе таблицы: дневник и воспоминания Альманаха.
      const countCall = dataSource.query.mock.calls.find(([sql]) =>
        String(sql).includes('count(*)'),
      );
      expect(String(countCall?.[0])).toContain('trip_diary_photos');
      expect(String(countCall?.[0])).toContain('trip_almanac_photos');
      expect(countCall?.[1]).toEqual([TRIP_ID, AUTHOR]);
    });

    it('повторный PUT с тем же id идемпотентен: файл не пишется', async () => {
      dataSource.query.mockImplementation(async (sql: string) => {
        if (sql.includes('FROM trip_participants')) return [{ status: 'confirmed' }];
        if (sql.includes('SELECT d.id, d.user_id')) {
          return [{ id: PHOTO_ID, userId: AUTHOR, url: '/already.webp' }];
        }
        return [];
      });

      const photo = await service.uploadDiaryPhoto(
        AUTHOR,
        Number(TRIP_ID),
        ENTRY_ID,
        PHOTO_ID,
        file(),
      );

      expect(photo).toEqual({ id: PHOTO_ID, url: '/already.webp' });
      expect(photoService.saveProcessed).not.toHaveBeenCalled();
    });

    it('HEIC сервер не принимает', async () => {
      await expect(
        service.uploadDiaryPhoto(
          AUTHOR,
          Number(TRIP_ID),
          ENTRY_ID,
          PHOTO_ID,
          file('image/heic'),
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(photoService.saveProcessed).not.toHaveBeenCalled();
    });

    it('удаление убирает строку и файл', async () => {
      dataSource.query.mockResolvedValue([{ url: '/photo.webp' }]);

      await service.removeDiaryPhoto(AUTHOR, Number(TRIP_ID), PHOTO_ID);

      expect(dataSource.query).toHaveBeenCalledWith(
        expect.stringContaining('DELETE FROM trip_diary_photos'),
        [PHOTO_ID, TRIP_ID, AUTHOR],
      );
      expect(photoService.deleteByUrl).toHaveBeenCalledWith('/photo.webp');
    });

    it('выбирает из текста только свои фото и в порядке текста', () => {
      const second = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
      const body = [
        'Пришли на место.',
        '![](/api/uploads/photos/diary/1674/' +
          `${ENTRY_ID}/${PHOTO_ID}.webp)`,
        '![](/api/uploads/photos/diary/1674/' +
          `${ENTRY_ID}/${second}.webp)`,
        '![](https://example.com/чужое.jpg)',
        '![](/api/uploads/avatars/чужое.webp)',
      ].join('\n');

      expect(service.photoIdsInBody(body)).toEqual([PHOTO_ID, second]);
    });
  });

  describe('привязка фото к записи', () => {
    const SECOND = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
    const url = (photoId: string): string =>
      `/api/uploads/photos/diary/1674/${ENTRY_ID}/${photoId}.webp`;

    it('привязывает фото из текста и удаляет выпавшие', async () => {
      manager.query.mockImplementation(async (sql: string) => {
        if (sql.includes('SELECT d.id, d.entry_id')) {
          return [
            {
              id: PHOTO_ID,
              entryId: null,
              draftEntryId: ENTRY_ID,
              url: url(PHOTO_ID),
            },
            {
              id: SECOND,
              entryId: null,
              draftEntryId: ENTRY_ID,
              url: url(SECOND),
            },
          ];
        }
        return [];
      });

      const removed = await service.attachDiaryPhotos(
        manager as unknown as EntityManager,
        AUTHOR,
        TRIP_ID,
        ENTRY_ID,
        [SECOND],
      );

      // Фото из текста привязано слотом 0.
      expect(manager.query).toHaveBeenCalledWith(
        expect.stringContaining('SET entry_id = $1, draft_entry_id = NULL'),
        [ENTRY_ID, 0, SECOND, TRIP_ID, AUTHOR],
      );
      // Фото, которого в тексте нет, удалено — файл вернулся наружу.
      expect(removed).toEqual([url(PHOTO_ID)]);
    });

    it('чужое фото и фото другой записи не присваивает', async () => {
      manager.query.mockImplementation(async (sql: string) => {
        if (sql.includes('SELECT d.id, d.entry_id')) {
          return [
            // Непривязанное фото другой записи этого же автора.
            {
              id: PHOTO_ID,
              entryId: null,
              draftEntryId: OTHER,
              url: `/api/uploads/photos/diary/1674/${OTHER}/${PHOTO_ID}.webp`,
            },
          ];
        }
        return [];
      });

      const removed = await service.attachDiaryPhotos(
        manager as unknown as EntityManager,
        AUTHOR,
        TRIP_ID,
        ENTRY_ID,
        [PHOTO_ID],
      );

      expect(removed).toEqual([]);
      expect(manager.query).not.toHaveBeenCalledWith(
        expect.stringContaining('SET entry_id = $1, draft_entry_id = NULL'),
        expect.anything(),
      );
    });
  });

  describe('фото воспоминания Альманаха (12.12.2026)', () => {
    const URL = `/api/uploads/photos/${PHOTO_ID}.webp`;

    /** Общие ответы базы: воспоминание, лимит, свободный слот, вставка. */
    function almanacAnswers(options: { used?: number; slot?: number | null } = {}) {
      const { used = 0, slot = 0 } = options;

      dataSource.query.mockImplementation(async (sql: string) => {
        if (sql.includes('count(*)')) return [{ count: String(used) }];
        if (sql.includes('generate_series')) {
          return slot === null ? [] : [{ slot }];
        }
        if (sql.includes('INSERT INTO trip_almanac_photos')) {
          return [{ id: PHOTO_ID, position: slot ?? 0 }];
        }
        return [];
      });
    }

    beforeEach(() => {
      manager.findOne.mockImplementation(async (entity: unknown) => {
        if (entity === TripAlmanacEntry) {
          return { id: ENTRY_ID, userId: AUTHOR };
        }
        return null;
      });
      almanacAnswers();
    });

    it('автор загружает фото: первый свободный слот и событие альманаха', async () => {
      const photo = await service.uploadAlmanacPhoto(
        AUTHOR,
        Number(TRIP_ID),
        ENTRY_ID,
        PHOTO_ID,
        await jpeg(),
      );

      expect(photo).toEqual({ id: PHOTO_ID, url: URL, position: 0 });
      expect(photoService.saveProcessed).toHaveBeenCalledWith(
        expect.any(Buffer),
        { id: PHOTO_ID, uploadedBy: AUTHOR },
      );
      expect(dataSource.query).toHaveBeenCalledWith(
        expect.stringContaining('INSERT INTO trip_almanac_photos'),
        [PHOTO_ID, TRIP_ID, ENTRY_ID, AUTHOR, PHOTO_ID, 0],
      );
      expect(events.emitAlmanac).toHaveBeenCalledWith(TRIP_ID, AUTHOR);
    });

    it('фото в чужое воспоминание — 403', async () => {
      manager.findOne.mockImplementation(async (entity: unknown) => {
        if (entity === TripAlmanacEntry) {
          return { id: ENTRY_ID, userId: OTHER };
        }
        return null;
      });

      await expect(
        service.uploadAlmanacPhoto(
          AUTHOR,
          Number(TRIP_ID),
          ENTRY_ID,
          PHOTO_ID,
          file(),
        ),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(photoService.saveProcessed).not.toHaveBeenCalled();
    });

    it('фото с чужим id — 403', async () => {
      manager.findOne.mockImplementation(async (entity: unknown) => {
        if (entity === TripAlmanacEntry) {
          return { id: ENTRY_ID, userId: AUTHOR };
        }
        return null;
      });
      dataSource.query.mockImplementation(async (sql: string) => {
        if (sql.includes('SELECT a.id, a.user_id')) {
          return [
            { id: PHOTO_ID, userId: OTHER, position: 0, url: URL },
          ];
        }
        return [];
      });

      await expect(
        service.uploadAlmanacPhoto(
          AUTHOR,
          Number(TRIP_ID),
          ENTRY_ID,
          PHOTO_ID,
          file(),
        ),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(photoService.saveProcessed).not.toHaveBeenCalled();
    });

    it('одиннадцатое изображение человека — 400, файл не пишется', async () => {
      almanacAnswers({ used: 10 });

      await expect(
        service.uploadAlmanacPhoto(
          AUTHOR,
          Number(TRIP_ID),
          ENTRY_ID,
          PHOTO_ID,
          await jpeg(),
        ),
      ).rejects.toThrow('ограничение сервера 10 изображений на поход');
      expect(photoService.saveProcessed).not.toHaveBeenCalled();
    });

    it('повтор с тем же id идемпотентен: файл и событие не повторяются', async () => {
      manager.findOne.mockImplementation(async (entity: unknown) => {
        if (entity === TripAlmanacEntry) {
          return { id: ENTRY_ID, userId: AUTHOR };
        }
        return null;
      });
      dataSource.query.mockImplementation(async (sql: string) => {
        if (sql.includes('SELECT a.id, a.user_id')) {
          return [
            { id: PHOTO_ID, userId: AUTHOR, position: 2, url: URL },
          ];
        }
        return [];
      });

      const photo = await service.uploadAlmanacPhoto(
        AUTHOR,
        Number(TRIP_ID),
        ENTRY_ID,
        PHOTO_ID,
        file(),
      );

      expect(photo).toEqual({ id: PHOTO_ID, url: URL, position: 2 });
      expect(photoService.saveProcessed).not.toHaveBeenCalled();
      expect(events.emitAlmanac).not.toHaveBeenCalled();
    });

    it('удаление убирает строку, файл и шлёт событие; повтор — 204 без события', async () => {
      dataSource.query.mockResolvedValueOnce([{ url: URL }]);

      await service.removeAlmanacPhoto(AUTHOR, Number(TRIP_ID), PHOTO_ID);

      expect(photoService.deleteByUrl).toHaveBeenCalledWith(URL);
      expect(events.emitAlmanac).toHaveBeenCalledWith(TRIP_ID, AUTHOR);

      events.emitAlmanac.mockClear();
      dataSource.query.mockResolvedValueOnce([undefined, 0]);
      await service.removeAlmanacPhoto(AUTHOR, Number(TRIP_ID), PHOTO_ID);

      expect(events.emitAlmanac).not.toHaveBeenCalled();
    });

    it('отдаёт URL фото воспоминания для уборки файлов', async () => {
      dataSource.query.mockResolvedValueOnce([{ url: URL }]);

      await expect(
        service.listAlmanacPhotoUrls(TRIP_ID, ENTRY_ID),
      ).resolves.toEqual([URL]);
    });
  });
});

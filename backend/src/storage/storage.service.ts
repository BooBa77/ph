import { Injectable } from '@nestjs/common';
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import {
  AVATARS_DIR,
  AVATAR_URL_PREFIX,
  GEO_PHOTOS_DIR,
  PHOTOS_DIR,
  PHOTO_URL_PREFIX,
  TRACKS_DIR,
  UPLOADS_DIR,
} from '../config/uploads.config';

/**
 * Что получилось из сохранения файла.
 *
 * `url` идёт в базу, `filePath` нужен, чтобы удалить файл, если запись
 * в базу не удалась: по URL его пришлось бы разбирать обратно.
 */
export interface SavedFile {
  url: string;
  filePath: string;
}

/** Каталог с аватарками: <uploads>/avatars. */
const AVATARS_ROOT = join(UPLOADS_DIR, AVATARS_DIR);

/** Корень фотографий: <uploads>/photos. */
const PHOTOS_ROOT = join(UPLOADS_DIR, PHOTOS_DIR);

/** Фото походов: <uploads>/photos/trips. */
const TRIP_PHOTOS_ROOT = join(PHOTOS_ROOT, 'trips');

/** Фото дневников: <uploads>/photos/diary. */
const DIARY_PHOTOS_ROOT = join(PHOTOS_ROOT, 'diary');

/** Фото воспоминаний Альманаха: <uploads>/photos/almanac. */
const ALMANAC_PHOTOS_ROOT = join(PHOTOS_ROOT, 'almanac');

/** Предложения обложки: <uploads>/photos/covers. */
const COVER_PROPOSALS_ROOT = join(PHOTOS_ROOT, 'covers');

/** Фото гео-объектов: <uploads>/photos/geo. */
const GEO_PHOTOS_ROOT = join(PHOTOS_ROOT, GEO_PHOTOS_DIR);

/** GPX треков похода: <uploads>/tracks. */
const TRACKS_ROOT = join(UPLOADS_DIR, TRACKS_DIR);

/**
 * Id трека — `bigint`, в строке только цифры.
 *
 * Как и id похода, приходит из URL и БД и попадает в путь на диске:
 * `../` и слэши сюда не пройдут.
 */
const TRACK_ID_RE = /^\d{1,18}$/;

/**
 * Имя файла, которое мы генерируем сами: <uuid>.webp.
 *
 * UUID v4 в нижнем регистре — ровно то, что отдаёт randomUUID().
 * Проверка по этому шаблону нужна при удалении: она отсекает и чужие
 * имена, и попытки выйти за пределы каталога через `../`.
 */
const FILE_NAME_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.webp$/;

/** UUID пользователя — тоже проверяем, он приходит из URL/БД. */
const USER_ID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * Id похода — `bigint`, в строке только цифры.
 *
 * Проверка нужна, потому что id приходит из URL и из БД, а дальше попадает
 * в путь на диске. `../` и слэши сюда не пройдут.
 */
const TRIP_ID_RE = /^\d{1,18}$/;

/**
 * Работа с файлами на диске.
 *
 * Задача сервиса — не дать вызывающему коду собирать пути руками:
 * любое `join(uploads, ...)` снаружи однажды превратится в выход
 * за пределы каталога. Здесь все пути строятся в одном месте
 * и проверяются на принадлежность хранилищу.
 *
 * Сервис НЕ знает про аватарки в базе и не ходит в репозитории:
 * он умеет сохранить буфер и удалить файл. Кто и когда это вызывает —
 * дело вышестоящего сервиса.
 */
@Injectable()
export class StorageService {
  /**
   * Создать каталоги хранилища, если их нет.
   *
   * Вызывается при старте приложения. Почему не «просто при сохранении»:
   * mkdir на каждый запрос — лишний syscall, а главное, ошибка прав
   * (том смонтирован от root) должна быть видна в логах при старте,
   * а не в момент, когда пользователь жмёт «Сохранить».
   */
  async init(): Promise<void> {
    await mkdir(AVATARS_ROOT, { recursive: true });
    await mkdir(TRIP_PHOTOS_ROOT, { recursive: true });
    await mkdir(DIARY_PHOTOS_ROOT, { recursive: true });
    await mkdir(ALMANAC_PHOTOS_ROOT, { recursive: true });
    await mkdir(COVER_PROPOSALS_ROOT, { recursive: true });
    await mkdir(GEO_PHOTOS_ROOT, { recursive: true });
    await mkdir(TRACKS_ROOT, { recursive: true });
  }

  /**
   * Сохранить аватарку пользователя.
   *
   * Имя файла генерируем сами: оригинальное имя не используем вообще —
   * в нём приезжают пробелы, юникод, эмодзи и `../`, а нам нужен
   * предсказуемый путь. Побочный эффект приятный: новое имя файла
   * при каждой загрузке работает как cache-busting, поэтому браузер
   * не покажет старую аватарку из кэша.
   *
   * @param userId — владелец файла, он же имя подкаталога
   * @param data — содержимое картинки (после обработки sharp)
   */
  async saveAvatar(userId: string, data: Buffer): Promise<SavedFile> {
    if (!USER_ID_RE.test(userId)) {
      // Сюда попасть нельзя: id приходит из JWT. Но проверка дешёвая,
      // а цена ошибки — запись в произвольный каталог.
      throw new Error(`Некорректный id пользователя: ${userId}`);
    }

    const userDir = join(AVATARS_ROOT, userId);
    await mkdir(userDir, { recursive: true });

    const fileName = `${randomUUID()}.webp`;
    const filePath = join(userDir, fileName);
    await writeFile(filePath, data);

    return { url: `${AVATAR_URL_PREFIX}/${userId}/${fileName}`, filePath };
  }

  /**
   * Удалить аватарку по её публичному URL.
   *
   * Работает по принципу «лучше не удалить, чем удалить не то»: URL
   * разбирается, и удаление происходит, только если путь ведёт ровно
   * в `<uploads>/avatars/<userId>/<uuid>.webp`. Всё остальное — молча
   * игнорируем.
   *
   * Отсюда же следует, что пути на диске для удаления берутся не из
   * строки URL, а пересобираются из проверенных частей: `../` в URL
   * не пройдёт проверку имени файла и id.
   *
   * @param userId — владелец, сверяется с тем, что в URL
   * @param url — значение `users.avatar_url`
   * @returns true, если файл был удалён; false, если удалять было нечего
   *          или URL нам не принадлежит
   */
  async deleteAvatarByUrl(userId: string, url: string): Promise<boolean> {
    const parts = this.parseAvatarUrl(url);
    // Чужой URL не удаляем: это либо старые данные, либо подделка.
    if (!parts || parts.userId !== userId) return false;

    try {
      await unlink(join(AVATARS_ROOT, parts.userId, parts.fileName));
      return true;
    } catch (e) {
      // ENOENT — файла уже нет (например, том пересоздали). Это не ошибка:
      // цель достигнута, файла по этому пути нет.
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return false;
      throw e;
    }
  }

  /**
   * Разобрать URL аватарки на владельца и имя файла.
   *
   * Возвращает null, если URL не наш. Отдельный метод, потому что
   * проверка нужна в двух местах: при удалении старого файла и при
   * сбросе аватарки.
   */
  parseAvatarUrl(url: string): { userId: string; fileName: string } | null {
    const prefix = `${AVATAR_URL_PREFIX}/`;
    if (!url.startsWith(prefix)) return null;

    const rest = url.slice(prefix.length).split('/');
    if (rest.length !== 2) return null;

    const [userId, fileName] = rest as [string, string];
    if (!USER_ID_RE.test(userId) || !FILE_NAME_RE.test(fileName)) return null;

    return { userId, fileName };
  }

  /**
   * Принадлежит ли URL нашему хранилищу аватарок.
   *
   * Нужен, когда файла может уже не быть, а решить «наше это или нет»
   * всё равно надо — например, при сбросе аватарки.
   */
  isAvatarUrl(url: string): boolean {
    return this.parseAvatarUrl(url) !== null;
  }

  // ─── фотографии похода и дневника (06.12.2026) ───

  /**
   * Сохранить фото похода: `<uploads>/photos/trips/<tripId>/<uuid>.webp`.
   *
   * Имя генерируем сами по той же причине, что у аватарок: оригинальное
   * имя приносит пробелы, юникод и `../`. Новое имя при замене ещё и
   * работает как cache-busting.
   */
  async saveTripPhoto(tripId: string, data: Buffer): Promise<SavedFile> {
    if (!TRIP_ID_RE.test(tripId)) {
      throw new Error(`Некорректный id похода: ${tripId}`);
    }

    const tripDir = join(TRIP_PHOTOS_ROOT, tripId);
    await mkdir(tripDir, { recursive: true });

    const fileName = `${randomUUID()}.webp`;
    const filePath = join(tripDir, fileName);
    await writeFile(filePath, data);

    return { url: `${PHOTO_URL_PREFIX}/trips/${tripId}/${fileName}`, filePath };
  }

  /**
   * Сохранить фото записи дневника:
   * `<uploads>/photos/diary/<tripId>/<entryId>/<photoId>.webp`.
   *
   * Здесь имя файла — **клиентский UUID фото**, а не случайный: повторная
   * отправка того же фото из офлайн-очереди должна попасть в тот же файл,
   * а сервер тем же ключом узнаёт, что строка уже есть.
   */
  async saveDiaryPhoto(
    tripId: string,
    entryId: string,
    photoId: string,
    data: Buffer,
  ): Promise<SavedFile> {
    if (!TRIP_ID_RE.test(tripId)) {
      throw new Error(`Некорректный id похода: ${tripId}`);
    }
    if (!USER_ID_RE.test(entryId) || !USER_ID_RE.test(photoId)) {
      throw new Error(
        `Некорректный id записи или фото: ${entryId}/${photoId}`,
      );
    }

    const entryDir = join(DIARY_PHOTOS_ROOT, tripId, entryId);
    await mkdir(entryDir, { recursive: true });

    const filePath = join(entryDir, `${photoId}.webp`);
    await writeFile(filePath, data);

    return {
      url: `${PHOTO_URL_PREFIX}/diary/${tripId}/${entryId}/${photoId}.webp`,
      filePath,
    };
  }

  /**
   * Сохранить фото воспоминания Альманаха:
   * `<uploads>/photos/almanac/<tripId>/<entryId>/<photoId>.webp`.
   *
   * Имя файла — клиентский UUID фото, как у дневника: повторная отправка
   * того же фото попадает в тот же файл, а сервер тем же ключом узнаёт,
   * что строка уже есть.
   */
  async saveAlmanacPhoto(
    tripId: string,
    entryId: string,
    photoId: string,
    data: Buffer,
  ): Promise<SavedFile> {
    if (!TRIP_ID_RE.test(tripId)) {
      throw new Error(`Некорректный id похода: ${tripId}`);
    }
    if (!USER_ID_RE.test(entryId) || !USER_ID_RE.test(photoId)) {
      throw new Error(
        `Некорректный id воспоминания или фото: ${entryId}/${photoId}`,
      );
    }

    const entryDir = join(ALMANAC_PHOTOS_ROOT, tripId, entryId);
    await mkdir(entryDir, { recursive: true });

    const filePath = join(entryDir, `${photoId}.webp`);
    await writeFile(filePath, data);

    return {
      url: `${PHOTO_URL_PREFIX}/almanac/${tripId}/${entryId}/${photoId}.webp`,
      filePath,
    };
  }

  /**
   * Сохранить предложение обложки:
   * `<uploads>/photos/covers/<tripId>/<proposalId>.webp`.
   *
   * Имя — клиентский UUID предложения: повтор идемпотентен, а после выбора
   * файл становится обложкой похода (`trips.photo_url`).
   */
  async saveCoverProposal(
    tripId: string,
    proposalId: string,
    data: Buffer,
  ): Promise<SavedFile> {
    if (!TRIP_ID_RE.test(tripId)) {
      throw new Error(`Некорректный id похода: ${tripId}`);
    }
    if (!USER_ID_RE.test(proposalId)) {
      throw new Error(`Некорректный id предложения: ${proposalId}`);
    }

    const tripDir = join(COVER_PROPOSALS_ROOT, tripId);
    await mkdir(tripDir, { recursive: true });

    const filePath = join(tripDir, `${proposalId}.webp`);
    await writeFile(filePath, data);

    return {
      url: `${PHOTO_URL_PREFIX}/covers/${tripId}/${proposalId}.webp`,
      filePath,
    };
  }

  /**
   * Сохранить фото гео-объекта: `<uploads>/photos/geo/<objectId>/<uuid>.webp`.
   *
   * Id уже есть к моменту загрузки фото: объект сначала создаётся, потом
   * к нему крепятся файлы. Имя генерируем сами — как у остальных фото.
   */
  async saveGeoPhoto(objectId: string, data: Buffer): Promise<SavedFile> {
    if (!TRIP_ID_RE.test(objectId)) {
      throw new Error(`Некорректный id гео-объекта: ${objectId}`);
    }

    const dir = join(GEO_PHOTOS_ROOT, objectId);
    await mkdir(dir, { recursive: true });

    const fileName = `${randomUUID()}.webp`;
    const filePath = join(dir, fileName);
    await writeFile(filePath, data);

    return {
      url: `${PHOTO_URL_PREFIX}/${GEO_PHOTOS_DIR}/${objectId}/${fileName}`,
      filePath,
    };
  }

  /**
   * Прочитать фото гео-объекта с диска (16.12.2026) — для встраивания в
   * KML-экспорт. Путь собирается из проверенных частей URL, а не из
   * строки целиком; чужой URL или удалённый файл — `null`.
   */
  async readGeoPhoto(url: string): Promise<Buffer | null> {
    const parsed = this.parseGeoPhotoUrl(url);
    if (parsed) {
      try {
        return await readFile(
          join(GEO_PHOTOS_ROOT, parsed.objectId, parsed.fileName),
        );
      } catch {
        return null;
      }
    }

    // Демо-заглушки лежат плоско (`photos/geo/<file>.webp`), без каталога
    // объекта. Их тоже читаем для KML-экспорта с фото, но только по
    // проверенному имени файла — без выхода из каталога.
    const prefix = `${PHOTO_URL_PREFIX}/${GEO_PHOTOS_DIR}/`;
    if (!url.startsWith(prefix)) return null;
    const flat = url.slice(prefix.length);
    // Имена демо-заглушек: `geo-demo-…-1.webp` (латиница, цифры, дефис).
    const demoName = /^[a-z0-9][a-z0-9-]*\.webp$/i;
    if (flat.includes('/') || !demoName.test(flat)) return null;
    try {
      return await readFile(join(GEO_PHOTOS_ROOT, flat));
    } catch {
      return null;
    }
  }

  /** Разобрать URL фото гео-объекта: `<prefix>/geo/<objectId>/<uuid>.webp`. */
  parseGeoPhotoUrl(url: string): {
    objectId: string;
    fileName: string;
  } | null {
    const prefix = `${PHOTO_URL_PREFIX}/${GEO_PHOTOS_DIR}/`;
    if (!url.startsWith(prefix)) return null;

    const rest = url.slice(prefix.length).split('/');
    if (rest.length !== 2) return null;

    const [objectId, fileName] = rest as [string, string];
    if (!TRIP_ID_RE.test(objectId) || !FILE_NAME_RE.test(fileName)) return null;

    return { objectId, fileName };
  }

  /**
   * Удалить фотографию по публичному URL.
   *
   * Как и у аватарок: «лучше не удалить, чем удалить не то». Путь
   * пересобирается из проверенных частей, а не берётся из строки URL;
   * чужой URL молча игнорируется. Подходит и для фото похода, и для фото
   * дневника — вызывающему не нужно помнить, какой это домен.
   */
  async deletePhotoByUrl(url: string): Promise<boolean> {
    const geoPhoto = this.parseGeoPhotoUrl(url);
    if (geoPhoto) {
      return this.unlinkIfExists(
        join(GEO_PHOTOS_ROOT, geoPhoto.objectId, geoPhoto.fileName),
      );
    }

    const almanacPhoto = this.parseAlmanacPhotoUrl(url);
    if (almanacPhoto) {
      return this.unlinkIfExists(
        join(
          ALMANAC_PHOTOS_ROOT,
          almanacPhoto.tripId,
          almanacPhoto.entryId,
          almanacPhoto.fileName,
        ),
      );
    }

    const coverProposal = this.parseCoverProposalUrl(url);
    if (coverProposal) {
      return this.unlinkIfExists(
        join(
          COVER_PROPOSALS_ROOT,
          coverProposal.tripId,
          coverProposal.fileName,
        ),
      );
    }

    const tripPhoto = this.parseTripPhotoUrl(url);
    if (tripPhoto) {
      return this.unlinkIfExists(
        join(TRIP_PHOTOS_ROOT, tripPhoto.tripId, tripPhoto.fileName),
      );
    }

    const diaryPhoto = this.parseDiaryPhotoUrl(url);
    if (diaryPhoto) {
      return this.unlinkIfExists(
        join(
          DIARY_PHOTOS_ROOT,
          diaryPhoto.tripId,
          diaryPhoto.entryId,
          diaryPhoto.fileName,
        ),
      );
    }

    return false;
  }

  /** Разобрать URL фото похода: `<prefix>/trips/<tripId>/<uuid>.webp`. */
  parseTripPhotoUrl(url: string): {
    tripId: string;
    fileName: string;
  } | null {
    const prefix = `${PHOTO_URL_PREFIX}/trips/`;
    if (!url.startsWith(prefix)) return null;

    const rest = url.slice(prefix.length).split('/');
    if (rest.length !== 2) return null;

    const [tripId, fileName] = rest as [string, string];
    if (!TRIP_ID_RE.test(tripId) || !FILE_NAME_RE.test(fileName)) return null;

    return { tripId, fileName };
  }

  /**
   * Разобрать URL фото дневника:
   * `<prefix>/diary/<tripId>/<entryId>/<photoId>.webp`.
   *
   * `photoId` отдаём рядом с именем файла: по нему сервер узнаёт строку
   * `trip_diary_photos`, когда разбирает текст записи при сохранении.
   */
  parseDiaryPhotoUrl(url: string): {
    tripId: string;
    entryId: string;
    fileName: string;
    photoId: string;
  } | null {
    const prefix = `${PHOTO_URL_PREFIX}/diary/`;
    if (!url.startsWith(prefix)) return null;

    const rest = url.slice(prefix.length).split('/');
    if (rest.length !== 3) return null;

    const [tripId, entryId, fileName] = rest as [string, string, string];
    if (
      !TRIP_ID_RE.test(tripId) ||
      !USER_ID_RE.test(entryId) ||
      !FILE_NAME_RE.test(fileName)
    ) {
      return null;
    }

    return {
      tripId,
      entryId,
      fileName,
      photoId: fileName.replace(/\.webp$/, ''),
    };
  }

  /** Принадлежит ли URL хранилищу фотографий (любого домена). */
  isPhotoUrl(url: string): boolean {
    return (
      this.parseTripPhotoUrl(url) !== null ||
      this.parseDiaryPhotoUrl(url) !== null ||
      this.parseAlmanacPhotoUrl(url) !== null ||
      this.parseCoverProposalUrl(url) !== null ||
      this.parseGeoPhotoUrl(url) !== null
    );
  }

  /**
   * Разобрать URL фото воспоминания:
   * `<prefix>/almanac/<tripId>/<entryId>/<photoId>.webp`.
   *
   * `photoId` нужен, чтобы ответить на повтор идемпотентно и не плодить
   * строки: имя файла и есть клиентский id.
   */
  parseAlmanacPhotoUrl(url: string): {
    tripId: string;
    entryId: string;
    fileName: string;
    photoId: string;
  } | null {
    const prefix = `${PHOTO_URL_PREFIX}/almanac/`;
    if (!url.startsWith(prefix)) return null;

    const rest = url.slice(prefix.length).split('/');
    if (rest.length !== 3) return null;

    const [tripId, entryId, fileName] = rest as [string, string, string];
    if (
      !TRIP_ID_RE.test(tripId) ||
      !USER_ID_RE.test(entryId) ||
      !FILE_NAME_RE.test(fileName)
    ) {
      return null;
    }

    return {
      tripId,
      entryId,
      fileName,
      photoId: fileName.replace(/\.webp$/, ''),
    };
  }

  /**
   * Разобрать URL предложения обложки:
   * `<prefix>/covers/<tripId>/<proposalId>.webp`.
   */
  parseCoverProposalUrl(url: string): {
    tripId: string;
    fileName: string;
    proposalId: string;
  } | null {
    const prefix = `${PHOTO_URL_PREFIX}/covers/`;
    if (!url.startsWith(prefix)) return null;

    const rest = url.slice(prefix.length).split('/');
    if (rest.length !== 2) return null;

    const [tripId, fileName] = rest as [string, string];
    if (!TRIP_ID_RE.test(tripId) || !FILE_NAME_RE.test(fileName)) return null;

    return {
      tripId,
      fileName,
      proposalId: fileName.replace(/\.webp$/, ''),
    };
  }

  // ─── GPX треков похода (12.12.2026) ───

  /**
   * Сохранить GPX трека: `<uploads>/tracks/<tripId>/<trackId>.gpx`.
   *
   * Имя файла — id трека, а не случайный UUID: строке в базе соответствует
   * ровно один файл, поэтому поле в схеме не нужно. Повторная запись
   * перезаписывает файл — это и есть «перечитали трек из nakarte».
   */
  async saveTrackGpx(
    tripId: string,
    trackId: string,
    data: Buffer,
  ): Promise<{ filePath: string }> {
    if (!TRIP_ID_RE.test(tripId)) {
      throw new Error(`Некорректный id похода: ${tripId}`);
    }
    if (!TRACK_ID_RE.test(trackId)) {
      throw new Error(`Некорректный id трека: ${trackId}`);
    }

    const dir = join(TRACKS_ROOT, tripId);
    await mkdir(dir, { recursive: true });

    const filePath = join(dir, `${trackId}.gpx`);
    await writeFile(filePath, data);

    return { filePath };
  }

  /**
   * Прочитать GPX трека. `null` — файла нет (старая строка или том
   * пересоздали): карта тогда соберётся по запасному пути.
   */
  async readTrackGpx(tripId: string, trackId: string): Promise<Buffer | null> {
    if (!TRIP_ID_RE.test(tripId) || !TRACK_ID_RE.test(trackId)) return null;

    try {
      return await readFile(join(TRACKS_ROOT, tripId, `${trackId}.gpx`));
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw e;
    }
  }

  /** Удалить GPX трека: при удалении строки файл больше не нужен. */
  async deleteTrackGpx(tripId: string, trackId: string): Promise<boolean> {
    if (!TRIP_ID_RE.test(tripId) || !TRACK_ID_RE.test(trackId)) return false;

    return this.unlinkIfExists(join(TRACKS_ROOT, tripId, `${trackId}.gpx`));
  }

  /** Удалить файл, если он есть: `ENOENT` — не ошибка. */
  private async unlinkIfExists(filePath: string): Promise<boolean> {
    try {
      await unlink(filePath);
      return true;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return false;
      throw e;
    }
  }
}

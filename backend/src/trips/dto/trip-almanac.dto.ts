import { ApiProperty } from '@nestjs/swagger';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Length,
  Max,
  Min,
} from 'class-validator';

import { MAX_DIARY_BODY_LENGTH } from '../trip-diary.types';
import { MAX_TRIP_PHOTOS } from '../trip-photos.types';
import type { AlmanacPlacement } from '../entities/trip-almanac-entry.entity';
import type { TripAlmanacSnapshot } from '../entities/trip-almanac-snapshot.entity';
import type { Trip } from '../entities/trip.entity';
import type { AlmanacSnapshotItem } from '../trip-almanac-snapshot';
import { AlmanacPhotoDto } from './almanac-photo.dto';
import { CoverProposalDto } from './trip-cover.dto';
import type { TripCoverDto } from './trip-cover.dto';

/**
 * Альманах похода — общий текст из помеченных записей дневников
 * и воспоминаний участников (22.11.2026, переделан в секцию «Гостевой»).
 *
 * Заказчик: «Всё таки не будем создавать отдельную вкладку Альманах.
 * Сделаем это секцией в Гостевой»; «Участникам в альманахе можно выбирать
 * место вставки воспоминания — день похода (номер, не дата), до похода,
 * без указания дня»; «Формирует и редактирует альманах только админ похода
 * (организатор), ему доступна кнопочка „Удалить запись“».
 *
 * **Два вида строк в одной выдаче.** Запись дневника (`kind: 'diary'`)
 * попадает в альманах, когда автор оставил пометку «в альманах»; её день
 * считает экран по часовому поясу смотрящего, поэтому `placement` у неё
 * `null`. Воспоминание (`kind: 'memory'`) приносит место вставки с собой:
 * день выбрал автор при создании, и правка его не меняет.
 *
 * **Права — в ответе, а не в шаблоне.** `canManage` — «это организатор»,
 * `canWrite` — «участник похода»; флаги `canEdit`/`canDelete` у каждой
 * строки считает сервер. Экран не повторяет правила и не может разойтись
 * с API.
 *
 * **Фото у строк нет** (уточнение заказчика 06.12.2026): в Альманахе
 * остаётся одно итоговое фото — обложка `TripAlmanacDto.photoUrl`. Фото
 * записи живут только в личном Дневнике (`trip_diary_photos`) и в этот
 * ответ не попадают.
 */
export class AlmanacAuthorDto {
  @ApiProperty({ description: 'Id автора записи' })
  userId: string;

  @ApiProperty({ description: 'Имя автора на момент сборки' })
  displayName: string;

  @ApiProperty({ description: 'Аватарка автора', nullable: true })
  avatarUrl: string | null;
}

/** Одна строка альманаха: запись дневника или воспоминание участника. */
export class AlmanacEntryDto {
  @ApiProperty({ description: 'UUID строки (записи дневника или воспоминания)' })
  id: string;

  @ApiProperty({
    description: 'Откуда строка: запись дневника или воспоминание',
    enum: ['diary', 'memory'],
  })
  kind: 'diary' | 'memory';

  @ApiProperty({ description: 'Текст записи в markdown, как его написал автор' })
  body: string;

  @ApiProperty({ description: 'Когда запись написана (ISO)' })
  createdAt: string;

  @ApiProperty({ description: 'Когда воспоминание правили (ISO)', nullable: true })
  updatedAt: string | null;

  @ApiProperty({
    description:
      'Место вставки воспоминания; у записи дневника — null (день считает экран)',
    enum: ['before', 'day', 'after'],
    nullable: true,
  })
  placement: AlmanacPlacement | null;

  @ApiProperty({
    description: 'Номер дня похода у воспоминания, иначе null',
    nullable: true,
  })
  dayIndex: number | null;

  @ApiProperty({ description: 'Автор записи', type: () => AlmanacAuthorDto })
  author: AlmanacAuthorDto;

  /**
   * Фото воспоминания (12.12.2026), по `position`.
   *
   * Есть **только у `kind = 'memory'`**. У дневниковой строки фото остаются
   * личными (`trip_diary_photos`, решение 06.12.2026 для дневника
   * не отменялось), и поля у неё нет вовсе — не пустой массив, а отсутствие.
   */
  @ApiProperty({
    description: 'Фото воспоминания; у дневниковой строки поля нет',
    type: () => [AlmanacPhotoDto],
    required: false,
  })
  photos?: AlmanacPhotoDto[];

  @ApiProperty({ description: 'Можно ли править текст этому смотрящему' })
  canEdit: boolean;

  @ApiProperty({ description: 'Можно ли удалить строку этому смотрящему' })
  canDelete: boolean;
}

/**
 * Одна строка собранного снимка (12.12.2026).
 *
 * Это **копия** источника на момент сборки: правка участника снимок
 * не меняет, пока автор похода не пересоберёт альманах. У строки есть
 * дата и время, автор и текст; у воспоминания — ещё и фото-ссылки.
 */
export class AlmanacSnapshotItemDto {
  @ApiProperty({ description: 'Ключ строки в снимке: kind:sourceId' })
  id: string;

  @ApiProperty({
    description: 'Откуда строка: дневник, воспоминание или впечатление',
    enum: ['diary', 'memory', 'impression'],
  })
  kind: 'diary' | 'memory' | 'impression';

  @ApiProperty({ description: 'Id источника на момент сборки' })
  sourceId: string;

  @ApiProperty({ description: 'Текст строки в markdown, скопированный при сборке' })
  body: string;

  @ApiProperty({ description: 'Когда строка написана (ISO)' })
  occurredAt: string;

  @ApiProperty({ description: 'Автор строки на момент сборки', type: () => AlmanacAuthorDto })
  author: AlmanacAuthorDto;

  @ApiProperty({ description: 'Фото воспоминания; пустой список у остальных', type: () => [String] })
  photos: string[];

  static from(item: AlmanacSnapshotItem): AlmanacSnapshotItemDto {
    return {
      id: item.id,
      kind: item.kind,
      sourceId: item.sourceId,
      body: item.body,
      occurredAt: item.occurredAt,
      author: item.author,
      photos: item.photos,
    };
  }
}

/** Собранный снимок: когда и из чего собран. */
export class AlmanacSnapshotDto {
  @ApiProperty({ description: 'Когда автор похода собрал снимок (ISO)' })
  builtAt: string;

  @ApiProperty({
    description: 'Строки снимка по порядку: дневники и воспоминания по датам, впечатления в конце',
    type: () => [AlmanacSnapshotItemDto],
  })
  items: AlmanacSnapshotItemDto[];

  static from(row: TripAlmanacSnapshot): AlmanacSnapshotDto {
    return {
      builtAt: row.builtAt.toISOString(),
      items: (row.items ?? []).map((item) => AlmanacSnapshotItemDto.from(item)),
    };
  }
}

/** Альманах целиком: строки вперемешку, порядок расставляет экран. */
export class TripAlmanacDto {
  @ApiProperty({ description: 'Id похода', example: '679' })
  tripId: string;

  @ApiProperty({
    description: 'Когда поход завершён (ISO); у отменённого — null',
    nullable: true,
  })
  completedAt: string | null;

  @ApiProperty({
    description: 'Смотрящий — участник похода и может писать воспоминания',
  })
  canWrite: boolean;

  @ApiProperty({
    description: 'Смотрящий — организатор: правит альманах и удаляет строки',
  })
  canManage: boolean;

  /**
   * Фото похода — обложка Альманаха (06.12.2026). `null` — автор фото
   * не поставил, на экране заглушка. Меняет его только автор похода,
   * отдельными ручками `PUT/DELETE /trips/:id/photo`.
   */
  @ApiProperty({
    description: 'Фото похода (обложка альманаха) или null',
    nullable: true,
  })
  photoUrl: string | null;

  @ApiProperty({
    description: 'Строки альманаха: записи дневников и воспоминания',
    type: () => [AlmanacEntryDto],
  })
  entries: AlmanacEntryDto[];

  /**
   * Собранный снимок (12.12.2026, `almanac.md` §7).
   *
   * `null` — автор ещё не собирал. Гость видит **только** снимок: живые
   * строки и неодобренное ему не отдаются (решение 07.12.2026).
   */
  @ApiProperty({
    description: 'Собранный снимок альманаха или null',
    type: () => AlmanacSnapshotDto,
    nullable: true,
  })
  snapshot: AlmanacSnapshotDto | null;

  @ApiProperty({
    description: 'Смотрящий — автор похода и может собрать снимок',
  })
  canBuild: boolean;

  /**
   * Счётчик изображений смотрящего в этом походе (12.12.2026).
   *
   * UI не предлагает одиннадцатое: кнопка гаснет, а текст лимита виден.
   * Считаются дневник и воспоминания; предложения обложки — отдельно.
   */
  @ApiProperty({ description: 'Сколько изображений у смотрящего на поход' })
  photoCount: number;

  @ApiProperty({ description: 'Лимит изображений человека на поход' })
  photoLimit: number;

  @ApiProperty({ description: 'Смотрящий может предложить обложку' })
  canPropose: boolean;

  @ApiProperty({
    description: 'Предложения обложки; гостю — пустой список',
    type: () => [CoverProposalDto],
  })
  coverProposals: CoverProposalDto[];

  static from(
    trip: Trip,
    entries: AlmanacEntryDto[],
    rights: { canWrite: boolean; canManage: boolean },
    photos: { photoCount: number; cover: TripCoverDto },
    snapshot: TripAlmanacSnapshot | null = null,
  ): TripAlmanacDto {
    return {
      tripId: trip.id,
      completedAt: trip.completedAt
        ? trip.completedAt.toISOString()
        : null,
      canWrite: rights.canWrite,
      canManage: rights.canManage,
      photoUrl: photos.cover.photoUrl,
      entries,
      snapshot: snapshot ? AlmanacSnapshotDto.from(snapshot) : null,
      canBuild: rights.canManage,
      photoCount: photos.photoCount,
      photoLimit: MAX_TRIP_PHOTOS,
      canPropose: photos.cover.canPropose,
      coverProposals: photos.cover.proposals,
    };
  }
}

/**
 * Создание воспоминания.
 *
 * `dayIndex` обязателен только для `placement = 'day'`; проверка
 * согласованности стоит в сервисе, потому что зависит от значения
 * `placement` и даёт понятный текст ошибки, а не общий отказ валидации.
 */
export class CreateAlmanacEntryDto {
  @ApiProperty({
    description: 'Место вставки: до похода, конкретный день, самый конец',
    enum: ['before', 'day', 'after'],
  })
  @IsIn(['before', 'day', 'after'], {
    message: 'Место воспоминания — before, day или after',
  })
  placement: AlmanacPlacement;

  @ApiProperty({
    description: 'Номер дня похода (1…), нужен при placement = day',
    required: false,
  })
  @IsOptional()
  @IsInt({ message: 'Номер дня — целое число' })
  @Min(1, { message: 'Номер дня начинается с 1' })
  @Max(366, { message: 'Номер дня не больше 366' })
  dayIndex?: number;

  @ApiProperty({ description: 'Текст воспоминания в markdown' })
  @IsString({ message: 'Текст воспоминания — строка' })
  @Length(1, MAX_DIARY_BODY_LENGTH, {
    message: `Текст воспоминания — от 1 до ${MAX_DIARY_BODY_LENGTH} символов`,
  })
  body: string;
}

/**
 * Правка воспоминания: только текст.
 *
 * Место вставки не принимается намеренно — «положение её после
 * редактирования не изменяется» (решение заказчика). Присланные
 * `placement`/`dayIndex` сервер просто не читает.
 */
export class UpdateAlmanacEntryDto {
  @ApiProperty({ description: 'Новый текст воспоминания в markdown' })
  @IsString({ message: 'Текст воспоминания — строка' })
  @Length(1, MAX_DIARY_BODY_LENGTH, {
    message: `Текст воспоминания — от 1 до ${MAX_DIARY_BODY_LENGTH} символов`,
  })
  body: string;
}

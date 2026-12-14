import { ApiProperty } from '@nestjs/swagger';
import {
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';

import {
  TRACK_DESCRIPTION_MAX,
  TRACK_MOVEMENT_TYPES,
  TRACK_NAME_MAX,
  TRACK_PHASES,
  TRACK_URL_MAX,
  type TrackMovementType,
  type TrackPhase,
} from '../trip-tracks.types';

/**
 * DTO треков похода (12.12.2026).
 *
 * Ответ — секция целиком (`TripTracksDto`), а не отдельная строка: трек
 * добавляется, одобряется и удаляется, и после каждого действия экран
 * должен показать согласованный список, права и карту. Собирать это
 * из двух источников значило бы однажды показать «ждёт решения» рядом
 * с уже одобренным треком.
 */

/** Кто добавил трек. */
export class TripTrackAuthorDto {
  @ApiProperty({ description: 'Id автора трека' })
  userId: string;

  @ApiProperty({ description: 'Имя автора' })
  displayName: string;

  @ApiProperty({ description: 'Аватарка автора', nullable: true })
  avatarUrl: string | null;
}

/** Один трек похода. */
export class TripTrackDto {
  @ApiProperty({ description: 'Id трека' })
  id: string;

  @ApiProperty({ description: 'Имя трека, как его назвал автор' })
  name: string;

  @ApiProperty({ description: 'Ссылка на карту nakarte.me' })
  nakarteUrl: string;

  @ApiProperty({
    description: 'Способ перемещения; null — ещё не выбран',
    nullable: true,
    enum: TRACK_MOVEMENT_TYPES,
  })
  movementType: TrackMovementType | null;

  @ApiProperty({
    description: 'Объекты на треке, токенами [[object:N]]; null — пусто',
    nullable: true,
  })
  description: string | null;

  @ApiProperty({ description: 'Кто добавил', type: () => TripTrackAuthorDto })
  author: TripTrackAuthorDto;

  @ApiProperty({ description: 'Когда трек добавили' })
  createdAt: string;

  @ApiProperty({
    description: 'Когда автор похода принял трек; null — на рассмотрении',
    nullable: true,
  })
  approvedAt: string | null;

  @ApiProperty({
    description: 'Кто принял; null — ещё не принят',
    nullable: true,
  })
  approvedBy: string | null;

  @ApiProperty({
    description: 'Смотрящий — автор похода: принимает, ставит способ, удаляет',
  })
  canManage: boolean;

  /**
   * Может ли смотрящий указать объекты на треке (12.12.2026).
   *
   * Да — автору трека и автору похода: тот, кто прошёл часть маршрута,
   * знает её объекты. Это отдельный флаг, а не `canManage`: способ
   * перемещения по-прежнему ставит только автор похода.
   */
  @ApiProperty({
    description: 'Смотрящий может указать объекты на треке',
  })
  canEdit: boolean;

  /**
   * Геометрия сохранена у нас (12.12.2026).
   *
   * `true` — можно скачать GPX; карта по таким трекам строится из наших
   * файлов, и имена слоёв в nakarte будут наши.
   */
  @ApiProperty({ description: 'GPX трека сохранён и доступен для скачивания' })
  hasGpx: boolean;
}

/** Секция «Треки»: права смотрящего, карта и список. */
export class TripTracksDto {
  @ApiProperty({ description: 'Id похода' })
  tripId: string;

  /**
   * Фаза секции (14.12.2026): у незавершённого похода — `planned`,
   * у завершённого — `result`. Один и тот же экран показывает ту,
   * которую вернул сервер.
   */
  @ApiProperty({
    description: 'Фаза треков: planned — до похода, result — после',
    enum: TRACK_PHASES,
  })
  phase: TrackPhase;

  @ApiProperty({ description: 'Смотрящий может добавить трек' })
  canAdd: boolean;

  /**
   * Подпись «как скачать трек» (14.12.2026): её видят только участники
   * планируемого похода. Скачать GPX при этом может и гость.
   */
  @ApiProperty({
    description: 'Показать участнику подпись, как скачать планируемый трек',
  })
  showDownloadHint: boolean;

  @ApiProperty({ description: 'Смотрящий — автор похода: одобряет и удаляет' })
  canManage: boolean;

  @ApiProperty({
    description: 'Ссылка nakarte с одобренными треками; null — треков нет',
    nullable: true,
  })
  mapUrl: string | null;

  @ApiProperty({ description: 'Треки, видимые смотрящему', type: () => [TripTrackDto] })
  tracks: TripTrackDto[];
}

/** Новая строка: имя и ссылка. Всё остальное ставит автор похода позже. */
export class CreateTripTrackDto {
  @ApiProperty({ description: 'Имя трека' })
  @IsString({ message: 'Имя трека — строка' })
  @MaxLength(TRACK_NAME_MAX, {
    message: `Имя трека — не длиннее ${TRACK_NAME_MAX} символов`,
  })
  name: string;

  @ApiProperty({ description: 'Ссылка на nakarte.me' })
  @IsString({ message: 'Ссылка на трек — строка' })
  @MaxLength(TRACK_URL_MAX, {
    message: `Ссылка на трек — не длиннее ${TRACK_URL_MAX} символов`,
  })
  nakarteUrl: string;
}

/**
 * Правка трека: объекты на треке и способ перемещения.
 *
 * `description` шлёт автор трека или автор похода — это только токены
 * объектов, без свободного текста. `movementType` — только автор похода;
 * сервис отвечает `403`, если его пришлёт кто-то другой.
 *
 * Поля необязательны, и `null` — законное значение: «убрать объекты» или
 * «способ ещё не выбран». Поэтому проверка на `null` в сервисе смотрит
 * на наличие ключа, а не на истинность: `"description": null` — это
 * осознанное действие.
 */
export class UpdateTripTrackDto {
  @ApiProperty({
    description: 'Объекты на треке токенами [[object:N]]; null — убрать',
    nullable: true,
    required: false,
  })
  @IsOptional()
  @IsString({ message: 'Объекты — строка' })
  @MaxLength(TRACK_DESCRIPTION_MAX, {
    message: `Объекты — не длиннее ${TRACK_DESCRIPTION_MAX} символов`,
  })
  description?: string | null;

  @ApiProperty({
    description: 'Способ перемещения; null — не выбран',
    nullable: true,
    required: false,
    enum: TRACK_MOVEMENT_TYPES,
  })
  @IsOptional()
  @IsIn(TRACK_MOVEMENT_TYPES, {
    message:
      'Способ перемещения — пешком, сплав, велосипед, лыжи, внедорожник или другое',
  })
  movementType?: TrackMovementType | null;
}

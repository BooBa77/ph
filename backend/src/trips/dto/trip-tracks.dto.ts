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
  TRACK_URL_MAX,
  type TrackMovementType,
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
    description: 'Описание от автора похода; null — ещё не написано',
    nullable: true,
  })
  description: string | null;

  @ApiProperty({ description: 'Кто добавил', type: () => TripTrackAuthorDto })
  author: TripTrackAuthorDto;

  @ApiProperty({ description: 'Когда трек добавили' })
  createdAt: string;

  @ApiProperty({
    description: 'Когда автор похода оставил трек; null — ждёт решения',
    nullable: true,
  })
  approvedAt: string | null;

  @ApiProperty({
    description: 'Кто одобрил; null — ещё не одобрен',
    nullable: true,
  })
  approvedBy: string | null;

  @ApiProperty({ description: 'Смотрящий — автор похода: правит и удаляет' })
  canManage: boolean;
}

/** Секция «Треки»: права смотрящего, карта и список. */
export class TripTracksDto {
  @ApiProperty({ description: 'Id похода' })
  tripId: string;

  @ApiProperty({ description: 'Смотрящий может добавить трек' })
  canAdd: boolean;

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
 * Правка трека автором похода: описание и способ перемещения.
 *
 * Поля необязательны, и `null` — законное значение: «убрать описание» или
 * «способ ещё не выбран». Поэтому проверка на `null` в сервисе смотрит
 * на наличие ключа, а не на истинность: `"description": null` — это
 * осознанное действие.
 */
export class UpdateTripTrackDto {
  @ApiProperty({
    description: 'Описание: текст с объектами; null — убрать',
    nullable: true,
    required: false,
  })
  @IsOptional()
  @IsString({ message: 'Описание — строка' })
  @MaxLength(TRACK_DESCRIPTION_MAX, {
    message: `Описание — не длиннее ${TRACK_DESCRIPTION_MAX} символов`,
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
    message: 'Способ перемещения — пешком, сплав, велосипед, лыжи, авто или другое',
  })
  movementType?: TrackMovementType | null;
}

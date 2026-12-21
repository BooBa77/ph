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
} from '../../trips/trip-tracks.types';
import { RouteAuthorDto } from './route.dto';

/**
 * DTO GPS-треков маршрута (21.12.2026).
 *
 * Механика та же, что у треков похода: у маршрута несколько треков,
 * каждый приходит ссылкой nakarte или файлом GPX/KML/KMZ, геометрия
 * сохраняется в PostGIS, GPX — в нашем хранилище, а ссылка nakarte —
 * запасной путь к карте. В отличие от похода, у трека маршрута нет
 * фазы, приёмки и согласований: статуса у маршрута нет, всё сразу
 * публично. Менять треки может только автор маршрута.
 */

/** Один GPS-трек маршрута. */
export class RouteTrackDto {
  @ApiProperty({ description: 'Id трека' })
  id: string;

  @ApiProperty({ description: 'Имя трека, как его назвал автор' })
  name: string;

  @ApiProperty({
    description: 'Ссылка на карту nakarte.me; пустая строка — трек из файла',
  })
  nakarteUrl: string;

  @ApiProperty({
    description: 'Способ перемещения именно этого трека; null — не выбран',
    nullable: true,
    enum: TRACK_MOVEMENT_TYPES,
  })
  movementType: TrackMovementType | null;

  @ApiProperty({
    description: 'Объекты на треке, токенами [[object:N]]; null — пусто',
    nullable: true,
  })
  description: string | null;

  @ApiProperty({ description: 'Кто добавил трек', type: () => RouteAuthorDto })
  author: RouteAuthorDto;

  @ApiProperty({ description: 'Когда трек добавили' })
  createdAt: string;

  @ApiProperty({ description: 'Смотрящий — автор маршрута: правит и удаляет' })
  canManage: boolean;

  @ApiProperty({ description: 'GPX трека сохранён и доступен для скачивания' })
  hasGpx: boolean;
}

/** Секция «Треки маршрута»: права смотрящего, карта и список. */
export class RouteTracksDto {
  @ApiProperty({ description: 'Id маршрута' })
  routeId: string;

  @ApiProperty({ description: 'Смотрящий может добавить трек (автор маршрута)' })
  canAdd: boolean;

  @ApiProperty({ description: 'Смотрящий — автор маршрута: правит и удаляет' })
  canManage: boolean;

  @ApiProperty({
    description:
      'Ссылка nakarte с треками маршрута; null — треков нет',
    nullable: true,
  })
  mapUrl: string | null;

  @ApiProperty({ description: 'Треки маршрута', type: [RouteTrackDto] })
  tracks: RouteTrackDto[];
}

/** Новый трек ссылкой: имя и ссылка nakarte.me. */
export class CreateRouteTrackDto {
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

  @ApiProperty({
    description: 'Способ перемещения этого трека; можно не указывать',
    enum: TRACK_MOVEMENT_TYPES,
    required: false,
  })
  @IsOptional()
  @IsIn(TRACK_MOVEMENT_TYPES, {
    message:
      'Способ перемещения — пешком, сплав, велосипед, лыжи, внедорожник или другое',
  })
  movementType?: TrackMovementType;
}

/**
 * Правка трека: имя, способ перемещения и объекты на треке.
 *
 * `null` — осознанное «убрать объекты» или «способ не выбран»; поэтому
 * сервис смотрит на наличие ключа, а не на значение. Ссылку и файл не
 * правим: человек, которому нужен другой трек, удаляет старый и
 * добавляет новый, а «тихо переписать чужую ссылку» — не то, что
 * просили.
 */
export class UpdateRouteTrackDto {
  @ApiProperty({
    description: 'Имя трека',
    required: false,
  })
  @IsOptional()
  @IsString({ message: 'Имя трека — строка' })
  @MaxLength(TRACK_NAME_MAX, {
    message: `Имя трека — не длиннее ${TRACK_NAME_MAX} символов`,
  })
  name?: string;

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
}

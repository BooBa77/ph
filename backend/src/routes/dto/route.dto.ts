import { ApiProperty } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayNotEmpty,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

import {
  TRACK_MOVEMENT_TYPES,
  type TrackMovementType,
} from '../../trips/trip-tracks.types';
import {
  ROUTE_DAYS_MAX,
  ROUTE_DESCRIPTION_MAX,
  ROUTE_LIST_SORTS,
  ROUTE_NAME_MAX,
  ROUTE_PACES,
  ROUTE_SEASONS,
  type RouteListSort,
  type RoutePace,
  type RouteSeason,
} from '../route.types';

/**
 * DTO «Маршрутов» (21.12.2026).
 *
 * Форма маршрута — одна на создание и правку: название, описание
 * с токенами `[[object:N]]`, несколько типов движения, число ходовых
 * дней, темп и сезон. Статуса и черновиков нет: маршрут сразу публичен,
 * поэтому `movementTypes` обязателен уже при создании — иначе фильтр
 * по типу движения не нашёл бы его ни при каком запросе.
 *
 * Ответ списка и одного маршрута — одна форма (`RouteDto`) с правами
 * смотрящего: клиенту не нужно собирать флаги из двух источников.
 */

/** Автор маршрута — тот же вид, что у трека похода. */
export class RouteAuthorDto {
  @ApiProperty({ description: 'Id автора маршрута' })
  id: string;

  @ApiProperty({ description: 'Имя автора' })
  displayName: string;

  @ApiProperty({ description: 'URL аватарки', nullable: true })
  avatarUrl: string | null;
}

/** Маршрут целиком или строкой списка: поля одни и те же. */
export class RouteDto {
  @ApiProperty({ description: 'Id маршрута' })
  id: string;

  @ApiProperty({
    description:
      'Id объекта-зеркала в справочнике: на него ссылается цель похода по маршруту',
  })
  objectId: string;

  @ApiProperty({ description: 'Название маршрута' })
  name: string;

  @ApiProperty({
    description: 'Описание: markdown с токенами объектов [[object:N]]',
  })
  description: string;

  @ApiProperty({ description: 'Число ходовых дней', example: 3 })
  daysCount: number;

  @ApiProperty({
    description: 'Темп движения',
    enum: ROUTE_PACES,
    example: 'average',
  })
  pace: RoutePace;

  @ApiProperty({
    description: 'Сезон прохождения',
    enum: ROUTE_SEASONS,
    example: 'summer',
  })
  season: RouteSeason;

  @ApiProperty({
    description: 'Флаг «с палатками»: ночёвки на маршруте в палатках',
    example: true,
  })
  hasTents: boolean;

  @ApiProperty({
    description: 'Типы движения маршрута: один или несколько',
    enum: TRACK_MOVEMENT_TYPES,
    isArray: true,
    example: ['walk', 'ski'],
  })
  movementTypes: TrackMovementType[];

  @ApiProperty({ description: 'Автор маршрута', type: () => RouteAuthorDto })
  author: RouteAuthorDto;

  @ApiProperty({
    description: 'Рейтинг — сумма голосов +1/-1; 0 — голосов нет',
    example: 3,
  })
  rating: number;

  @ApiProperty({
    description: 'Голос смотрящего: 1 — лайк, -1 — дизлайк, null — не голосовал',
    enum: [-1, 1],
    nullable: true,
  })
  myVote: 1 | -1 | null;

  @ApiProperty({ description: 'Сколько лайков у описания маршрута', example: 4 })
  likes: number;

  @ApiProperty({
    description: 'Сколько дизлайков у описания маршрута',
    example: 1,
  })
  dislikes: number;

  @ApiProperty({
    description:
      'Смотрящий может оценивать маршрут: автор свой маршрут не оценивает',
  })
  canVote: boolean;

  @ApiProperty({
    description:
      'Прохождений всего: проектные походы (каждое участие считается) и ручные отметки',
    example: 5,
  })
  visitsCount: number;

  @ApiProperty({
    description: 'Уникальных людей, прошедших маршрут',
    example: 3,
  })
  visitorsCount: number;

  @ApiProperty({ description: 'Сколько GPS-треков у маршрута', example: 2 })
  tracksCount: number;

  @ApiProperty({ description: 'Когда маршрут создан, ISO 8601' })
  createdAt: string;

  @ApiProperty({ description: 'Когда маршрут последний раз правили, ISO 8601' })
  updatedAt: string;

  @ApiProperty({ description: 'Смотрящий может править и удалять маршрут' })
  canEdit: boolean;

  @ApiProperty({
    description:
      'Смотрящий уже прошёл маршрут — проектом (going завершённого похода) или ручной отметкой',
  })
  viewerVisited: boolean;

  @ApiProperty({
    description: 'У смотрящего есть своя ручная отметка «Я ходил этот маршрут»',
  })
  viewerManual: boolean;

  @ApiProperty({
    description:
      'Смотрящему можно поставить ручную отметку: нет ни проектного, ни ручного прохождения',
  })
  canMarkVisited: boolean;
}

/** Ответ `GET /api/routes` — страница списка и общее число подходящих. */
export class RouteListDto {
  @ApiProperty({ description: 'Маршруты страницы', type: [RouteDto] })
  routes: RouteDto[];

  @ApiProperty({
    description: 'Сколько всего маршрутов подходит под фильтр',
    example: 12,
  })
  total: number;
}

/** Создание маршрута. Автор берётся из токена. */
export class CreateRouteDto {
  @ApiProperty({ description: 'Название маршрута', example: 'Трёхдневка на Витязь' })
  @IsString({ message: 'Название маршрута — строка' })
  @MaxLength(ROUTE_NAME_MAX, {
    message: `Название маршрута — не длиннее ${ROUTE_NAME_MAX} символов`,
  })
  name: string;

  @ApiProperty({
    description: 'Описание: markdown со ссылками на объекты [[object:N]]',
    example: 'Ночёвка у [[object:42]]',
    required: false,
  })
  @IsOptional()
  @IsString({ message: 'Описание маршрута — строка' })
  @MaxLength(ROUTE_DESCRIPTION_MAX, {
    message: `Описание маршрута — не длиннее ${ROUTE_DESCRIPTION_MAX} символов`,
  })
  description?: string;

  @ApiProperty({
    description: 'Типы движения: один или несколько из шести кодов',
    enum: TRACK_MOVEMENT_TYPES,
    isArray: true,
    example: ['walk'],
  })
  @IsArray({ message: 'Типы движения — список' })
  @ArrayNotEmpty({ message: 'Укажите хотя бы один тип движения' })
  @ArrayMaxSize(TRACK_MOVEMENT_TYPES.length, {
    message: `Типов движения не может быть больше ${TRACK_MOVEMENT_TYPES.length}`,
  })
  @IsIn(TRACK_MOVEMENT_TYPES, {
    each: true,
    message: 'Тип движения — пешком, сплав, велосипед, лыжи, внедорожник или другое',
  })
  movementTypes: TrackMovementType[];

  @ApiProperty({ description: 'Число ходовых дней', example: 3 })
  @Type(() => Number)
  @IsInt({ message: 'Число ходовых дней — целое число' })
  @Min(1, { message: 'Число ходовых дней — от 1' })
  @Max(ROUTE_DAYS_MAX, { message: `Число ходовых дней — не больше ${ROUTE_DAYS_MAX}` })
  daysCount: number;

  @ApiProperty({
    description: 'Темп движения',
    enum: ROUTE_PACES,
    example: 'average',
  })
  @IsIn(ROUTE_PACES, {
    message: 'Темп — ниже среднего, средний или выше среднего',
  })
  pace: RoutePace;

  @ApiProperty({
    description: 'Сезон прохождения',
    enum: ROUTE_SEASONS,
    example: 'summer',
  })
  @IsIn(ROUTE_SEASONS, {
    message: 'Сезон — лето, зима или круглогодично',
  })
  season: RouteSeason;

  @ApiProperty({
    description: 'Флаг «с палатками»: ночёвки на маршруте в палатках',
    required: false,
  })
  @IsOptional()
  @IsBoolean({ message: 'Флаг «с палатками» должен быть true или false' })
  hasTents?: boolean;
}

/**
 * Правка маршрута.
 *
 * Присланные поля перезаписываются, отсутствующие не трогаются.
 * `movementTypes` — замена целиком: типы хранятся строками без своего id,
 * поэтому присланный список снимается и вставляется заново.
 */
export class UpdateRouteDto {
  @ApiProperty({
    description: 'Название маршрута',
    required: false,
  })
  @IsOptional()
  @IsString({ message: 'Название маршрута — строка' })
  @MaxLength(ROUTE_NAME_MAX, {
    message: `Название маршрута — не длиннее ${ROUTE_NAME_MAX} символов`,
  })
  name?: string;

  @ApiProperty({
    description: 'Описание: markdown со ссылками на объекты [[object:N]]',
    required: false,
  })
  @IsOptional()
  @IsString({ message: 'Описание маршрута — строка' })
  @MaxLength(ROUTE_DESCRIPTION_MAX, {
    message: `Описание маршрута — не длиннее ${ROUTE_DESCRIPTION_MAX} символов`,
  })
  description?: string;

  @ApiProperty({
    description: 'Типы движения: присланный список заменяет прежний целиком',
    enum: TRACK_MOVEMENT_TYPES,
    isArray: true,
    required: false,
  })
  @IsOptional()
  @IsArray({ message: 'Типы движения — список' })
  @ArrayNotEmpty({ message: 'Укажите хотя бы один тип движения' })
  @ArrayMaxSize(TRACK_MOVEMENT_TYPES.length, {
    message: `Типов движения не может быть больше ${TRACK_MOVEMENT_TYPES.length}`,
  })
  @IsIn(TRACK_MOVEMENT_TYPES, {
    each: true,
    message: 'Тип движения — пешком, сплав, велосипед, лыжи, внедорожник или другое',
  })
  movementTypes?: TrackMovementType[];

  @ApiProperty({ description: 'Число ходовых дней', required: false })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'Число ходовых дней — целое число' })
  @Min(1, { message: 'Число ходовых дней — от 1' })
  @Max(ROUTE_DAYS_MAX, { message: `Число ходовых дней — не больше ${ROUTE_DAYS_MAX}` })
  daysCount?: number;

  @ApiProperty({
    description: 'Темп движения',
    enum: ROUTE_PACES,
    required: false,
  })
  @IsOptional()
  @IsIn(ROUTE_PACES, {
    message: 'Темп — ниже среднего, средний или выше среднего',
  })
  pace?: RoutePace;

  @ApiProperty({
    description: 'Сезон прохождения',
    enum: ROUTE_SEASONS,
    required: false,
  })
  @IsOptional()
  @IsIn(ROUTE_SEASONS, {
    message: 'Сезон — лето, зима или круглогодично',
  })
  season?: RouteSeason;

  @ApiProperty({
    description: 'Флаг «с палатками»: ночёвки на маршруте в палатках',
    required: false,
  })
  @IsOptional()
  @IsBoolean({ message: 'Флаг «с палатками» должен быть true или false' })
  hasTents?: boolean;
}

/**
 * Многозначный параметр строки запроса: `?movementType=walk&movementType=ski`.
 *
 * Одиночный параметр приезжает строкой — приводим к массиву всегда,
 * чтобы фильтр с одним значением работал без отдельной ветки.
 */
const queryArray = () =>
  Transform(({ value }) => {
    if (value === undefined) return undefined;
    return Array.isArray(value) ? value : [value];
  });

/**
 * Фильтры и порядок списка маршрутов.
 *
 * Все необязательны: без параметров — все маршруты, сначала с лучшим
 * рейтингом. `visitedBy` — люди, прошедшие маршрут: походом или ручной
 * отметкой. Приватный поход в этом фильтре учитывается только тому, кому
 * он виден (как «Бывалые туристы» у объектов).
 */
export class RouteListQueryDto {
  @ApiProperty({
    description:
      'Тип движения: повторяемый параметр, маршруту достаточно любого из выбранных',
    enum: TRACK_MOVEMENT_TYPES,
    isArray: true,
    required: false,
  })
  @IsOptional()
  @queryArray()
  @IsArray({ message: 'Тип движения должен быть списком' })
  @ArrayMaxSize(TRACK_MOVEMENT_TYPES.length, {
    message: `Типов движения не может быть больше ${TRACK_MOVEMENT_TYPES.length}`,
  })
  @IsIn(TRACK_MOVEMENT_TYPES, {
    each: true,
    message: 'Тип движения — пешком, сплав, велосипед, лыжи, внедорожник или другое',
  })
  movementType?: TrackMovementType[];

  @ApiProperty({
    description: 'Минимум ходовых дней (включительно)',
    example: 2,
    required: false,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'Минимум дней — целое число' })
  @Min(1, { message: 'Минимум дней — от 1' })
  @Max(ROUTE_DAYS_MAX, { message: `Минимум дней — не больше ${ROUTE_DAYS_MAX}` })
  daysMin?: number;

  @ApiProperty({
    description: 'Максимум ходовых дней (включительно)',
    example: 5,
    required: false,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'Максимум дней — целое число' })
  @Min(1, { message: 'Максимум дней — от 1' })
  @Max(ROUTE_DAYS_MAX, { message: `Максимум дней — не больше ${ROUTE_DAYS_MAX}` })
  daysMax?: number;

  @ApiProperty({
    description: 'Темп движения: повторяемый параметр, значения по «ИЛИ»',
    enum: ROUTE_PACES,
    isArray: true,
    required: false,
  })
  @IsOptional()
  @queryArray()
  @IsArray({ message: 'Темп должен быть списком' })
  @ArrayMaxSize(ROUTE_PACES.length, {
    message: `Значений темпа не может быть больше ${ROUTE_PACES.length}`,
  })
  @IsIn(ROUTE_PACES, {
    each: true,
    message: 'Темп — ниже среднего, средний или выше среднего',
  })
  pace?: RoutePace[];

  @ApiProperty({
    description: 'Сезон: повторяемый параметр, значения по «ИЛИ»',
    enum: ROUTE_SEASONS,
    isArray: true,
    required: false,
  })
  @IsOptional()
  @queryArray()
  @IsArray({ message: 'Сезон должен быть списком' })
  @ArrayMaxSize(ROUTE_SEASONS.length, {
    message: `Значений сезона не может быть больше ${ROUTE_SEASONS.length}`,
  })
  @IsIn(ROUTE_SEASONS, {
    each: true,
    message: 'Сезон — лето, зима или круглогодично',
  })
  season?: RouteSeason[];

  @ApiProperty({
    description:
      'Маршруты, которые прошёл хотя бы один из этих людей (UUID, повторяемый параметр)',
    isArray: true,
    required: false,
  })
  @IsOptional()
  @queryArray()
  @IsArray({ message: 'Прошедшие должны быть списком' })
  @ArrayMaxSize(100, { message: 'Слишком много людей в фильтре' })
  @IsUUID('4', { each: true, message: 'Человек должен быть UUID пользователя' })
  visitedBy?: string[];

  @ApiProperty({
    description: 'Порядок: rating — по рейтингу (по умолчанию), visits — по посещаемости',
    enum: ROUTE_LIST_SORTS,
    required: false,
  })
  @IsOptional()
  @IsIn(ROUTE_LIST_SORTS, { message: 'Неизвестный порядок списка маршрутов' })
  sort?: RouteListSort;

  @ApiProperty({
    description: 'Сколько маршрутов вернуть',
    example: 20,
    default: 20,
    maximum: 50,
    required: false,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'Размер страницы должен быть целым числом' })
  @Min(1, { message: 'Размер страницы — от 1 до 50' })
  @Max(50, { message: 'Размер страницы — от 1 до 50' })
  limit?: number;

  @ApiProperty({
    description: 'Сколько маршрутов пропустить',
    example: 0,
    default: 0,
    required: false,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'Смещение должно быть целым числом' })
  @Min(0, { message: 'Смещение не может быть отрицательным' })
  offset?: number;
}

/** Голос за маршрут: лайк `+1` или дизлайк `−1`. */
export class SetRouteVoteDto {
  @ApiProperty({
    description: '1 — лайк, -1 — дизлайк',
    enum: [1, -1],
    example: 1,
  })
  @IsIn([1, -1], { message: 'Голос — 1 (лайк) или -1 (дизлайк)' })
  vote: 1 | -1;
}

/** Рейтинг после действия с голосом. */
export class RouteRatingDto {
  @ApiProperty({ description: 'Сумма голосов', example: 2 })
  rating: number;

  @ApiProperty({
    description: 'Голос смотрящего после действия',
    enum: [-1, 1],
    nullable: true,
  })
  myVote: 1 | -1 | null;

  @ApiProperty({ description: 'Сколько лайков у описания маршрута', example: 4 })
  likes: number;

  @ApiProperty({
    description: 'Сколько дизлайков у описания маршрута',
    example: 1,
  })
  dislikes: number;

  @ApiProperty({
    description:
      'Смотрящий может оценивать маршрут: автор свой маршрут не оценивает',
  })
  canVote: boolean;
}

/** Один человек, прошедший маршрут. */
export class RouteVisitorDto {
  @ApiProperty({ description: 'Id человека' })
  id: string;

  @ApiProperty({ description: 'Имя' })
  displayName: string;

  @ApiProperty({ description: 'URL аватарки', nullable: true })
  avatarUrl: string | null;

  @ApiProperty({
    description: 'Сколько раз человек прошёл маршрут (походы считаются все)',
    example: 2,
  })
  visitsCount: number;

  @ApiProperty({
    description: 'Источник: project — завершённый поход, manual — ручная отметка',
    enum: ['project', 'manual'],
  })
  source: 'project' | 'manual';

  @ApiProperty({
    description: 'Можно ли снять отметку: своя ручная строка',
  })
  canCancel: boolean;
}

/** Список прошедших маршрут и счётчики прохождений. */
export class RouteVisitsDto {
  @ApiProperty({
    description:
      'Видимые смотрящему люди: походы приватных походов не раскрываются',
    type: [RouteVisitorDto],
  })
  items: RouteVisitorDto[];

  @ApiProperty({
    description: 'Всего прохождений: проектные походы и ручные отметки',
    example: 5,
  })
  visitsTotal: number;

  @ApiProperty({ description: 'Уникальных людей, прошедших маршрут', example: 3 })
  visitorsTotal: number;

  @ApiProperty({ description: 'Смотрящий уже прошёл маршрут' })
  viewerVisited: boolean;

  @ApiProperty({ description: 'У смотрящего есть своя ручная отметка' })
  viewerManual: boolean;

  @ApiProperty({ description: 'Смотрящему можно поставить ручную отметку' })
  canMarkVisited: boolean;
}

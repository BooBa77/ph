import { ApiProperty } from '@nestjs/swagger';
import {
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';

import { CREATABLE_OBJECT_TYPES } from '../object-types';

/**
 * Уточнение координат картографом (05.12.2026).
 *
 * Ссылка nakarte.me с точкой в центре карты. Имя и тип объекта не
 * передаются: картограф уточняет место существующего объекта, а не
 * переименовывает его.
 */
export class RefineObjectCoordinatesDto {
  @ApiProperty({
    description: 'Ссылка nakarte.me с положением объекта',
    example: 'https://nakarte.me/#m=14/51.51881/103.63360&min=1/1/1/1&l=O',
  })
  @IsString({ message: 'Ссылка должна быть строкой' })
  @IsNotEmpty({ message: 'Вставьте ссылку nakarte.me' })
  @MaxLength(2000, { message: 'Ссылка слишком длинная' })
  nakarteUrl: string;
}

/**
 * Новый объект от исследователя (05.12.2026).
 *
 * `name` необязателен: если в ссылке есть одна путевая точка `nktp`
 * с подписью, имя можно взять из неё. Если подписи нет — имя обязательно,
 * и это проверит сервис (валидатор не умеет смотреть в ссылку).
 */
export class CreateObjectByResearcherDto {
  @ApiProperty({
    description: 'Название объекта. Пусто — взять подпись точки из ссылки',
    example: 'Пик Черского',
    required: false,
  })
  @IsOptional()
  @IsString({ message: 'Название должно быть строкой' })
  @MaxLength(200, { message: 'Название не длиннее 200 символов' })
  name?: string;

  @ApiProperty({
    description: 'Тип объекта',
    enum: CREATABLE_OBJECT_TYPES,
    example: 'вершина',
  })
  @IsString({ message: 'Тип должен быть строкой' })
  @IsIn(CREATABLE_OBJECT_TYPES, {
    message: `Тип: допустимо ${CREATABLE_OBJECT_TYPES.join(', ')}`,
  })
  type: string;

  @ApiProperty({
    description: 'ID района, внутри которого находится объект',
    example: '1665',
  })
  @IsString({ message: 'Район должен быть строкой с ID' })
  @Matches(/^\d+$/, { message: 'Район: нужен числовой ID объекта' })
  parentId: string;

  @ApiProperty({
    description: 'Ссылка nakarte.me с одной точкой',
    example:
      'https://nakarte.me/#m=14/51.51881/103.63360&nktp=51.51881/103.63360/Пик%20Черского',
  })
  @IsString({ message: 'Ссылка должна быть строкой' })
  @IsNotEmpty({ message: 'Вставьте ссылку nakarte.me' })
  @MaxLength(2000, { message: 'Ссылка слишком длинная' })
  nakarteUrl: string;
}

/**
 * Правка своего объекта автором (05.12.2026).
 *
 * Автор правит карточку целиком: имя, тип, район и (если объект стоит
 * не там) координаты ссылкой nakarte.me. Пустое тело — ошибка: «ничего
 * не менять» не должно выглядеть успешной правкой и писать событие
 * в историю. Хотя бы одно поле обязательно.
 *
 * `type` ограничен теми же точечными типами, что и создание: остальные
 * (река, хребет, район) одной точкой не описываются. `parentId` — только
 * район, проверка в сервисе: у района 28 строк, а валидатор в ссылку
 * не смотрит.
 */
export class UpdateObjectByAuthorDto {
  @ApiProperty({
    description: 'Название объекта',
    example: 'Пик Черского',
    required: false,
  })
  @IsOptional()
  @IsString({ message: 'Название должно быть строкой' })
  @MinLength(1, { message: 'Название не может быть пустым' })
  @MaxLength(200, { message: 'Название не длиннее 200 символов' })
  name?: string;

  @ApiProperty({
    description: 'Тип объекта',
    enum: CREATABLE_OBJECT_TYPES,
    example: 'вершина',
    required: false,
  })
  @IsOptional()
  @IsString({ message: 'Тип должен быть строкой' })
  @IsIn(CREATABLE_OBJECT_TYPES, {
    message: `Тип: допустимо ${CREATABLE_OBJECT_TYPES.join(', ')}`,
  })
  type?: string;

  @ApiProperty({
    description: 'ID района',
    example: '1665',
    required: false,
  })
  @IsOptional()
  @IsString({ message: 'Район должен быть строкой с ID' })
  @Matches(/^\d+$/, { message: 'Район: нужен числовой ID объекта' })
  parentId?: string;

  @ApiProperty({
    description:
      'Ссылка nakarte.me с новой точкой. Не передана — координаты не меняются',
    example: 'https://nakarte.me/#m=14/51.51881/103.63360',
    required: false,
  })
  @IsOptional()
  @IsString({ message: 'Ссылка должна быть строкой' })
  @IsNotEmpty({ message: 'Ссылка не может быть пустой' })
  @MaxLength(2000, { message: 'Ссылка слишком длинная' })
  nakarteUrl?: string;
}

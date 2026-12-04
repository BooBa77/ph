import { ApiProperty } from '@nestjs/swagger';
import {
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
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

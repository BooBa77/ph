import { ApiProperty } from '@nestjs/swagger';
import {
  IsBoolean,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Length,
} from 'class-validator';

import type { TripFilterValues } from '../trip-filter.types';

/**
 * Тело создания шаблона фильтра (28.11.2026).
 *
 * `values` — свободный объект: свойства фильтра растут, и расписывать
 * каждое в DTO значило бы менять контракт на каждое новое значение.
 * Разбор и проверки живут в `trip-filter.types.ts` (`normalizeFilterValues`),
 * там же русские тексты ошибок: непонятное значение — 400, а не «молча
 * сохранили не то».
 */
export class CreateTripFilterDto {
  @ApiProperty({ description: 'Имя шаблона', example: 'Следующие выходные' })
  @IsString({ message: 'Имя шаблона должно быть строкой' })
  @Length(1, 60, { message: 'Имя шаблона — от 1 до 60 символов' })
  name: string;

  @ApiProperty({
    description: 'Значения фильтра',
    type: Object,
    example: { dates: [{ kind: 'weekend' }] },
  })
  @IsObject({ message: 'Значения фильтра должны быть объектом' })
  values: Record<string, unknown>;

  @ApiProperty({
    description: 'Уведомлять о походах по этому фильтру (пока не работает)',
    required: false,
    default: false,
  })
  @IsOptional()
  @IsBoolean({ message: 'Флаг уведомлений должен быть true или false' })
  notify?: boolean;
}

/** Тело правки шаблона: любое подмножество полей. */
export class UpdateTripFilterDto {
  @ApiProperty({ required: false })
  @IsOptional()
  @IsString({ message: 'Имя шаблона должно быть строкой' })
  @Length(1, 60, { message: 'Имя шаблона — от 1 до 60 символов' })
  name?: string;

  @ApiProperty({ required: false, type: Object })
  @IsOptional()
  @IsObject({ message: 'Значения фильтра должны быть объектом' })
  values?: Record<string, unknown>;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsBoolean({ message: 'Флаг уведомлений должен быть true или false' })
  notify?: boolean;
}

/**
 * Тело сохранения текущего фильтра (30.11.2026).
 *
 * `values` — то, что применено к ленте; `baseFilterId` — шаблон-исходник
 * или `null`, если значения собраны без шаблона. Сервер проверяет, что
 * шаблон принадлежит этому человеку: ссылаться на чужой нельзя.
 */
export class UpdateTripFilterStateDto {
  @ApiProperty({
    description: 'Значения текущего фильтра',
    type: Object,
    example: { dates: [{ kind: 'weekend' }] },
  })
  @IsObject({ message: 'Значения фильтра должны быть объектом' })
  values: Record<string, unknown>;

  @ApiProperty({
    description: 'Шаблон, из которого пришли значения',
    required: false,
    nullable: true,
  })
  @IsOptional()
  @IsUUID('4', { message: 'Шаблон-исходник должен быть id' })
  baseFilterId?: string | null;

  @ApiProperty({ description: 'Уведомлять о походах по фильтру', required: false })
  @IsOptional()
  @IsBoolean({ message: 'Флаг уведомлений должен быть true или false' })
  notify?: boolean;
}

/** Человек в шаблоне фильтра: только то, что нужно чипсу. */
export interface TripFilterPersonDto {
  id: string;
  displayName: string;
  avatarUrl: string | null;
}

/** Шаблон фильтра в ответе API. */
export interface TripFilterDto {
  id: string;
  name: string;
  values: TripFilterValues;
  notify: boolean;
  /** Люди из `interestingUserIds`, с именами: в базе лежат только id. */
  interestingUsers: TripFilterPersonDto[];
  excludedUsers: TripFilterPersonDto[];
  createdAt: string;
  updatedAt: string;
}

/**
 * Текущий фильтр в ответе API (30.11.2026).
 *
 * Те же значения и люди, что у шаблона: после перезагрузки чипсы людей
 * должны показывать имена, а не «Человек». `baseFilterId` — шаблон,
 * из которого пришли значения (или `null`).
 */
export interface TripFilterStateDto {
  values: TripFilterValues;
  baseFilterId: string | null;
  notify: boolean;
  interestingUsers: TripFilterPersonDto[];
  excludedUsers: TripFilterPersonDto[];
  updatedAt: string;
}

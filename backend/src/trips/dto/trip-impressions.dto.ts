import { ApiProperty } from '@nestjs/swagger';
import { IsString, Length } from 'class-validator';

import { MAX_DIARY_BODY_LENGTH } from '../trip-diary.types';
import type { TripImpression } from '../entities/trip-impression.entity';

/**
 * «Впечатления» участника (12.12.2026, `almanac.md` §7).
 *
 * Заказчик 07.12.2026: «впечатления» — одно сообщение на участника, итоги
 * и благодарности. Поле ввода — на «Гостевой» под альманахом, подпись
 * «твои впечатления», форма — чат без вставки картинок.
 *
 * **В альманах попадает только снимок.** Впечатление, написанное после
 * сборки, живёт в своём поле до пересборки: автор похода решает, когда
 * оно станет частью общего текста. `inSnapshot` — честный ответ на вопрос
 * «моё впечатление уже в альманахе или ждёт пересборки».
 *
 * Отдельная секция, а не строка `entries`: человек пишет одно сообщение
 * за поход, и правит он его в том же поле, а не в списке воспоминаний.
 */
export class ImpressionDto {
  @ApiProperty({ description: 'Id впечатления' })
  id: string;

  @ApiProperty({ description: 'Текст впечатления в markdown' })
  body: string;

  @ApiProperty({ description: 'Когда написано (ISO)' })
  createdAt: string;

  @ApiProperty({ description: 'Когда правили (ISO)' })
  updatedAt: string;

  @ApiProperty({
    description: 'Впечатление вошло в собранный снимок альманаха',
  })
  inSnapshot: boolean;

  static from(row: TripImpression): ImpressionDto {
    return {
      id: row.id,
      body: row.body,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      inSnapshot: row.inSnapshot,
    };
  }
}

/** Секция «Впечатления»: моё сообщение и права смотрящего. */
export class TripImpressionsDto {
  @ApiProperty({ description: 'Id похода', example: '679' })
  tripId: string;

  @ApiProperty({
    description: 'Смотрящий — участник и может писать впечатления',
  })
  canWrite: boolean;

  @ApiProperty({
    description: 'Смотрящий — автор похода: собирает снимок',
  })
  canManage: boolean;

  @ApiProperty({
    description: 'Когда альманах собран последний раз (ISO) или null',
    nullable: true,
  })
  snapshotBuiltAt: string | null;

  @ApiProperty({
    description: 'Моё впечатление или null, если ещё не писал',
    type: () => ImpressionDto,
    nullable: true,
  })
  mine: ImpressionDto | null;
}

/**
 * Сохранить своё впечатление: одно поле, как в чате.
 *
 * Место в альманахе выбирает не человек, а автор похода пересборкой —
 * поэтому в теле только текст.
 */
export class SaveImpressionDto {
  @ApiProperty({ description: 'Текст впечатления в markdown' })
  @IsString({ message: 'Текст впечатления — строка' })
  @Length(1, MAX_DIARY_BODY_LENGTH, {
    message: `Текст впечатления — от 1 до ${MAX_DIARY_BODY_LENGTH} символов`,
  })
  body: string;
}

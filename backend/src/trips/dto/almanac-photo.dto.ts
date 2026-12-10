import { ApiProperty } from '@nestjs/swagger';

import type { TripAlmanacPhoto } from '../entities/trip-almanac-photo.entity';

/**
 * Фото воспоминания Альманаха в ответе (12.12.2026).
 *
 * Порядок задаёт `position`, а не текст: сетка под рассказом рисуется
 * по номерам слотов. `id` — клиентский UUID: по нему фронт узнаёт, какое
 * фото ответило на повтор, и умеет убрать нужное.
 */
export class AlmanacPhotoDto {
  @ApiProperty({ description: 'UUID фото, выданный устройством' })
  id: string;

  @ApiProperty({
    description: 'Публичный URL файла',
    example: '/api/uploads/photos/almanac/1674/…/….webp',
  })
  url: string;

  @ApiProperty({ description: 'Слот сетки 0…9' })
  position: number;

  static from(
    photo: Pick<TripAlmanacPhoto, 'id' | 'url' | 'position'>,
  ): AlmanacPhotoDto {
    return {
      id: photo.id,
      url: photo.url,
      position: photo.position,
    };
  }
}

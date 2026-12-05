import { ApiProperty } from '@nestjs/swagger';

import type { TripDiaryPhoto } from '../entities/trip-diary-photo.entity';

/**
 * Фото записи дневника в ответе сервера (06.12.2026).
 *
 * Отдаём ровно то, что нужно экрану: `id` (по нему удаляют и сопоставляют
 * с офлайн-очередью), `url` (готовый `/api/uploads/photos/...`) и `position`
 * (порядок в сетке). Размеров и метаданных нет: файл всегда квадрат
 * 400×400 WebP, а EXIF сервер не сохраняет.
 */
export class DiaryPhotoDto {
  @ApiProperty({ description: 'UUID фото, выданный устройством' })
  id: string;

  @ApiProperty({
    description: 'Публичный URL файла',
    example: '/api/uploads/photos/diary/1674/…/….webp',
  })
  url: string;

  @ApiProperty({ description: 'Слот 0…8, порядок в сетке', example: 0 })
  position: number;

  static from(
    photo: Pick<TripDiaryPhoto, 'id' | 'url' | 'position'>,
  ): DiaryPhotoDto {
    return {
      id: photo.id,
      url: photo.url,
      position: Number(photo.position),
    };
  }
}

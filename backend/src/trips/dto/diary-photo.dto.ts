import { ApiProperty } from '@nestjs/swagger';

import type { TripDiaryPhoto } from '../entities/trip-diary-photo.entity';

/**
 * Фото дневника в ответе сервера (06.12.2026, переработано 07.12.2026).
 *
 * Отдаём ровно то, что нужно экрану: `id` (по нему устройство понимает,
 * какое фото ответило на повтор) и `url` — готовый адрес файла, который
 * клиент вставляет в текст записи как `![alt](url)`. Порядка здесь нет:
 * порядок задаёт текст, а не сервер. Размеров и метаданных тоже нет:
 * файл всегда квадрат 400×400 WebP, EXIF сервер не сохраняет.
 */
export class DiaryPhotoDto {
  @ApiProperty({ description: 'UUID фото, выданный устройством' })
  id: string;

  @ApiProperty({
    description: 'Публичный URL файла',
    example: '/api/uploads/photos/diary/1674/…/….webp',
  })
  url: string;

  static from(photo: Pick<TripDiaryPhoto, 'id' | 'url'>): DiaryPhotoDto {
    return {
      id: photo.id,
      url: photo.url,
    };
  }
}

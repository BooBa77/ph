import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn } from 'class-validator';

import { GeoTrackInputDto } from './geo-track.dto';

/**
 * Поля multipart-формы развилки (25.12.2026, миграция 153).
 *
 * Развилка — не `geo_objects` и не `geo_types`, а запись `geo_track_forks`
 * на конкретном линейном треке. Геометрия точки приходит сгенерированным
 * KML (как у точки), описание и одно фото — из точки трека. `arms` —
 * ожидаемая итоговая степень узла: 3 = Y/У, 4 = X/Х, 5 = пятилучевая,
 * 6 = Ж. Пять лучей разрешены миграцией 154 (25.12.2026).
 */
export class GeoTrackForkInputDto extends GeoTrackInputDto {
  @ApiProperty({
    description: 'Количество лучей развилки: 3, 4, 5 или 6',
    enum: [3, 4, 5, 6],
  })
  @Type(() => Number)
  @IsIn([3, 4, 5, 6])
  arms!: 3 | 4 | 5 | 6;
}

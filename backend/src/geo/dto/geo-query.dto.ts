import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength } from 'class-validator';

/**
 * Параметры выборки гео-объектов по видимому окну карты.
 *
 * `bbox` — `minLon,minLat,maxLon,maxLat` (WGS 84), обязателен по смыслу:
 * без него сервис отвечает 400. `types` — коды типов через запятую:
 * отсутствие параметра — все типы, пустой `types=` — ни одного.
 * `skiSeason` ограничивает только тип «Лыжня» по `created_at`.
 * Формат выбран строкой, а не разбором в DTO, чтобы ошибка была понятной
 * русской фразой в одном месте.
 */
export class GeoQueryDto {
  @ApiPropertyOptional({
    description: 'Границы окна: minLon,minLat,maxLon,maxLat',
    example: '103.0,51.0,110.0,56.0',
  })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  bbox?: string;

  @ApiPropertyOptional({
    description: 'Коды типов через запятую; пусто — все типы',
    example: 'trail,hut',
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  types?: string;

  @ApiPropertyOptional({
    description: 'Id авторов через запятую; пусто — все авторы',
    example: '00000000-0000-4000-8000-000000000001',
  })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  authors?: string;

  @ApiPropertyOptional({
    description:
      'Сезон «Лыжни»: current — эта зима, previous — прошлая, all — без ограничения',
    example: 'current',
  })
  @IsOptional()
  @IsString()
  @MaxLength(16)
  skiSeason?: string;

  @ApiPropertyOptional({
    description: 'Экспорт KML: `1` — встроить фото точечных объектов',
  })
  @IsOptional()
  @IsString()
  @MaxLength(8)
  photos?: string;

  @ApiPropertyOptional({
    description: 'Послойный экспорт: формат `gpx` или `kml`',
  })
  @IsOptional()
  @IsString()
  @MaxLength(8)
  format?: string;
}

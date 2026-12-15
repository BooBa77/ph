import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength } from 'class-validator';

/**
 * Параметры выборки гео-объектов по видимому окну карты.
 *
 * `bbox` — `minLon,minLat,maxLon,maxLat` (WGS 84), обязателен по смыслу:
 * без него сервис отвечает 400. `types` — коды типов через запятую; не
 * передан или пуст — все типы. Формат выбран строкой, а не разбором в
 * DTO, чтобы ошибка была понятной русской фразой в одном месте.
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
}

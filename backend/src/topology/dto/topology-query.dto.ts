import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength } from 'class-validator';

/**
 * Параметры чтения графа топологии «Троп».
 *
 * `bbox` — необязательное окно карты: без него отдаётся весь граф.
 * `networks` — сети через запятую (`main`, `ski`): отсутствие параметра —
 * обе сети, пустой параметр — ни одной. `types` — коды типов рёбер:
 * отсутствие — все типы, пустой параметр — ни одного. Разбор строк, а не
 * массивов, чтобы ошибка была одной понятной русской фразой в сервисе.
 */
export class TopologyQueryDto {
  @ApiPropertyOptional({
    description: 'Границы окна: minLon,minLat,maxLon,maxLat',
    example: '103.0,51.0,110.0,56.0',
  })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  bbox?: string;

  @ApiPropertyOptional({
    description: 'Сети топологии через запятую: main, ski; пусто — ни одной',
    example: 'main,ski',
  })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  networks?: string;

  @ApiPropertyOptional({
    description: 'Коды типов рёбер через запятую; пусто — ни одного',
    example: 'trail,road',
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  types?: string;
}

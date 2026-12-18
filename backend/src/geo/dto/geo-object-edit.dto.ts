import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength } from 'class-validator';

/**
 * Поля правки карточки топографом (18.12.2026, шаг 6).
 *
 * Меняются только описание, тип и фото; геометрия не трогается. Отсутствие
 * поля значит «не менять», пустое описание очищает текст. `removePhoto`
 * приходит строкой, потому что форма — multipart: `1`/`true` снимает фото.
 */
export class GeoObjectEditDto {
  @ApiPropertyOptional({ description: 'Код типа того же вида геометрии' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  typeCode?: string;

  @ApiPropertyOptional({ description: 'Описание; пустая строка — очистить' })
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  description?: string;

  @ApiPropertyOptional({ description: 'Снять фото: 1/true' })
  @IsOptional()
  @IsString()
  @MaxLength(8)
  removePhoto?: string;
}

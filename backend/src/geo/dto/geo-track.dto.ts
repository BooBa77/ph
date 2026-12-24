import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';

/**
 * Поля multipart-формы трека (15.12.2026).
 *
 * Файл GPX и фото идут отдельными полями формы, поэтому в DTO только
 * текстовые поля. На создании обязателен тип (проверяет сервис), на правке
 * отсутствие поля значит «не менять». Названия в форме нет: его сервер
 * собирает сам по типу и времени создания (`<тип> YYYYMMDDHHmm`).
 * Поле `name` оставлено только для совместимости старых клиентов и
 * игнорируется: вручную имя больше не задаётся и не меняется.
 */
export class GeoTrackInputDto {
  @ApiPropertyOptional({ description: 'Устарело: игнорируется, имя даёт сервер' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  name?: string;

  @ApiPropertyOptional({ description: 'Код линейного типа из geo_types' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  typeCode?: string;

  @ApiPropertyOptional({ description: 'Описание' })
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  description?: string;

  @ApiPropertyOptional({ description: 'Ссылка nakarte.me с ключом трека' })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  nakarteUrl?: string;

  @ApiPropertyOptional({
    description: 'Id фото для удаления через запятую (при правке)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  removePhotoIds?: string;

  @ApiPropertyOptional({
    description:
      'Имя (или номер с нуля) фото из KMZ, которое прикрепить к треку; остальные не берутся',
  })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  kmzPhoto?: string;

  @ApiPropertyOptional({
    description:
      'Настоящий формат исходника, если геометрию разобрал браузер (KMZ присылает сгенерированный KML)',
  })
  @IsOptional()
  @IsIn(['gpx', 'kml', 'kmz'])
  sourceFormat?: 'gpx' | 'kml' | 'kmz';

  @ApiPropertyOptional({
    description:
      'Id линейного трека, из которого опубликована точка (новая форма трека)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(18)
  trackId?: string;
}

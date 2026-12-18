import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsOptional, IsString, MaxLength } from 'class-validator';

/**
 * Текст сообщения чата трека (15.12.2026).
 *
 * Чат упрощённый: только текст, без вложений и инструментов. Пустоту и
 * длиннее 2000 символов проверяет сервис, чтобы ошибка была русской и
 * одинаковой для API и формы.
 */
export class GeoMessageInputDto {
  @ApiPropertyOptional({ description: 'Текст сообщения чата трека' })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  body?: string;

  /**
   * Флаг <!> (18.12.2026): сообщение о несоответствии. Топографам
   * недоступен; сервер сам ставит маркер <!> в начало сохранённого текста,
   * поэтому снять его из следующего сообщения нельзя.
   */
  @ApiPropertyOptional({ description: 'Отметить сообщение флагом <!>' })
  @IsOptional()
  @IsBoolean()
  flagged?: boolean;
}

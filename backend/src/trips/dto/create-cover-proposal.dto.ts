import { ApiProperty } from '@nestjs/swagger';
import { IsOptional, IsUUID } from 'class-validator';

/**
 * Тело предложения обложки (12.12.2026).
 *
 * Кроме файла `file`, клиент присылает `id` — UUID, выданный устройством.
 * Он нужен для идемпотентности: повторная отправка того же фото (обрыв
 * связи, двойной клик) не создаёт второе предложение. Поле необязательно:
 * старый клиент или ручной запрос без id получат серверный UUID.
 */
export class CreateCoverProposalDto {
  @ApiProperty({
    description: 'UUID предложения с устройства; без него выдаст сервер',
    required: false,
  })
  @IsOptional()
  @IsUUID('4', { message: 'Id предложения — UUID' })
  id?: string;
}

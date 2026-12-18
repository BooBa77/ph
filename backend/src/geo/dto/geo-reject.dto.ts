import { ApiProperty } from '@nestjs/swagger';
import { IsIn } from 'class-validator';

/**
 * Ответ топографа при отклонении объекта (18.12.2026, шаг 6).
 *
 * Вопрос один: «Причина отклонения не грубая, автор адекватный или
 * конченый?». `adequate` — автору ничего, `scoundrel` — один дизлайк.
 * Ответ обязателен: молчаливое отклонение не должно скрыто менять счётчик.
 */
export class GeoRejectDto {
  @ApiProperty({
    description: 'Ответ о причине отклонения',
    enum: ['adequate', 'scoundrel'],
  })
  @IsIn(['adequate', 'scoundrel'], {
    message: 'Ответьте: автор адекватный или конченый',
  })
  verdict!: 'adequate' | 'scoundrel';
}

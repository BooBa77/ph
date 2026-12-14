import { ApiProperty } from '@nestjs/swagger';

import type { DishTemplateCode } from '../meal.types';
import { DishDto } from './meal.dto';

/**
 * Системная группа в публичном разделе чужого профиля.
 *
 * Отдаются **только** системные группы автора и только непустые: личные
 * группы — это внутренняя раскладка книги, и постороннему она не нужна.
 * Форма группы повторяет `DishGroupDto`, но без `dishCount` и `sortOrder`:
 * здесь число рецептов видно по массиву, а порядок задан порядком списка.
 */
export class PublicDishGroupDto {
  @ApiProperty({ description: 'Id группы', example: 12 })
  id: number;

  @ApiProperty({ description: 'Название группы', example: 'Каши' })
  name: string;

  @ApiProperty({
    description: 'Код системной группы',
    enum: ['porridge', 'soup', 'salad', 'drink', 'other'],
    example: 'porridge',
  })
  templateCode: DishTemplateCode;

  @ApiProperty({ description: 'Системная группа — всегда true', example: true })
  isSystem: boolean;

  @ApiProperty({ description: 'Опубликованные блюда группы', type: [DishDto] })
  dishes: DishDto[];
}

/** Ответ `GET /api/users/:id/dishes`. */
export class UserPublicDishesDto {
  @ApiProperty({
    description: 'Непустые системные группы автора в порядке системы',
    type: [PublicDishGroupDto],
  })
  groups: PublicDishGroupDto[];
}

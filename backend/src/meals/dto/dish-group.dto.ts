import { ApiProperty } from '@nestjs/swagger';
import { IsIn, IsString, MaxLength } from 'class-validator';

import type { DishTemplateCode } from '../meal.types';

/**
 * Группа кулинарной книги в ответах API.
 *
 * `templateCode` заполнен только у системной группы: по нему фронт
 * понимает, можно ли в группу публиковать блюдо, и куда вести перенос
 * при удалении личной группы. `isSystem` — то же самое, но явно: фронту
 * не нужно знать соглашение «код не NULL = системная».
 *
 * `dishCount` считается на чтении: у каждой группы в списке должно быть
 * число рецептов, иначе фронт делал бы по запросу на группу.
 */
export class DishGroupDto {
  @ApiProperty({ description: 'Id группы', example: 12 })
  id: number;

  @ApiProperty({ description: 'Название группы', example: 'Каши' })
  name: string;

  @ApiProperty({
    description: 'Системная группа: имя и порядок заданы, менять нельзя',
    example: true,
  })
  isSystem: boolean;

  @ApiProperty({
    description:
      'Код системной группы. null — личная группа, публиковать в неё нельзя',
    enum: ['porridge', 'soup', 'salad', 'drink', 'other', null],
    nullable: true,
    example: 'porridge',
  })
  templateCode: DishTemplateCode | null;

  @ApiProperty({ description: 'Порядок: системные 0..3, затем личные, «Прочее» последним', example: 0 })
  sortOrder: number;

  @ApiProperty({ description: 'Сколько блюд в группе', example: 4 })
  dishCount: number;

  static from(
    row: {
      id: number;
      name: string;
      templateCode: DishTemplateCode | null;
      sortOrder: number;
      isSystem: boolean;
      dishCount?: number | string;
    },
    dishCount?: number,
  ): DishGroupDto {
    return {
      id: Number(row.id),
      name: row.name,
      isSystem: Boolean(row.isSystem),
      templateCode: row.templateCode,
      sortOrder: Number(row.sortOrder),
      dishCount:
        dishCount ??
        (row.dishCount === undefined ? 0 : Number(row.dishCount)),
    };
  }
}

/** Ответ `GET /api/dish-groups` (он же у создания, правки и перестановки). */
export class DishGroupListDto {
  @ApiProperty({ description: 'Группы книги в порядке отображения', type: [DishGroupDto] })
  groups: DishGroupDto[];

  @ApiProperty({
    description: 'Группа «Прочее»: по умолчанию и приёмник при удалении личной',
    example: 16,
  })
  defaultGroupId: number;
}

/** Тело `POST /api/dish-groups`. */
export class CreateDishGroupDto {
  @ApiProperty({
    description: 'Название личной группы. Уникально у владельца без учёта регистра',
    example: 'Супы-полуфабрикаты',
    maxLength: 100,
  })
  @IsString({ message: 'Название должно быть строкой' })
  @MaxLength(100, { message: 'Название группы не должно превышать 100 символов' })
  name: string;
}

/** Тело `PATCH /api/dish-groups/:id`. */
export class UpdateDishGroupDto {
  @ApiProperty({
    description: 'Новое название личной группы',
    example: 'Быстрые супы',
    maxLength: 100,
  })
  @IsString({ message: 'Название должно быть строкой' })
  @MaxLength(100, { message: 'Название группы не должно превышать 100 символов' })
  name: string;
}

/** Тело `PATCH /api/dish-groups/:id/move`. */
export class MoveDishGroupDto {
  @ApiProperty({
    description: 'Куда переставить личную группу',
    enum: ['up', 'down'],
    example: 'up',
  })
  @IsIn(['up', 'down'], { message: 'Направление: up или down' })
  direction: 'up' | 'down';
}

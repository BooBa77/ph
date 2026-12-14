import { ApiProperty } from '@nestjs/swagger';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  MaxLength,
  Min,
} from 'class-validator';

import {
  PRODUCT_CATEGORIES,
  PRODUCT_UNITS,
  type ProductCategory,
  type ProductUnit,
} from '../meal.types';
import { ProductDto } from './meal.dto';

/**
 * Продукт для админки (14.12.2026).
 *
 * Публичный `ProductDto` намеренно не знает ни про архив, ни про
 * использование: фронту рецепта эти поля не нужны. Админке нужно знать,
 * что продукт в архиве (он не предлагается, но в старых рецептах живёт)
 * и что он уже стоит в рецептах (тогда единицу менять нельзя).
 */
export class AdminProductDto extends ProductDto {
  @ApiProperty({ description: 'Продукт активен; false — в архиве', example: true })
  isActive: boolean;

  @ApiProperty({
    description:
      'Продукт уже стоит в рецептах: единицу менять нельзя, вес можно',
    example: true,
  })
  isUsed: boolean;

  @ApiProperty({
    description: 'Категория для сворачиваемых секций админки',
    enum: PRODUCT_CATEGORIES,
    example: 'grain',
  })
  category: ProductCategory;

  static fromAdmin(
    product: {
      id: number;
      name: string;
      unit: ProductUnit;
      weightPerUnitGrams: number;
      isActive: boolean;
      isMeat: boolean;
      category: ProductCategory;
    },
    isUsed: boolean,
  ): AdminProductDto {
    return Object.assign(new AdminProductDto(), ProductDto.from(product), {
      isActive: product.isActive,
      isMeat: product.isMeat,
      isUsed,
      category: product.category,
    });
  }
}

/** Ответ `GET /api/products/admin`. */
export class AdminProductListDto {
  @ApiProperty({ description: 'Все продукты, включая архивные', type: [AdminProductDto] })
  products: AdminProductDto[];
}

/** Тело `POST /api/products/admin`. */
export class CreateAdminProductDto {
  @ApiProperty({ description: 'Название продукта', example: 'Кускус', maxLength: 120 })
  @IsString({ message: 'Название должно быть строкой' })
  @MaxLength(120, { message: 'Название не должно превышать 120 символов' })
  name: string;

  @ApiProperty({
    description: 'Единица: граммы, штука, банка, упаковка',
    enum: PRODUCT_UNITS,
    example: 'g',
  })
  @IsIn(PRODUCT_UNITS, { message: 'Единица: g, piece, can или pack' })
  unit: ProductUnit;

  @ApiProperty({ description: 'Вес одной единицы, граммы', example: 1, minimum: 0 })
  @IsInt({ message: 'Вес единицы — целое число граммов' })
  @Min(0, { message: 'Вес единицы не может быть отрицательным' })
  weightPerUnitGrams: number;

  @ApiProperty({
    description: 'Мясной продукт: в походе считается без вегетарианцев',
    example: false,
    required: false,
  })
  @IsOptional()
  @IsBoolean({ message: 'isMeat — true или false' })
  isMeat?: boolean;

  @ApiProperty({
    description: 'Категория: крупы, мясное, рыбное, овощи и т. д.',
    enum: PRODUCT_CATEGORIES,
    example: 'grain',
    required: false,
  })
  @IsOptional()
  @IsIn(PRODUCT_CATEGORIES, {
    message:
      'Категория: grain, meat, fish, dairy, bakery, vegetable, sweet, drink, spice или other',
  })
  category?: ProductCategory;
}

/** Тело `PATCH /api/products/admin/:id`. */
export class UpdateAdminProductDto {
  @ApiProperty({ description: 'Новое название', maxLength: 120, required: false })
  @IsOptional()
  @IsString({ message: 'Название должно быть строкой' })
  @MaxLength(120, { message: 'Название не должно превышать 120 символов' })
  name?: string;

  @ApiProperty({
    description: 'Новая единица. Меняется, только если продукт нигде не используется',
    enum: PRODUCT_UNITS,
    required: false,
  })
  @IsOptional()
  @IsIn(PRODUCT_UNITS, { message: 'Единица: g, piece, can или pack' })
  unit?: ProductUnit;

  @ApiProperty({ description: 'Новый вес единицы, граммы', minimum: 0, required: false })
  @IsOptional()
  @IsInt({ message: 'Вес единицы — целое число граммов' })
  @Min(0, { message: 'Вес единицы не может быть отрицательным' })
  weightPerUnitGrams?: number;

  @ApiProperty({
    description: 'false — в архив, true — вернуть из архива',
    required: false,
  })
  @IsOptional()
  @IsBoolean({ message: 'isActive — true или false' })
  isActive?: boolean;

  @ApiProperty({
    description:
      'Мясной продукт. Меняется и у архивного: флаг нужен старым рецептам и походам',
    required: false,
  })
  @IsOptional()
  @IsBoolean({ message: 'isMeat — true или false' })
  isMeat?: boolean;

  @ApiProperty({
    description: 'Категория для секции админки; меняется и у архивного',
    enum: PRODUCT_CATEGORIES,
    required: false,
  })
  @IsOptional()
  @IsIn(PRODUCT_CATEGORIES, {
    message:
      'Категория: grain, meat, fish, dairy, bakery, vegetable, sweet, drink, spice или other',
  })
  category?: ProductCategory;
}

import { ApiProperty } from '@nestjs/swagger';
import { IsBoolean, IsInt, IsNumber, IsOptional, IsString, MaxLength, Min } from 'class-validator';

import type { ProductUnit } from '../meal.types';
import { PRODUCT_UNITS } from '../meal.types';
import type { Dish } from '../entities/dish.entity';
import type { DishIngredient } from '../entities/dish-ingredient.entity';
import type { Product } from '../entities/product.entity';
import { DishGroupDto } from './dish-group.dto';

/** Продукт справочника. */
export class ProductDto {
  @ApiProperty({ description: 'Id продукта', example: 7 })
  id: number;

  @ApiProperty({ description: 'Название', example: 'Тушёнка' })
  name: string;

  @ApiProperty({
    description: 'Единица: граммы, штука, банка, упаковка',
    enum: PRODUCT_UNITS,
    example: 'can',
  })
  unit: ProductUnit;

  @ApiProperty({ description: 'Вес одной единицы, граммы', example: 340 })
  weightPerUnitGrams: number;

  static from(product: Pick<Product, 'id' | 'name' | 'unit' | 'weightPerUnitGrams'>): ProductDto {
    return {
      id: product.id,
      name: product.name,
      unit: product.unit,
      weightPerUnitGrams: product.weightPerUnitGrams,
    };
  }
}

/** Ответ `GET /api/products`. */
export class ProductListDto {
  @ApiProperty({ description: 'Найденные продукты', type: [ProductDto] })
  products: ProductDto[];
}

/** Строка состава блюда: продукт, количество и посчитанный вес. */
export class DishIngredientDto {
  @ApiProperty({ description: 'Id строки', example: '12' })
  id: string;

  @ApiProperty({ description: 'Продукт', type: ProductDto })
  product: ProductDto;

  @ApiProperty({
    description: 'Количество в единицах продукта',
    example: 2,
  })
  amount: number;

  @ApiProperty({
    description: 'Вес строки, граммы (количество × вес единицы)',
    example: 680,
  })
  grams: number;

  @ApiProperty({
    description:
      'Мясной ингредиент: в походе считается на «едоков минус вегетарианцы»',
    example: false,
  })
  isMeat: boolean;

  static from(ingredient: DishIngredient): DishIngredientDto {
    const product = ingredient.product;

    return {
      id: ingredient.id,
      product: ProductDto.from(product),
      amount: ingredient.amount,
      grams: ingredient.amount * product.weightPerUnitGrams,
      isMeat: ingredient.isMeat,
    };
  }
}

/**
 * Блюдо целиком, с составом и весом.
 *
 * `totalGrams` считает бэкенд, а не клиент: та же формула нужна раскладке
 * (Ф7), и две копии однажды разошлись бы.
 *
 * С 14.12.2026 карточка знает и о книге: в какой группе лежит рецепт,
 * опубликован ли он и как его оценили. `rating` не хранится числом —
 * считается из `downloaded_by` и `disliked_by` при чтении. Флаги
 * `isDownloaded`/`isDisliked` — **относительно смотрящего**: один и тот же
 * рецепт двум людям отвечает по-разному, и это правильно.
 */
export class DishDto {
  @ApiProperty({ description: 'Id блюда', example: '4' })
  id: string;

  @ApiProperty({ description: 'Название', example: 'Каша с тушёнкой' })
  title: string;

  @ApiProperty({ description: 'Заметка', nullable: true })
  note: string | null;

  @ApiProperty({ description: 'Группа книги', example: 3 })
  groupId: number;

  @ApiProperty({ description: 'Опубликовано — видно другим', example: false })
  isPublished: boolean;

  @ApiProperty({
    description: 'Когда опубликовано. null — не публиковали',
    nullable: true,
    example: null,
  })
  publishedAt: string | null;

  @ApiProperty({
    description: 'Рейтинг: сколько взяли копию минус сколько не понравилось',
    example: 2,
  })
  rating: number;

  @ApiProperty({
    description: 'Смотрящий уже брал копию этого блюда',
    example: false,
  })
  isDownloaded: boolean;

  @ApiProperty({
    description: 'Смотрящий поставил дизлайк',
    example: false,
  })
  isDisliked: boolean;

  @ApiProperty({ description: 'Состав', type: [DishIngredientDto] })
  ingredients: DishIngredientDto[];

  @ApiProperty({ description: 'Вес блюда по составу, граммы', example: 1180 })
  totalGrams: number;

  @ApiProperty({ description: 'Создан', example: '2026-10-21T08:00:00.000Z' })
  createdAt: string;

  static from(
    dish: Dish,
    ingredients: DishIngredient[],
    viewerUserId: string,
  ): DishDto {
    const rows = ingredients.map((ingredient) => DishIngredientDto.from(ingredient));
    const downloadedBy = dish.downloadedBy ?? [];
    const dislikedBy = dish.dislikedBy ?? [];

    return {
      id: dish.id,
      title: dish.title,
      note: dish.note,
      groupId: dish.groupId,
      isPublished: dish.isPublished ?? false,
      publishedAt:
        dish.publishedAt === null || dish.publishedAt === undefined
          ? null
          : new Date(dish.publishedAt).toISOString(),
      rating: downloadedBy.length - dislikedBy.length,
      isDownloaded: downloadedBy.includes(viewerUserId),
      isDisliked: dislikedBy.includes(viewerUserId),
      ingredients: rows,
      totalGrams: rows.reduce((sum, row) => sum + row.grams, 0),
      createdAt: new Date(dish.createdAt).toISOString(),
    };
  }
}

/**
 * Мои блюда вместе с книгой.
 *
 * Группы и `defaultGroupId` приезжают тем же ответом: экран книги — это
 * один экран, и второй запрос за группами дал бы два состояния загрузки
 * на одном экране. Поле `dishes` осталось прежним — контракт не ломается.
 */
export class DishListDto {
  @ApiProperty({ description: 'Блюда', type: [DishDto] })
  dishes: DishDto[];

  @ApiProperty({ description: 'Группы книги', type: [DishGroupDto] })
  groups: DishGroupDto[];

  @ApiProperty({ description: 'Группа «Прочее»', example: 16 })
  defaultGroupId: number;
}

/** Тело `POST /api/dishes`. */
export class CreateDishDto {
  @ApiProperty({
    description: 'Название блюда',
    example: 'Каша с тушёнкой',
    maxLength: 120,
  })
  @IsString({ message: 'Название должно быть строкой' })
  @MaxLength(120, { message: 'Название не должно превышать 120 символов' })
  title: string;

  @ApiProperty({
    description: 'Группа книги. Не задано — «Прочее»',
    example: 12,
    required: false,
  })
  @IsOptional()
  @IsInt({ message: 'Группа должна быть id из книги' })
  @Min(1, { message: 'Группа должна быть id из книги' })
  groupId?: number;
}

/** Тело `PATCH /api/dishes/:id`. */
export class UpdateDishDto {
  @ApiProperty({ description: 'Название', maxLength: 120, required: false })
  @IsOptional()
  @IsString({ message: 'Название должно быть строкой' })
  @MaxLength(120, { message: 'Название не должно превышать 120 символов' })
  title?: string;

  @ApiProperty({
    description: 'Заметка. null — стереть',
    maxLength: 500,
    nullable: true,
    required: false,
  })
  @IsOptional()
  @IsString({ message: 'Заметка должна быть строкой' })
  @MaxLength(500, { message: 'Заметка не должна превышать 500 символов' })
  note?: string | null;

  @ApiProperty({
    description: 'Перенести в другую группу книги',
    example: 14,
    required: false,
  })
  @IsOptional()
  @IsInt({ message: 'Группа должна быть id из книги' })
  @Min(1, { message: 'Группа должна быть id из книги' })
  groupId?: number;

  @ApiProperty({
    description:
      'Публикация: true — только в четырёх системных группах и с составом; false — снять',
    required: false,
  })
  @IsOptional()
  @IsBoolean({ message: 'Публикация должна быть true или false' })
  isPublished?: boolean;
}

/** Тело `POST /api/dishes/:id/ingredients`. */
export class AddIngredientDto {
  @ApiProperty({ description: 'Продукт из справочника', example: 7 })
  @IsInt({ message: 'Продукт должен быть id из справочника' })
  @Min(1, { message: 'Продукт должен быть id из справочника' })
  productId: number;

  @ApiProperty({
    description: 'Количество в единицах продукта. Дробное можно: 0.33 банки',
    example: 0.33,
  })
  @IsNumber(
    { maxDecimalPlaces: 3 },
    { message: 'Количество — число, не больше трёх знаков после запятой' },
  )
  @Min(0.001, { message: 'Количество должно быть больше нуля' })
  amount: number;

  @ApiProperty({
    description: 'Мясной ингредиент',
    example: false,
    required: false,
  })
  @IsOptional()
  @IsBoolean({ message: 'Мясной флаг должен быть true или false' })
  isMeat?: boolean;
}

/** Тело `PATCH /api/dishes/ingredients/:id`. */
export class UpdateIngredientDto {
  @ApiProperty({
    description: 'Количество в единицах продукта. Дробное можно: 0.33 банки',
    example: 0.5,
  })
  @IsNumber(
    { maxDecimalPlaces: 3 },
    { message: 'Количество — число, не больше трёх знаков после запятой' },
  )
  @Min(0.001, { message: 'Количество должно быть больше нуля' })
  amount: number;

  @ApiProperty({
    description: 'Мясной ингредиент. Не задано — не трогаем',
    example: false,
    required: false,
  })
  @IsOptional()
  @IsBoolean({ message: 'Мясной флаг должен быть true или false' })
  isMeat?: boolean;
}

/** Строка поиска по справочнику продуктов. */
export class ProductSearchQueryDto {
  @ApiProperty({
    description: 'Подстрока названия. Пусто — пустой список, а не всё',
    required: false,
  })
  @IsOptional()
  @IsString({ message: 'Строка поиска должна быть строкой' })
  @MaxLength(120, { message: 'Строка поиска не должна превышать 120 символов' })
  search?: string;
}

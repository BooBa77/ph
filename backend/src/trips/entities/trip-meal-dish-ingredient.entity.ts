import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
} from 'typeorm';

import { TripProduct } from './trip-product.entity';
import { TripMealDish } from './trip-meal-dish.entity';

/**
 * Ингредиент снимка рецепта в приёме (14.12.2026).
 *
 * Состав копируется из книги в момент добавления блюда в приём: продукт
 * похода (`trip_products`), количество и мясной флаг. Живых чтений
 * `dish_ingredients` в плане больше нет — правка рецепта в книге
 * не меняет ни текущий, ни прошедший поход.
 *
 * Количество — в единицах продукта похода, как в книге. Продукт в снимке
 * один раз (`UNIQUE`): две строки одного продукта — это два количества
 * одного и того же, и «сколько сахара в каше» стало бы вопросом без ответа.
 *
 * `CASCADE` на снимок: убрали блюдо из приёма — ушёл и его состав.
 * `RESTRICT` на продукт: продукт похода не удаляют, пока на него ссылается
 * снимок.
 */
@Entity('trip_meal_dish_ingredients')
@Unique('UQ_trip_meal_dish_ingredients', ['mealDishId', 'tripProductId'])
@Check('chk_trip_meal_dish_ingredients_amount', `"amount" > 0`)
export class TripMealDishIngredient {
  @PrimaryGeneratedColumn({ type: 'bigint' })
  id: string;

  @Column({ name: 'meal_dish_id', type: 'bigint' })
  mealDishId: string;

  @ManyToOne(() => TripMealDish, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'meal_dish_id',
    foreignKeyConstraintName: 'FK_trip_meal_dish_ingredients_dish',
  })
  mealDish: TripMealDish;

  @Column({ name: 'trip_product_id', type: 'int' })
  tripProductId: number;

  @ManyToOne(() => TripProduct, { onDelete: 'RESTRICT' })
  @JoinColumn({
    name: 'trip_product_id',
    foreignKeyConstraintName: 'FK_trip_meal_dish_ingredients_product',
  })
  product: TripProduct;

  @Column({
    type: 'numeric',
    precision: 10,
    scale: 3,
    transformer: {
      to: (value: number) => value,
      from: (value: string | null) => (value === null ? null : Number(value)),
    },
  })
  amount: number;

  @Column({ name: 'is_meat', type: 'boolean', default: false })
  isMeat: boolean;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}

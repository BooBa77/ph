import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';

import { Dish } from '../../meals/entities/dish.entity';
import { TripMeal } from './trip-meal.entity';

/**
 * Блюдо в приёме пищи — **полный снимок рецепта**, а не ссылка (14.12.2026).
 *
 * До этого шага здесь лежал `dish_id` с `RESTRICT`, и блюдо в походе было
 * живой ссылкой на книгу: правка рецепта переписывала и текущий, и
 * прошедший поход. Заказчик решил иначе: правка и удаление рецепта в книге
 * не меняют раскладку. Чтобы применить исправленный рецепт, его убирают
 * из приёма и добавляют заново — новый снимок.
 *
 * Поэтому `title` и `note` — копии на момент добавления, состав лежит
 * в `trip_meal_dish_ingredients`, а `source_dish_id` — только происхождение:
 *
 * - по нему личная еда узнаёт, что рецепт стоит в общей раскладке похода
 *   (правило «взять из общей раскладки»);
 * - он обнуляется (`SET NULL`), когда рецепт удаляют из книги, — снимок
 *   и правило при этом не ломаются.
 *
 * Частичный `UNIQUE (meal_id, source_dish_id)` не даёт поставить один
 * и тот же рецепт дважды. У снимков без источника (`source_dish_id IS NULL`,
 * например после удаления книги) уникальность не действует — их может быть
 * несколько, и это нормально.
 */
@Entity('trip_meal_dishes')
@Index('UQ_trip_meal_dishes_source', ['mealId', 'sourceDishId'], {
  unique: true,
  where: '"source_dish_id" IS NOT NULL',
})
export class TripMealDish {
  @PrimaryGeneratedColumn({ type: 'bigint' })
  id: string;

  @Column({ name: 'meal_id', type: 'bigint' })
  mealId: string;

  @ManyToOne(() => TripMeal, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'meal_id',
    foreignKeyConstraintName: 'FK_trip_meal_dishes_meal',
  })
  meal: TripMeal;

  /** Откуда пришёл рецепт; NULL — источник удалён из книги. */
  @Column({ name: 'source_dish_id', type: 'bigint', nullable: true })
  sourceDishId: string | null;

  @ManyToOne(() => Dish, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({
    name: 'source_dish_id',
    foreignKeyConstraintName: 'FK_trip_meal_dishes_source_dish',
  })
  sourceDish: Dish | null;

  /** Название на момент добавления. */
  @Column({ type: 'text' })
  title: string;

  /** Заметка (как готовить) на момент добавления. */
  @Column({ type: 'text', nullable: true })
  note: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}

import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { DishBookService } from './dish-book.service';
import { DishesController } from './dishes.controller';
import { DishGroupsController } from './dish-groups.controller';
import { DishGroup, DishBookState } from './entities/dish-group.entity';
import { DishIngredient } from './entities/dish-ingredient.entity';
import { Dish } from './entities/dish.entity';
import { Product } from './entities/product.entity';
import { MealsService } from './meals.service';
import { ProductsAdminController } from './products-admin.controller';
import { ProductsController } from './products.controller';

/**
 * Питание: справочник продуктов и кулинарная книга (Ф4 карты вкладок).
 *
 * Справочник продуктов принадлежит домену, а не отдельному модулю:
 * продукт нужен блюдам, блюда — раскладке, раскладка — вкладке «Питание».
 * Разносить продукты и блюда по разным модулям значило бы держать две
 * сущности одного домена в разных местах.
 *
 * С 14.12.2026 здесь же книга: `DishBookService` инициализирует группы
 * и стартовые рецепты, `DishGroupsController` отдаёт разделы, а правка
 * справочника живёт в `ProductsAdminController` (публичный — только чтение).
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([
      Product,
      Dish,
      DishIngredient,
      DishGroup,
      DishBookState,
    ]),
  ],
  controllers: [
    ProductsController,
    ProductsAdminController,
    DishesController,
    DishGroupsController,
  ],
  providers: [MealsService, DishBookService],
  exports: [MealsService],
})
export class MealsModule {}

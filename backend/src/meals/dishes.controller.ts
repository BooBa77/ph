import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';

import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { AuthUser } from '../auth/decorators/current-user.decorator';
import {
  AddIngredientDto,
  CreateDishDto,
  DishDto,
  DishIngredientDto,
  DishListDto,
  UpdateDishDto,
  UpdateIngredientDto,
} from './dto/meal.dto';
import {
  DishSearchListDto,
  DishSearchQueryDto,
} from './dto/dish-search.dto';
import { MealsService } from './meals.service';

/**
 * Кулинарная книга: мои блюда и их состав.
 *
 * Блюда личные: чужие не видны никому — ни участникам, ни организатору.
 * Поэтому все роуты работают «от токена», а чужое блюдо отвечает 404.
 */
@ApiTags('meals')
@Controller('dishes')
export class DishesController {
  constructor(private readonly mealsService: MealsService) {}

  /** Мои блюда с составом и весом. */
  @Get()
  @ApiOperation({ summary: 'Мои блюда' })
  @ApiOkResponse({ type: DishListDto })
  async list(@CurrentUser() authUser: AuthUser): Promise<DishListDto> {
    return this.mealsService.listDishes(authUser.id);
  }

  /**
   * Поиск по опубликованным чужим блюдам.
   *
   * Объявлен до `:id`-маршрутов: литеральный путь `search` иначе попал бы
   * в `ParseIntPipe` и вернул 400 вместо списка.
   */
  @Get('search')
  @ApiOperation({ summary: 'Поиск опубликованных блюд' })
  @ApiOkResponse({ type: DishSearchListDto })
  async search(
    @CurrentUser() authUser: AuthUser,
    @Query() query: DishSearchQueryDto,
  ): Promise<DishSearchListDto> {
    return this.mealsService.searchDishes(authUser.id, query);
  }

  /** Новое блюдо. Состав добавляется по продуктам. */
  @Post()
  @ApiOperation({ summary: 'Создать блюдо' })
  @ApiCreatedResponse({ type: DishDto })
  async create(
    @CurrentUser() authUser: AuthUser,
    @Body() dto: CreateDishDto,
  ): Promise<DishDto> {
    return this.mealsService.createDish(authUser.id, dto);
  }

  /** Переименовать блюдо и/или изменить заметку. */
  @Patch(':id')
  @ApiOperation({ summary: 'Изменить блюдо' })
  @ApiOkResponse({ type: DishDto })
  async update(
    @CurrentUser() authUser: AuthUser,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateDishDto,
  ): Promise<DishDto> {
    return this.mealsService.updateDish(authUser.id, id, dto);
  }

  /** Удалить блюдо вместе с составом. */
  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Удалить блюдо' })
  @ApiNoContentResponse({ description: 'Блюдо удалено' })
  async remove(
    @CurrentUser() authUser: AuthUser,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<void> {
    return this.mealsService.deleteDish(authUser.id, id);
  }

  /**
   * Взять копию чужого опубликованного блюда.
   *
   * Своё — 400, неопубликованное чужое — 404 (его для смотрящего нет).
   * Копий сколько угодно; рейтинг источника считает людей, а не копии.
   */
  @Post(':id/copy')
  @ApiOperation({ summary: 'Скопировать опубликованное блюдо' })
  @ApiCreatedResponse({ type: DishDto })
  async copy(
    @CurrentUser() authUser: AuthUser,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<DishDto> {
    return this.mealsService.copyDish(authUser.id, id);
  }

  /**
   * Поставить дизлайк опубликованному чужому блюду.
   *
   * 200, а не 201: это переключатель, а не создание сущности — фронт
   * обновляет счётчик по ответу.
   */
  @Post(':id/dislike')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Поставить дизлайк' })
  @ApiOkResponse({ description: 'Рейтинг и состояние дизлайка' })
  async dislike(
    @CurrentUser() authUser: AuthUser,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<{ rating: number; isDisliked: boolean }> {
    return this.mealsService.setDislike(authUser.id, id, true);
  }

  /** Снять дизлайк. */
  @Delete(':id/dislike')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Снять дизлайк' })
  @ApiOkResponse({ description: 'Рейтинг и состояние дизлайка' })
  async undislike(
    @CurrentUser() authUser: AuthUser,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<{ rating: number; isDisliked: boolean }> {
    return this.mealsService.setDislike(authUser.id, id, false);
  }

  /**
   * Добавить продукт из справочника.
   *
   * Повторный продукт в блюде — 409: две строки с одним продуктом означали
   * бы два количества одного и того же, и вес блюда считался бы дважды.
   */
  @Post(':id/ingredients')
  @ApiOperation({ summary: 'Добавить продукт в блюдо' })
  @ApiCreatedResponse({ type: DishIngredientDto })
  async addIngredient(
    @CurrentUser() authUser: AuthUser,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: AddIngredientDto,
  ): Promise<DishIngredientDto> {
    return this.mealsService.addIngredient(authUser.id, id, dto);
  }

  /** Изменить количество продукта в блюде. */
  @Patch('ingredients/:ingredientId')
  @ApiOperation({ summary: 'Изменить количество продукта' })
  @ApiOkResponse({ type: DishIngredientDto })
  async updateIngredient(
    @CurrentUser() authUser: AuthUser,
    @Param('ingredientId', ParseIntPipe) ingredientId: number,
    @Body() dto: UpdateIngredientDto,
  ): Promise<DishIngredientDto> {
    return this.mealsService.updateIngredient(authUser.id, ingredientId, dto);
  }

  /** Убрать продукт из блюда. */
  @Delete('ingredients/:ingredientId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Убрать продукт из блюда' })
  @ApiNoContentResponse({ description: 'Продукт убран' })
  async removeIngredient(
    @CurrentUser() authUser: AuthUser,
    @Param('ingredientId', ParseIntPipe) ingredientId: number,
  ): Promise<void> {
    return this.mealsService.deleteIngredient(authUser.id, ingredientId);
  }
}

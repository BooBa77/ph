import {
  Body,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';

import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { AuthUser } from '../auth/decorators/current-user.decorator';
import {
  AdminProductDto,
  AdminProductListDto,
  CreateAdminProductDto,
  UpdateAdminProductDto,
} from './dto/product-admin.dto';
import { MealsService } from './meals.service';
import { ProductSearchQueryDto } from './dto/meal.dto';

/**
 * Админка справочника продуктов (14.12.2026).
 *
 * Префикс `products/admin` — тот же приём, что в снаряжении и календаре:
 * публичный `products` остаётся только чтением, а правка живёт отдельным
 * контроллером. Права проверяет сервис (`isAdminUser`, захардкоженный
 * UUID): не-админ получает 403, без токена — 401 от глобального guard-а.
 *
 * **Физического удаления нет.** Архив — `isActive: false`: продукт
 * перестаёт предлагаться, но остаётся в старых рецептах и считается.
 */
@ApiTags('meals')
@Controller('products/admin')
@ApiForbiddenResponse({ description: 'Раздел только для администратора' })
export class ProductsAdminController {
  constructor(private readonly mealsService: MealsService) {}

  /** Все продукты, включая архивные. Пустой поиск — первые 500. */
  @Get()
  @ApiOperation({ summary: 'Продукты для админки' })
  @ApiOkResponse({ type: AdminProductListDto })
  async list(
    @CurrentUser() authUser: AuthUser,
    @Query() query: ProductSearchQueryDto,
  ): Promise<AdminProductListDto> {
    return this.mealsService.listProductsAdmin(authUser.id, query.search);
  }

  /** Новый продукт. Название уникально без учёта регистра. */
  @Post()
  @ApiOperation({ summary: 'Создать продукт' })
  @ApiCreatedResponse({ type: AdminProductDto })
  async create(
    @CurrentUser() authUser: AuthUser,
    @Body() dto: CreateAdminProductDto,
  ): Promise<AdminProductDto> {
    return this.mealsService.createProductAdmin(authUser.id, dto);
  }

  /** Имя, единица, вес и архив. Единицу используемого продукта менять нельзя. */
  @Patch(':id')
  @ApiOperation({ summary: 'Изменить продукт' })
  @ApiOkResponse({ type: AdminProductDto })
  async update(
    @CurrentUser() authUser: AuthUser,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateAdminProductDto,
  ): Promise<AdminProductDto> {
    return this.mealsService.updateProductAdmin(authUser.id, id, dto);
  }
}

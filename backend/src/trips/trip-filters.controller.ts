import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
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
  CreateTripFilterDto,
  UpdateTripFilterDto,
  UpdateTripFilterStateDto,
  type TripFilterDto,
  type TripFilterStateDto,
} from './dto/trip-filter.dto';
import { TripFiltersService } from './trip-filters.service';

/**
 * Шаблоны фильтра ленты походов (28.11.2026).
 *
 * Ручки работают «от токена»: человек видит и правит только свои шаблоны,
 * чужой id — 404. Публичных шаблонов нет: заказчик назвал их личными,
 * а общий шаблон пришлось бы ещё и модерировать.
 */
@ApiTags('trip-filters')
@Controller('trip-filters')
export class TripFiltersController {
  constructor(private readonly filtersService: TripFiltersService) {}

  @Get()
  @ApiOperation({ summary: 'Мои шаблоны фильтра' })
  @ApiOkResponse({ description: '{ filters: TripFilterDto[] }' })
  async list(
    @CurrentUser() authUser: AuthUser,
  ): Promise<{ filters: TripFilterDto[] }> {
    return { filters: await this.filtersService.list(authUser.id) };
  }

  @Get('current')
  @ApiOperation({ summary: 'Текущий фильтр человека' })
  @ApiOkResponse({ description: 'TripFilterStateDto' })
  async current(
    @CurrentUser() authUser: AuthUser,
  ): Promise<TripFilterStateDto> {
    return this.filtersService.current(authUser.id);
  }

  @Put('current')
  @ApiOperation({ summary: 'Сохранить текущий фильтр' })
  @ApiOkResponse({ description: 'TripFilterStateDto' })
  async updateCurrent(
    @CurrentUser() authUser: AuthUser,
    @Body() dto: UpdateTripFilterStateDto,
  ): Promise<TripFilterStateDto> {
    return this.filtersService.updateCurrent(authUser.id, dto);
  }

  @Post()
  @ApiOperation({ summary: 'Создать шаблон фильтра' })
  @ApiCreatedResponse({ description: 'TripFilterDto' })
  async create(
    @CurrentUser() authUser: AuthUser,
    @Body() dto: CreateTripFilterDto,
  ): Promise<TripFilterDto> {
    return this.filtersService.create(authUser.id, dto);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Изменить шаблон фильтра' })
  @ApiOkResponse({ description: 'TripFilterDto' })
  async update(
    @CurrentUser() authUser: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateTripFilterDto,
  ): Promise<TripFilterDto> {
    return this.filtersService.update(authUser.id, id, dto);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Удалить шаблон фильтра' })
  @ApiNoContentResponse({ description: 'Шаблон удалён' })
  async remove(
    @CurrentUser() authUser: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    await this.filtersService.remove(authUser.id, id);
  }
}

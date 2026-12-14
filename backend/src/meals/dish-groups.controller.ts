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
import { DishBookService } from './dish-book.service';
import {
  CreateDishGroupDto,
  DishGroupListDto,
  MoveDishGroupDto,
  UpdateDishGroupDto,
} from './dto/dish-group.dto';

/**
 * Группы кулинарной книги.
 *
 * Все ответы, кроме удаления, — **весь список групп** (`DishGroupListDto`):
 * экран книги после любого действия всё равно перерисовывает порядок
 * и число блюд, и отдельный запрос за списком дал бы мигание. Удаление
 * отвечает 204: группы больше нет, а список перечитывается тем же `GET`.
 *
 * Системные группы меняются только блюдами: переименовать, удалить или
 * переставить их нельзя — 409. Личные группы свободны, но их имена
 * уникальны у владельца без учёта регистра.
 */
@ApiTags('meals')
@Controller('dish-groups')
export class DishGroupsController {
  constructor(private readonly book: DishBookService) {}

  /** Группы книги; при первом обращении книга инициализируется. */
  @Get()
  @ApiOperation({ summary: 'Группы кулинарной книги' })
  @ApiOkResponse({ type: DishGroupListDto })
  async list(@CurrentUser() authUser: AuthUser): Promise<DishGroupListDto> {
    return this.book.listGroups(authUser.id);
  }

  /** Новая личная группа. */
  @Post()
  @ApiOperation({ summary: 'Создать личную группу' })
  @ApiCreatedResponse({ type: DishGroupListDto })
  async create(
    @CurrentUser() authUser: AuthUser,
    @Body() dto: CreateDishGroupDto,
  ): Promise<DishGroupListDto> {
    return this.book.createGroup(authUser.id, dto.name);
  }

  /** Переставить личную группу на соседнюю. */
  @Patch(':id/move')
  @ApiOperation({ summary: 'Переставить личную группу' })
  @ApiOkResponse({ type: DishGroupListDto })
  async move(
    @CurrentUser() authUser: AuthUser,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: MoveDishGroupDto,
  ): Promise<DishGroupListDto> {
    return this.book.moveGroup(authUser.id, id, dto.direction);
  }

  /** Переименовать личную группу. */
  @Patch(':id')
  @ApiOperation({ summary: 'Переименовать личную группу' })
  @ApiOkResponse({ type: DishGroupListDto })
  async rename(
    @CurrentUser() authUser: AuthUser,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateDishGroupDto,
  ): Promise<DishGroupListDto> {
    return this.book.renameGroup(authUser.id, id, dto.name);
  }

  /** Удалить личную группу: блюда переезжают в «Прочее». */
  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Удалить личную группу' })
  @ApiNoContentResponse({ description: 'Группа удалена, блюда в «Прочем»' })
  async remove(
    @CurrentUser() authUser: AuthUser,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<void> {
    return this.book.deleteGroup(authUser.id, id);
  }
}

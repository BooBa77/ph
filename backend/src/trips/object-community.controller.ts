import {
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Put,
  Query,
} from '@nestjs/common';
import {
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';

import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { AuthUser } from '../auth/decorators/current-user.decorator';
import {
  CommunityHistoryDto,
  CommunityHistoryQueryDto,
  CommunityListDto,
  CommunityMemberDto,
  CommunitySearchDto,
  CommunitySearchQueryDto,
} from './dto/object-community.dto';
import { ObjectCommunityService } from './object-community.service';

/**
 * «Географическое сообщество» — админский экран групп объектов.
 *
 * Префикс `objects/admin/community` отделяет админские ручки от публичного
 * справочника: `objects` остаётся чтением и двумя действиями групп,
 * а состав сообщества меняет только админ. Права проверяет сервис
 * (`isAdminUser`), контроллер ничего не решает.
 */
@ApiTags('objects')
@Controller('objects/admin/community')
@ApiForbiddenResponse({ description: 'Раздел только для администратора' })
export class ObjectCommunityController {
  constructor(private readonly community: ObjectCommunityService) {}

  /** Все группы и все участники — для списка под поиском. */
  @Get()
  @ApiOperation({ summary: 'Группы и участники географического сообщества' })
  @ApiOkResponse({ type: CommunityListDto })
  async list(@CurrentUser() authUser: AuthUser): Promise<CommunityListDto> {
    return this.community.list(authUser.id);
  }

  /**
   * Поиск человека по имени.
   *
   * Объявлен до `:userId`: «search» — литеральный путь, и если поставить
   * параметрический маршрут выше, поиск попал бы в `ParseUUIDPipe`.
   */
  @Get('search')
  @ApiOperation({ summary: 'Найти человека для назначения группы' })
  @ApiOkResponse({ type: CommunitySearchDto })
  async search(
    @CurrentUser() authUser: AuthUser,
    @Query() query: CommunitySearchQueryDto,
  ): Promise<CommunitySearchDto> {
    return this.community.search(authUser.id, query.search);
  }

  /**
   * История действий и назначений.
   *
   * Объявлена до параметрических маршрутов группы: литеральный сегмент
   * не должен попасть в разбор `:code`. Курсор `before` — id строки,
   * а не смещение: свежие сверху, листание вниз.
   */
  @Get('history')
  @ApiOperation({ summary: 'История действий и назначений сообщества' })
  @ApiOkResponse({ type: CommunityHistoryDto })
  async history(
    @CurrentUser() authUser: AuthUser,
    @Query() query: CommunityHistoryQueryDto,
  ): Promise<CommunityHistoryDto> {
    return this.community.history(authUser.id, query);
  }

  /** Назначить группу. `PUT` — идемпотентно: повтор не плодит строк. */
  @Put(':userId/groups/:code')
  @ApiOperation({ summary: 'Назначить группу человеку' })
  @ApiOkResponse({ type: CommunityMemberDto })
  async assign(
    @CurrentUser() authUser: AuthUser,
    @Param('userId', ParseUUIDPipe) userId: string,
    @Param('code') code: string,
  ): Promise<CommunityMemberDto> {
    return this.community.assign(authUser.id, userId, code);
  }

  /** Отозвать группу. Повтор — 204. */
  @Delete(':userId/groups/:code')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Отозвать группу у человека' })
  @ApiNoContentResponse({ description: 'Группа отозвана' })
  async revoke(
    @CurrentUser() authUser: AuthUser,
    @Param('userId', ParseUUIDPipe) userId: string,
    @Param('code') code: string,
  ): Promise<void> {
    return this.community.revoke(authUser.id, userId, code);
  }
}

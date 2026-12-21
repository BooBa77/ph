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
  Put,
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
  CreateRouteDto,
  RouteDto,
  RouteListDto,
  RouteListQueryDto,
  RouteRatingDto,
  RouteVisitsDto,
  SetRouteVoteDto,
  UpdateRouteDto,
} from './dto/route.dto';
import { RoutesService } from './routes.service';

/**
 * «Маршруты» — список, карточка, правка, рейтинг и прохождения
 * (21.12.2026).
 *
 * Как и всё в приложении, роуты закрыты глобальным `JwtAuthGuard`:
 * «публичен» значит «виден всем зарегистрированным». Создать маршрут
 * может любой авторизованный; правит и удаляет только автор — это
 * проверяет сервис и отвечает 403 (скрывать существование публичного
 * маршрута не от кого). GPS-треки — в `RouteTracksController` с тем же
 * префиксом.
 */
@ApiTags('routes')
@Controller('routes')
export class RoutesController {
  constructor(private readonly routes: RoutesService) {}

  /** Лента маршрутов: фильтр по типу, дням, темпу, сезону и людям. */
  @Get()
  @ApiOperation({ summary: 'Список маршрутов с фильтрами и сортировкой' })
  @ApiOkResponse({ type: RouteListDto })
  async list(
    @CurrentUser() authUser: AuthUser,
    @Query() query: RouteListQueryDto,
  ): Promise<RouteListDto> {
    return this.routes.list(authUser.id, query);
  }

  /** Создать маршрут — любой авторизованный человек. */
  @Post()
  @ApiOperation({ summary: 'Создать маршрут' })
  @ApiCreatedResponse({ type: RouteDto })
  async create(
    @CurrentUser() authUser: AuthUser,
    @Body() dto: CreateRouteDto,
  ): Promise<RouteDto> {
    return this.routes.create(authUser.id, dto);
  }

  /** Один маршрут: рейтинг, счётчики, права и флаги смотрящего. */
  @Get(':id')
  @ApiOperation({ summary: 'Маршрут по id' })
  @ApiOkResponse({ type: RouteDto })
  async findOne(
    @CurrentUser() authUser: AuthUser,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<RouteDto> {
    return this.routes.getRoute(authUser.id, id);
  }

  /** Изменить маршрут — только автор. */
  @Patch(':id')
  @ApiOperation({ summary: 'Изменить маршрут (только автор)' })
  @ApiOkResponse({ type: RouteDto })
  async update(
    @CurrentUser() authUser: AuthUser,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateRouteDto,
  ): Promise<RouteDto> {
    return this.routes.update(authUser.id, id, dto);
  }

  /** Удалить маршрут — только автор; походы остаются без ссылки. */
  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Удалить маршрут (только автор)' })
  @ApiNoContentResponse({ description: 'Маршрут удалён' })
  async remove(
    @CurrentUser() authUser: AuthUser,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<void> {
    return this.routes.remove(authUser.id, id);
  }

  // ─── рейтинг ───

  /** Поставить или сменить голос: `+1` — лайк, `−1` — дизлайк. */
  @Put(':id/vote')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Поставить или сменить голос за маршрут' })
  @ApiOkResponse({ type: RouteRatingDto })
  async setVote(
    @CurrentUser() authUser: AuthUser,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: SetRouteVoteDto,
  ): Promise<RouteRatingDto> {
    return this.routes.setVote(authUser.id, id, dto);
  }

  /** Снять свой голос. */
  @Delete(':id/vote')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Снять свой голос за маршрут' })
  @ApiOkResponse({ type: RouteRatingDto })
  async clearVote(
    @CurrentUser() authUser: AuthUser,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<RouteRatingDto> {
    return this.routes.clearVote(authUser.id, id);
  }

  // ─── прохождения ───

  /**
   * Люди, прошедшие маршрут: проектные походы и ручные отметки.
   *
   * Объявлена рядом с `:id`, но это отдельный путь. Люди приватных
   * походов не раскрываются постороннему — правило видимости похода.
   */
  @Get(':id/visits')
  @ApiOperation({ summary: 'Люди, прошедшие маршрут, и счётчики' })
  @ApiOkResponse({ type: RouteVisitsDto })
  async visits(
    @CurrentUser() authUser: AuthUser,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<RouteVisitsDto> {
    return this.routes.getVisits(authUser.id, id);
  }

  /**
   * Отметить «Я ходил этот маршрут» (ручное прошлое).
   *
   * Кнопка видна, только если у человека нет ни проектного, ни ручного
   * прохождения; прямой запрос при проектном прохождении отвечает 409 и
   * снимает ручную строку.
   */
  @Post(':id/visit')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Отметить «Я ходил этот маршрут»' })
  async markVisit(
    @CurrentUser() authUser: AuthUser,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<{ ok: true }> {
    await this.routes.markVisit(authUser.id, id);
    return { ok: true };
  }

  /** Снять свою ручную отметку. Проектное прохождение не снимается. */
  @Delete(':id/visit')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Снять ручную отметку «Я ходил этот маршрут»' })
  async cancelVisit(
    @CurrentUser() authUser: AuthUser,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<{ ok: true }> {
    await this.routes.cancelVisit(authUser.id, id);
    return { ok: true };
  }
}

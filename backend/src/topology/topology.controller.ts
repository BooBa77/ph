import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import {
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import type { Request, Response } from 'express';

import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { AuthUser } from '../auth/decorators/current-user.decorator';
import { streamSse } from '../trips/trip-events-stream';
import { TopologyQueryDto } from './dto/topology-query.dto';
import { TopologyEventsService } from './topology-events.service';
import { TopologyGraphService } from './topology-graph.service';
import type {
  TopologyControlDto,
  TopologyGraphDto,
} from './topology.types';

/**
 * API топологии «Троп» (22.12.2026).
 *
 * Чтение графа — всем авторизованным: автор видит, как принятые треки
 * сходятся в узлы и рёбра. Контролёр (топограф) сюда же получает
 * диагностику и ручную пересборку; чужим эти ручки отвечают 403.
 * Поток SSE — общий на приложение, без ключа: граф один.
 */
@ApiTags('topology')
@Controller('topology')
export class TopologyController {
  constructor(
    private readonly graph: TopologyGraphService,
    private readonly events: TopologyEventsService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Граф топологии: узлы и рёбра по фильтрам' })
  @ApiOkResponse({ description: 'Узлы, рёбра, сводка и права смотрящего' })
  async getGraph(
    @CurrentUser() authUser: AuthUser,
    @Query() query: TopologyQueryDto,
  ): Promise<TopologyGraphDto> {
    return this.graph.getGraph(authUser.id, query);
  }

  @Get('events')
  @ApiOperation({ summary: 'Поток изменений графа топологии (SSE)' })
  @ApiOkResponse({
    description:
      'text/event-stream: кадры `event: topology`, данные — JSON {scope, actorId, at}',
  })
  stream(@Req() request: Request, @Res() response: Response): void {
    streamSse(
      { stream: () => this.events.stream() },
      'topology',
      'topology',
      request,
      response,
    );
  }

  @Get('control')
  @ApiOperation({ summary: 'Диагностика графа (контролёр/топограф)' })
  @ApiOkResponse({ description: 'Сводка, степени, петли, концы и ветвления' })
  async getControl(
    @CurrentUser() authUser: AuthUser,
  ): Promise<TopologyControlDto> {
    return this.graph.getControl(authUser.id);
  }

  @Post('rebuild')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Пересобрать граф (контролёр/топограф)' })
  @ApiOkResponse({ description: 'Граф пересобран, подписчикам SSE отправлен кадр' })
  async rebuild(
    @CurrentUser() authUser: AuthUser,
  ): Promise<{ rebuilt: true }> {
    return this.graph.rebuildForController(authUser.id);
  }
}

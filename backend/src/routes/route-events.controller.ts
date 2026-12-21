import { Controller, Get, Param, ParseIntPipe, Req, Res } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';

import { streamSse } from '../trips/trip-events-stream';
import { RouteEventsService } from './route-events.service';

/**
 * Потоки изменений «Маршрутов» (SSE, 21.12.2026).
 *
 * Два адреса: `/api/routes/events` — сигнал для списка (без id маршрута,
 * как «Анонсы»), `/api/routes/:id/events` — сигнал для карточки. Роуты
 * закрыты глобальным JWT-guard: маршруты видны только зарегистрированным.
 * Проверять существование маршрута до заголовков не нужно: канал отдаёт
 * только факт изменения и `actorId`, а `:id` в кадре не едет — карточка
 * знает свой маршрут. Удалённый маршрут подписчик узнает по 404 своего
 * `GET /routes/:id`, когда перечитает данные.
 *
 * Контроллер зарегистрирован в `RoutesModule` **раньше** `RoutesController`:
 * иначе `GET /routes/events` попал бы в `:id` и упал бы на `ParseIntPipe`.
 */
@ApiTags('routes')
@Controller('routes')
export class RouteEventsController {
  constructor(private readonly events: RouteEventsService) {}

  @Get('events')
  @ApiOperation({ summary: 'Поток изменений списка маршрутов (SSE)' })
  @ApiOkResponse({
    description:
      'text/event-stream: кадры `event: route`, данные — JSON {scope, actorId, at}',
  })
  streamList(@Req() request: Request, @Res() response: Response): void {
    streamSse(
      { stream: () => this.events.streamAll() },
      'routes',
      'route',
      request,
      response,
    );
  }

  @Get(':id/events')
  @ApiOperation({ summary: 'Поток изменений маршрута (SSE)' })
  @ApiOkResponse({
    description:
      'text/event-stream: кадры `event: route`, данные — JSON {scope, actorId, at}',
  })
  streamRoute(
    @Param('id', ParseIntPipe) id: number,
    @Req() request: Request,
    @Res() response: Response,
  ): void {
    streamSse(
      { stream: () => this.events.stream(String(id)) },
      String(id),
      'route',
      request,
      response,
    );
  }
}

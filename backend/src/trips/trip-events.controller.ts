import { Controller, Get, Param, ParseIntPipe, Req, Res } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';

import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { AuthUser } from '../auth/decorators/current-user.decorator';
import { TripsService } from './trips.service';
import { TripEventsService } from './trip-events.service';
import { streamTripEvents } from './trip-events-stream';

/**
 * Поток изменений похода для всех, кому он виден (28.11.2026).
 *
 * Заказчик: «Админ меняет свойства похода — добавляются участники, даты,
 * видимость, цель, — а гостевые других пользователей не реагируют». Каналы
 * вкладок (`/gear/events`, `/finance/events`, …) пускают только состав:
 * у гостя таких вкладок нет, и подписаться ему было нечем. Это тот же
 * `TripEventsService`, но проверка — видимость похода, а не участие:
 * публичный поход видит любой авторизованный, приватный — только состав.
 *
 * **Почему отдельная ручка, а не ослабление проверок вкладок.** Проверки
 * вкладок — часть прав на данные («Снаряжение» гостю закрыто), а здесь
 * отдаётся только сигнал `{scope, actorId, at}` без данных. Ослаблять
 * чужую проверку ради шапки значило бы открыть гостю вкладку.
 *
 * Формат кадра — общий с вкладками (`streamTripEvents`): `event: trip`,
 * данные `{scope, actorId, at}`. Шапка и «Гостевая» перечитывают свои
 * данные сами, каждый по своим правам.
 */
@ApiTags('trips')
@Controller('trips')
export class TripEventsController {
  constructor(
    private readonly trips: TripsService,
    private readonly events: TripEventsService,
  ) {}

  @Get(':id/events')
  @ApiOperation({ summary: 'Поток изменений похода (SSE), виден и гостю' })
  @ApiOkResponse({
    description:
      'text/event-stream: кадры `event: trip`, данные — JSON {scope, actorId, at}',
  })
  async stream(
    @CurrentUser() authUser: AuthUser,
    @Param('id', ParseIntPipe) id: number,
    @Req() request: Request,
    @Res() response: Response,
  ): Promise<void> {
    // Проверка до заголовков: отказавшему достаётся обычный 404 JSON.
    await this.trips.assertCanWatchTrip(authUser.id, id);

    streamTripEvents(this.events, String(id), request, response);
  }
}

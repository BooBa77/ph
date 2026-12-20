import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { Route } from './entities/route.entity';
import { RouteMovementType } from './entities/route-movement-type.entity';
import { RouteTrack } from './entities/route-track.entity';
import { RouteVisit } from './entities/route-visit.entity';
import { RouteVote } from './entities/route-vote.entity';

/**
 * Домен «Маршруты» (21.12.2026).
 *
 * Пока здесь только сущности: сессия слоя схемы (миграция 149) заводит
 * таблицы и типы, а API, DTO, сервис и экран приходят следующими шагами.
 * Сущности регистрируются в `forFeature` уже сейчас: `Trip` ссылается на
 * `Route` через `trips.route_id`, и без загрузки метаданных `Route`
 * приложение не стартует.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([
      Route,
      RouteMovementType,
      RouteTrack,
      RouteVisit,
      RouteVote,
    ]),
  ],
})
export class RoutesModule {}

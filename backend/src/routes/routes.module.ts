import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { StorageModule } from '../storage/storage.module';
import { TripsModule } from '../trips/trips.module';
import { RouteMovementType } from './entities/route-movement-type.entity';
import { RouteTrack } from './entities/route-track.entity';
import { RouteVisit } from './entities/route-visit.entity';
import { RouteVote } from './entities/route-vote.entity';
import { Route } from './entities/route.entity';
import { RouteEventsController } from './route-events.controller';
import { RouteEventsModule } from './route-events.module';
import { RouteTracksController } from './route-tracks.controller';
import { RouteTracksService } from './route-tracks.service';
import { RoutesController } from './routes.controller';
import { RoutesService } from './routes.service';

/**
 * Домен «Маршруты» (21.12.2026).
 *
 * Сущности зарегистрированы в `forFeature` с сессии схемы: `Trip` ссылается
 * на `Route` через `trips.route_id`, и без загрузки метаданных `Route`
 * приложение не стартует. Здесь же API: список, карточка, правка, рейтинг
 * и прохождения — `RoutesService`; GPS-треки маршрута — отдельный сервис и
 * контроллер, потому что у секции треков свои права и своя сборка карты.
 *
 * `StorageModule` нужен для своей копии GPX, `TripsModule` — ради
 * `NakarteTrackService`: разбор ссылки nakarte уже живёт в домене походов,
 * и «Маршруты» переиспользуют его, не копируя (так же делает гео-слой).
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
    StorageModule,
    TripsModule,
    RouteEventsModule,
  ],
  // Сначала поток SSE: `/routes/events` не должен уйти в `:id`.
  controllers: [RouteEventsController, RoutesController, RouteTracksController],
  providers: [RoutesService, RouteTracksService],
})
export class RoutesModule {}

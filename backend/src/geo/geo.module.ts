import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { StorageModule } from '../storage/storage.module';
import { TopologyModule } from '../topology/topology.module';
import { TripsModule } from '../trips/trips.module';
import { UsersModule } from '../users/users.module';
import { GeoController } from './geo.controller';
import { GeoEventsService } from './geo-events.service';
import { GeoService } from './geo.service';
import { GeoAuthorDislike } from './entities/geo-author-dislike.entity';
import { GeoFeature } from './entities/geo-feature.entity';
import { GeoPhotoProposal } from './entities/geo-photo-proposal.entity';
import { GeoReviewAssignment } from './entities/geo-review-assignment.entity';
import { GeoTrackFork } from './entities/geo-track-fork.entity';
import { GeoType } from './entities/geo-type.entity';

/**
 * Слой гео-объектов «Треки и маршруты» (15.12.2026).
 *
 * Отдельный модуль, а не часть `TripsModule`: справочник `objects` и
 * походы живут по своим правилам, и смешивать их с новым слоем заказчик
 * запретил. `forFeature` нужен, чтобы TypeORM увидел сущности при
 * `autoLoadEntities`; чтение идёт через `DataSource` (PostGIS-функции).
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([
      GeoType,
      GeoFeature,
      GeoReviewAssignment,
      GeoPhotoProposal,
      GeoAuthorDislike,
      GeoTrackFork,
    ]),
    StorageModule,
    UsersModule,
    // Граф «Троп» пересобирается при утверждении/удалении принятого трека;
    // GeoModule зависит от TopologyModule, обратной зависимости нет.
    TopologyModule,
    // Уведомления, события и разбор nakarte уже живут в домене походов;
    // гео-слой переиспользует их, не копируя.
    TripsModule,
  ],
  controllers: [GeoController],
  providers: [GeoService, GeoEventsService],
})
export class GeoModule {}

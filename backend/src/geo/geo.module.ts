import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { GeoController } from './geo.controller';
import { GeoService } from './geo.service';
import { GeoFeature } from './entities/geo-feature.entity';
import { GeoPhoto } from './entities/geo-photo.entity';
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
  imports: [TypeOrmModule.forFeature([GeoType, GeoFeature, GeoPhoto])],
  controllers: [GeoController],
  providers: [GeoService],
})
export class GeoModule {}

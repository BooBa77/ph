import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { User } from '../users/entities/user.entity';
import { TripFilter } from './entities/trip-filter.entity';
import { TripFilterState } from './entities/trip-filter-state.entity';
import { TripFiltersController } from './trip-filters.controller';
import { TripFiltersService } from './trip-filters.service';

/**
 * Шаблоны фильтра ленты походов (28.11.2026).
 *
 * Отдельный модуль, а не часть `TripsModule`: шаблон нужен **регистрации**
 * (новому человеку заводится «Следующие выходные»), а `AuthModule`
 * не должен тянуть весь домен походов ради одной строки. Зависимостей
 * от `TripsModule` у модуля нет — только таблица шаблонов и `users` для
 * имён людей.
 */
@Module({
  imports: [TypeOrmModule.forFeature([TripFilter, TripFilterState, User])],
  controllers: [TripFiltersController],
  providers: [TripFiltersService],
  exports: [TripFiltersService],
})
export class TripFiltersModule {}

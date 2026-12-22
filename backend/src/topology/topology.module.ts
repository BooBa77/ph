import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { UsersModule } from '../users/users.module';
import { TopologyController } from './topology.controller';
import { TopologyEventsService } from './topology-events.service';
import { TopologyGraphService } from './topology-graph.service';
import { TopologyEdge } from './entities/topology-edge.entity';
import { TopologyNode } from './entities/topology-node.entity';
import { TopologyService } from './topology.service';

/**
 * Топология «Троп» (22.12.2026, миграция 152).
 *
 * Узлы и рёбра графа из принятых треков. Служебные развилки живут в
 * гео-слое (`GeoTrackFork`), сюда их не переносим. Сборка графа идёт при
 * утверждении/удалении принятого трека и смене его типа; API чтения,
 * SSE и права автора/контролёра — здесь же. `GeoModule` импортирует
 * `TopologyModule` ради пересборки и канала событий, обратной зависимости
 * нет.
 */
@Module({
  imports: [TypeOrmModule.forFeature([TopologyNode, TopologyEdge]), UsersModule],
  controllers: [TopologyController],
  providers: [
    TopologyService,
    TopologyGraphService,
    TopologyEventsService,
  ],
  exports: [TopologyService, TopologyEventsService],
})
export class TopologyModule {}

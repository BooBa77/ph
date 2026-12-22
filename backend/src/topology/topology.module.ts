import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { TopologyEdge } from './entities/topology-edge.entity';
import { TopologyNode } from './entities/topology-node.entity';
import { TopologyService } from './topology.service';

/**
 * Топология «Троп» (22.12.2026, миграция 152).
 *
 * Узлы и рёбра графа из принятых треков. Служебные развилки живут в
 * гео-слое (`GeoTrackFork`), сюда их не переносим. Сборка графа идёт при
 * утверждении/удалении принятого трека и смене его типа; API и экраны —
 * следующими сессиями, контроллера пока нет.
 */
@Module({
  imports: [TypeOrmModule.forFeature([TopologyNode, TopologyEdge])],
  providers: [TopologyService],
  exports: [TopologyService],
})
export class TopologyModule {}

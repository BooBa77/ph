import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { TopologyEdge } from './entities/topology-edge.entity';
import { TopologyNode } from './entities/topology-node.entity';

/**
 * Топология «Троп» (22.12.2026, миграция 152).
 *
 * Пока только схема: узлы и рёбра графа из принятых треков. Служебные
 * развилки живут в гео-слое (`GeoTrackFork`), сюда их не переносим.
 * Сборка графа, API, экраны и пересчёт — следующими сессиями; контроллера
 * и сервиса намеренно нет.
 */
@Module({
  imports: [TypeOrmModule.forFeature([TopologyNode, TopologyEdge])],
})
export class TopologyModule {}

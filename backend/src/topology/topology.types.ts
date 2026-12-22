import type { GeoTypeDto } from '../geo/geo.types';

/**
 * Сети топологии «Троп» (22.12.2026, миграция 152).
 *
 * `main` — все не-лыжные типы: пешие тропы, дороги и прочие линейные
 * объекты. `ski` — отдельная лыжная сеть: пересечение лыжни с обычной
 * сетью общего узла не создаёт, лыжня недоступна пешим и велосипедистам.
 * Список закрыт; сезонная очистка лыжной сети сейчас не реализуется.
 */
export const TOPOLOGY_NETWORKS = ['main', 'ski'] as const;

export type TopologyNetwork = (typeof TOPOLOGY_NETWORKS)[number];

/**
 * Ответ API топологии (22.12.2026).
 *
 * Наружу отдаётся граф целиком по фильтрам: узлы с координатами и
 * степенью, рёбра с геометрией, типом и длиной. Привязки рёбер к исходным
 * трекам в схеме нет, поэтому автор и контролёр видят один и тот же граф;
 * контролёру дополнительно доступны диагностика и пересборка.
 */

export interface TopologyBbox {
  minLon: number;
  minLat: number;
  maxLon: number;
  maxLat: number;
}

export interface TopologyNodeDto {
  id: string;
  network: TopologyNetwork;
  lng: number;
  lat: number;
  /**
   * Степень узла по всему графу: число примыканий рёбер, петля считается
   * дважды. Фильтр окна и типов на степень не влияет — это свойство узла.
   */
  degree: number;
  /** Служебная развилка, если узел собран вокруг неё; сейчас всегда `null`. */
  forkId: string | null;
  createdAt: string;
}

export interface TopologyEdgeDto {
  id: string;
  network: TopologyNetwork;
  nodeAId: string;
  nodeBId: string;
  type: GeoTypeDto;
  /** Длина по географии в метрах (PostGIS `ST_Length(geom::geography)`). */
  lengthMeters: number;
  /** Координаты GeoJSON LineString: [долгота, широта]. */
  coordinates: [number, number][];
  createdAt: string;
}

export interface TopologyNetworkSummaryDto {
  network: TopologyNetwork;
  nodes: number;
  edges: number;
  lengthMeters: number;
}

export interface TopologyTypeSummaryDto {
  type: GeoTypeDto;
  edges: number;
  lengthMeters: number;
}

export interface TopologySummaryDto {
  nodes: number;
  edges: number;
  lengthMeters: number;
  networks: TopologyNetworkSummaryDto[];
  types: TopologyTypeSummaryDto[];
}

export interface TopologyViewerDto {
  /** Контролёр — топограф (группа `topographers`). */
  isController: boolean;
  /** Пересборка графа доступна только контролёру. */
  canRebuild: boolean;
}

export interface TopologyGraphDto {
  nodes: TopologyNodeDto[];
  edges: TopologyEdgeDto[];
  summary: TopologySummaryDto;
  viewer: TopologyViewerDto;
}

export interface TopologyControlDegreeDto {
  degree: number;
  nodes: number;
}

/**
 * Диагностика экрана контролёра: сводка по всему графу и распределение
 * степеней. Это не автодетект: список узлов и рёбер не размечается,
 * отклонения только считаются.
 */
export interface TopologyControlDto {
  generatedAt: string;
  summary: TopologySummaryDto;
  degrees: TopologyControlDegreeDto[];
  /** Рёбра, у которых оба конца — один и тот же узел (замкнутая петля). */
  selfLoopEdges: number;
  /** Узлы степени 1 — концы линий. */
  endNodes: number;
  /** Узлы степени 3 и выше — места ветвления. */
  branchNodes: number;
}

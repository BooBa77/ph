import type { GeoType } from '@/types/geo'

/**
 * Топология «Троп» (22.12.2026).
 *
 * Граф узлов и рёбер, собранный на сервере из принятых треков. Сети
 * `main`/`ski` не делят узлы; граф двумерный. Ответ API — снимок по
 * фильтрам и права смотрящего (`isController`/`canRebuild`).
 */
export type TopologyNetwork = 'main' | 'ski'

export interface TopologyNode {
  id: string
  network: TopologyNetwork
  lng: number
  lat: number
  /** Степень по всему графу: петля считается дважды. */
  degree: number
  forkId: string | null
  createdAt: string
}

export interface TopologyEdge {
  id: string
  network: TopologyNetwork
  nodeAId: string
  nodeBId: string
  type: GeoType
  lengthMeters: number
  /** Координаты GeoJSON LineString: [долгота, широта]. */
  coordinates: [number, number][]
  createdAt: string
}

export interface TopologyNetworkSummary {
  network: TopologyNetwork
  nodes: number
  edges: number
  lengthMeters: number
}

export interface TopologyTypeSummary {
  type: GeoType
  edges: number
  lengthMeters: number
}

export interface TopologySummary {
  nodes: number
  edges: number
  lengthMeters: number
  networks: TopologyNetworkSummary[]
  types: TopologyTypeSummary[]
}

export interface TopologyViewer {
  isController: boolean
  canRebuild: boolean
}

export interface TopologyGraph {
  nodes: TopologyNode[]
  edges: TopologyEdge[]
  summary: TopologySummary
  viewer: TopologyViewer
}

export interface TopologyControlDegree {
  degree: number
  nodes: number
}

/** Диагностика экрана контролёра (только топограф). */
export interface TopologyControl {
  generatedAt: string
  summary: TopologySummary
  degrees: TopologyControlDegree[]
  selfLoopEdges: number
  endNodes: number
  branchNodes: number
}

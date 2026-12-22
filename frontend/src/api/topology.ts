import { apiFetch } from '@/api/client'
import type { GeoBbox } from '@/types/geo'
import type {
  TopologyControl,
  TopologyGraph,
  TopologyNetwork,
} from '@/types/topology'

/**
 * API топологии «Троп» (22.12.2026).
 *
 * Граф читают все авторизованные (экран автора). Диагностика и ручная
 * пересборка — только контролёр (топограф): сервер отвечает 403, фронт
 * не дублирует проверку, а показывает ответ.
 */
export interface TopologyQuery {
  bbox?: GeoBbox
  /** `undefined` — обе сети; пустой массив — ни одной. */
  networks?: readonly TopologyNetwork[]
  /** `undefined` — все типы рёбер; пустой массив — ни одного. */
  types?: readonly string[]
}

export function topologyQueryString(query: TopologyQuery = {}): string {
  const params = new URLSearchParams()
  if (query.bbox) {
    params.set(
      'bbox',
      [query.bbox.minLon, query.bbox.minLat, query.bbox.maxLon, query.bbox.maxLat].join(
        ',',
      ),
    )
  }
  if (query.networks !== undefined) params.set('networks', query.networks.join(','))
  if (query.types !== undefined) params.set('types', query.types.join(','))
  return params.toString()
}

export function listTopologyGraph(query: TopologyQuery = {}): Promise<TopologyGraph> {
  const search = topologyQueryString(query)
  return apiFetch<TopologyGraph>(search === '' ? '/topology' : `/topology?${search}`)
}

export function getTopologyControl(): Promise<TopologyControl> {
  return apiFetch<TopologyControl>('/topology/control')
}

export function rebuildTopology(): Promise<{ rebuilt: true }> {
  return apiFetch<{ rebuilt: true }>('/topology/rebuild', { method: 'POST' })
}

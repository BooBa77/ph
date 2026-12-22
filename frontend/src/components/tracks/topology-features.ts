import type { GeoFeature, GeoType } from '@/types/geo'
import type { TopologyEdge, TopologyNetwork, TopologyNode } from '@/types/topology'

/**
 * Преобразование графа топологии в GeoJSON-объекты для общей карты «Троп».
 *
 * Карта (`GeoMap`) уже умеет рисовать линии по стилям `geo_types`, точки —
 * кружками для неизвестной иконки и подсвечивать выбранный объект. Поэтому
 * узлы и рёбра отдаются ей как обычные `GeoFeature`: у ребра настоящий тип,
 * у узла — синтетический тип с цветом по степени. Идентификатор объекта
 * получает префикс `node:`/`edge:`, чтобы по выбору на карте отличить узел
 * от ребра.
 */
export const TOPOLOGY_NODE_TYPE_CODE = 'topology_node'

const NODE_COLORS = {
  end: '#0ea5e9',
  pass: '#64748b',
  branch: '#f59e0b',
} as const

/** Цвет узла: конец, проходной, ветвление. */
export function topologyNodeColor(degree: number): string {
  if (degree >= 3) return NODE_COLORS.branch
  if (degree === 1) return NODE_COLORS.end
  return NODE_COLORS.pass
}

/** Человеческое название сети для подписей и карточек. */
export function topologyNetworkLabel(network: TopologyNetwork): string {
  return network === 'ski' ? 'Лыжная' : 'Основная'
}

/** Длина как в «Тропах»: `840 м` / `1,2 км`. */
export function formatTopologyLength(meters: number): string {
  if (meters < 1000) return `${Math.round(meters)} м`
  const rounded = Math.round((meters / 1000) * 10) / 10
  return `${rounded.toFixed(1).replace('.', ',')} км`
}

function nodeType(degree: number): GeoType {
  return {
    code: TOPOLOGY_NODE_TYPE_CODE,
    name: 'Узел топологии',
    geometryKind: 'point',
    icon: '',
    color: topologyNodeColor(degree),
    sortOrder: 0,
  }
}

export function topologyNodeFeature(node: TopologyNode): GeoFeature {
  return {
    type: 'Feature',
    id: `node:${node.id}`,
    geometry: { type: 'Point', coordinates: [node.lng, node.lat] },
    properties: {
      id: `node:${node.id}`,
      name: `Узел #${node.id} · степень ${node.degree}`,
      type: nodeType(node.degree),
      author: { id: '', displayName: '', avatarUrl: null },
      createdAt: node.createdAt,
      updatedAt: node.createdAt,
      description: null,
      lengthMeters: null,
      photos: [],
      photoItems: [],
      review: null,
      trip: null,
    },
  }
}

export function topologyEdgeFeature(edge: TopologyEdge): GeoFeature {
  return {
    type: 'Feature',
    id: `edge:${edge.id}`,
    geometry: { type: 'LineString', coordinates: edge.coordinates },
    properties: {
      id: `edge:${edge.id}`,
      name: `Ребро #${edge.id} · ${edge.type.name}`,
      type: edge.type,
      author: { id: '', displayName: '', avatarUrl: null },
      createdAt: edge.createdAt,
      updatedAt: edge.createdAt,
      description: null,
      lengthMeters: edge.lengthMeters,
      photos: [],
      photoItems: [],
      review: null,
      trip: null,
    },
  }
}

/**
 * Все объекты графа для карты. Сначала рёбра, потом узлы: маркеры узлов
 * рисуются поверх линий и их удобнее выбирать.
 */
export function topologyFeatures(
  nodes: readonly TopologyNode[],
  edges: readonly TopologyEdge[],
): GeoFeature[] {
  return [...edges.map(topologyEdgeFeature), ...nodes.map(topologyNodeFeature)]
}

/**
 * Один фиктивный объект по границам всего графа — чтобы карта при первом
 * открытии подвелась к нему (GeoMap умеет `focus` только по одному
 * объекту). На карту он не рисуется: в `features` его нет.
 */
export function topologyFocusFeature(
  edges: readonly TopologyEdge[],
): GeoFeature | null {
  const lines = edges
    .map((edge) => edge.coordinates)
    .filter((coordinates) => coordinates.length >= 2)
  if (lines.length === 0) return null
  const first = edges[0]!
  return {
    type: 'Feature',
    id: 'topology:focus',
    geometry: { type: 'MultiLineString', coordinates: lines },
    properties: {
      id: 'topology:focus',
      name: 'Граф топологии',
      type: first.type,
      author: { id: '', displayName: '', avatarUrl: null },
      createdAt: first.createdAt,
      updatedAt: first.createdAt,
      description: null,
      lengthMeters: null,
      photos: [],
      photoItems: [],
      review: null,
      trip: null,
    },
  }
}

/** Какой объект выбран на карте: `node`, `edge` или ничего. */
export function topologyFeatureKind(id: string): 'node' | 'edge' | null {
  if (id.startsWith('node:')) return 'node'
  if (id.startsWith('edge:')) return 'edge'
  return null
}

/** Id узла или ребра без префикса. */
export function topologyFeatureObjectId(id: string): string {
  const separator = id.indexOf(':')
  return separator === -1 ? id : id.slice(separator + 1)
}

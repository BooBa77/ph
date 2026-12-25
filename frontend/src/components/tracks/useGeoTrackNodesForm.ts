import { computed, reactive, ref } from 'vue'

import type { KmzPoint } from '@/utils/kmz'
import {
  detectTrackContacts,
  resolveTrackSegments,
  type TrackContact,
  type TrackForkSource,
  type TrackLineSource,
  type TrackNetwork,
  type TrackNodeDecision,
} from '@/utils/geo-track-merge'

export interface TrackNodeDraft extends TrackContact {
  decision: TrackNodeDecision
}

/**
 * Секции «Узлы трека» в форме «Новый трек» (25.12.2026).
 *
 * Состояние живёт у страницы, как и секции точек: полный экран пересоздаёт
 * форму через `Teleport`, а решения и геометрия должны сохраняться.
 * Соединение меняет только новый трек — его вершина ставится в выбранную
 * точку существующего трека. Длинные дубли заменяются сегментом
 * существующего трека автоматически. «Не соединять» не двигает вершину.
 */
export function useGeoTrackNodesForm() {
  const baseSegments = ref<KmzPoint[][]>([])
  const sources = ref<TrackLineSource[]>([])
  const nodes = ref<TrackNodeDraft[]>([])
  const activeIndex = ref<number | null>(null)
  const checking = ref(false)
  const error = ref<string | null>(null)

  const pendingCount = computed(
    () => nodes.value.filter((node) => node.decision === null).length,
  )
  const resolvedSegments = computed<KmzPoint[][]>(() => {
    const decisions: Record<string, TrackNodeDecision> = {}
    for (const node of nodes.value) decisions[node.key] = node.decision
    return resolveTrackSegments(
      baseSegments.value,
      nodes.value,
      decisions,
      sources.value,
    )
  })
  const hasSource = computed(() => baseSegments.value.length > 0)

  function setSource(
    segments: readonly (readonly KmzPoint[])[],
    existingSources: readonly TrackLineSource[],
    forks: readonly TrackForkSource[],
    network: TrackNetwork,
  ): void {
    baseSegments.value = segments.map((segment) =>
      segment.map((point) => ({ ...point })),
    )
    sources.value = [...existingSources]
    nodes.value = detectTrackContacts(
      segments,
      existingSources,
      forks,
      network,
    ).map((contact) => ({ ...contact, decision: null }))
    // Все секции узлов изначально свёрнуты, как и секции точек.
    activeIndex.value = null
  }

  function activateNode(index: number): void {
    activeIndex.value = activeIndex.value === index ? null : index
  }

  function setDecision(
    node: TrackNodeDraft,
    decision: Exclude<TrackNodeDecision, null>,
  ): void {
    node.decision = decision
  }

  function reset(): void {
    baseSegments.value = []
    sources.value = []
    nodes.value = []
    activeIndex.value = null
    checking.value = false
    error.value = null
  }

  return reactive({
    baseSegments,
    sources,
    nodes,
    activeIndex,
    checking,
    error,
    pendingCount,
    resolvedSegments,
    hasSource,
    setSource,
    activateNode,
    setDecision,
    reset,
  })
}

export type GeoTrackNodesFormApi = ReturnType<typeof useGeoTrackNodesForm>

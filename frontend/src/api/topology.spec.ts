import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/api/client', () => ({
  apiFetch: vi.fn(),
}))

import { apiFetch } from '@/api/client'
import {
  getTopologyControl,
  listTopologyGraph,
  rebuildTopology,
  topologyQueryString,
} from '@/api/topology'
import type { TopologyGraph } from '@/types/topology'

/**
 * API топологии «Троп» (22.12.2026): сборка запроса и адреса ручек.
 * Пустой фильтр сети/типа — это «ничего», его нельзя терять в URL.
 */
const BBOX = { minLon: 103, minLat: 51, maxLon: 110, maxLat: 56 }

describe('topology api', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('собирает bbox, сети и типы через запятую, пустые фильтры сохраняет', () => {
    const full = new URLSearchParams(
      topologyQueryString({
        bbox: BBOX,
        networks: ['main', 'ski'],
        types: ['trail', 'road'],
      }),
    )
    expect(full.get('bbox')).toBe('103,51,110,56')
    expect(full.get('networks')).toBe('main,ski')
    expect(full.get('types')).toBe('trail,road')

    const empty = new URLSearchParams(
      topologyQueryString({ networks: [], types: [] }),
    )
    expect(empty.has('networks')).toBe(true)
    expect(empty.get('networks')).toBe('')
    expect(empty.has('types')).toBe(true)
    expect(empty.get('types')).toBe('')

    expect(topologyQueryString()).toBe('')
  })

  it('listTopologyGraph без фильтров идёт на /topology, с фильтром — с query', async () => {
    const graph: TopologyGraph = {
      nodes: [],
      edges: [],
      summary: {
        nodes: 0,
        edges: 0,
        lengthMeters: 0,
        networks: [],
        types: [],
      },
      viewer: { isController: false, canRebuild: false },
    }
    vi.mocked(apiFetch).mockResolvedValue(graph)

    await expect(listTopologyGraph()).resolves.toEqual(graph)
    expect(apiFetch).toHaveBeenLastCalledWith('/topology')

    await expect(listTopologyGraph({ networks: ['ski'] })).resolves.toEqual(graph)
    expect(apiFetch).toHaveBeenLastCalledWith('/topology?networks=ski')
  })

  it('контролёрские ручки идут на свои адреса', async () => {
    const control = {
      generatedAt: '2026-12-22T00:00:00.000Z',
      summary: {
        nodes: 0,
        edges: 0,
        lengthMeters: 0,
        networks: [],
        types: [],
      },
      degrees: [],
      selfLoopEdges: 0,
      endNodes: 0,
      branchNodes: 0,
    }
    vi.mocked(apiFetch).mockResolvedValueOnce(control)
    await expect(getTopologyControl()).resolves.toEqual(control)
    expect(apiFetch).toHaveBeenLastCalledWith('/topology/control')

    vi.mocked(apiFetch).mockResolvedValueOnce({ rebuilt: true })
    await expect(rebuildTopology()).resolves.toEqual({ rebuilt: true })
    expect(apiFetch).toHaveBeenLastCalledWith('/topology/rebuild', {
      method: 'POST',
    })
  })
})

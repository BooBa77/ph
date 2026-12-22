import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { ApiError } from '@/api/errors'
import { subscribeTopologyEvents } from '@/api/events'
import {
  getTopologyControl,
  listTopologyGraph,
  rebuildTopology,
} from '@/api/topology'
import { topologyFeatures } from '@/components/tracks/topology-features'
import type { GeoType } from '@/types/geo'
import type { TopologyControl, TopologyGraph } from '@/types/topology'

vi.mock('@/api/topology', () => ({
  listTopologyGraph: vi.fn(),
  getTopologyControl: vi.fn(),
  rebuildTopology: vi.fn(),
}))

vi.mock('@/api/events', () => ({
  subscribeTopologyEvents: vi.fn(() => () => {}),
}))

vi.mock('@/components/tracks/GeoMap.vue', async () => {
  const { defineComponent, h } = await import('vue')

  return {
    default: defineComponent({
      name: 'GeoMap',
      props: {
        features: { type: Array, default: () => [] },
        focus: { type: Object, default: null },
        focusPoint: { type: Object, default: null },
        fullscreen: { type: Boolean, default: false },
        initialView: { type: Object, default: null },
        selected: { type: Object, default: null },
      },
      emits: ['bbox-change', 'view-change', 'select', 'toggle-fullscreen'],
      setup(props) {
        return () =>
          h('div', {
            'data-test': 'topology-map-stub',
            'data-feature-count': String(
              (props.features as unknown[] | undefined)?.length ?? 0,
            ),
            'data-fullscreen': String(props.fullscreen),
            'data-selected': String(
              (props.selected as { id?: string } | null)?.id ?? '',
            ),
          })
      },
    }),
  }
})

import TopologyView from '@/views/tracks/TopologyView.vue'

const TRAIL: GeoType = {
  code: 'trail',
  name: 'Тропка',
  geometryKind: 'line',
  icon: 'route',
  color: '#7c4a21',
  sortOrder: 10,
}

const ROAD: GeoType = {
  code: 'road',
  name: 'Дорога',
  geometryKind: 'line',
  icon: 'road',
  color: '#3f3f46',
  sortOrder: 5,
}

const GRAPH: TopologyGraph = {
  nodes: [
    {
      id: '1',
      network: 'main',
      lng: 80,
      lat: 30,
      degree: 1,
      forkId: null,
      createdAt: '2026-12-22T00:00:00.000Z',
    },
    {
      id: '2',
      network: 'main',
      lng: 80.1,
      lat: 30,
      degree: 2,
      forkId: null,
      createdAt: '2026-12-22T00:00:00.000Z',
    },
    {
      id: '3',
      network: 'main',
      lng: 80.2,
      lat: 30,
      degree: 3,
      forkId: '5',
      createdAt: '2026-12-22T00:00:00.000Z',
    },
  ],
  edges: [
    {
      id: '11',
      network: 'main',
      nodeAId: '1',
      nodeBId: '2',
      type: TRAIL,
      lengthMeters: 1200,
      coordinates: [
        [80, 30],
        [80.1, 30],
      ],
      createdAt: '2026-12-22T00:00:00.000Z',
    },
    {
      id: '12',
      network: 'main',
      nodeAId: '2',
      nodeBId: '3',
      type: ROAD,
      lengthMeters: 500,
      coordinates: [
        [80.1, 30],
        [80.2, 30],
      ],
      createdAt: '2026-12-22T00:00:00.000Z',
    },
  ],
  summary: {
    nodes: 3,
    edges: 2,
    lengthMeters: 1700,
    networks: [
      { network: 'main', nodes: 3, edges: 2, lengthMeters: 1700 },
      { network: 'ski', nodes: 0, edges: 0, lengthMeters: 0 },
    ],
    types: [
      { type: ROAD, edges: 1, lengthMeters: 500 },
      { type: TRAIL, edges: 1, lengthMeters: 1200 },
    ],
  },
  viewer: { isController: false, canRebuild: false },
}

const CONTROL: TopologyControl = {
  generatedAt: '2026-12-22T00:00:00.000Z',
  summary: GRAPH.summary,
  degrees: [
    { degree: 1, nodes: 1 },
    { degree: 2, nodes: 1 },
    { degree: 3, nodes: 1 },
  ],
  selfLoopEdges: 0,
  endNodes: 1,
  branchNodes: 1,
}

async function mountView(mode: 'author' | 'control' = 'author') {
  const wrapper = mount(TopologyView, {
    props: { mode },
    global: {
      stubs: { RouterLink: true },
    },
  })
  await flushPromises()
  return wrapper
}

describe('TopologyView', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(listTopologyGraph).mockResolvedValue(GRAPH)
    vi.mocked(getTopologyControl).mockResolvedValue(CONTROL)
    vi.mocked(rebuildTopology).mockResolvedValue({ rebuilt: true })
    vi.mocked(subscribeTopologyEvents).mockReturnValue(() => {})
  })

  it('экран автора: сводка, карта, фильтр сетей и подписка на SSE', async () => {
    const wrapper = await mountView('author')

    expect(listTopologyGraph).toHaveBeenCalledWith({
      networks: ['main', 'ski'],
    })
    expect(wrapper.get('[data-test="topology-summary-nodes"]').text()).toBe('3')
    expect(wrapper.get('[data-test="topology-summary-edges"]').text()).toBe('2')
    expect(wrapper.get('[data-test="topology-summary-length"]').text()).toBe(
      '1,7 км',
    )
    expect(
      wrapper.get('[data-test="topology-network-summary-main"]').text(),
    ).toContain('Основная: 3 узлов, 2 рёбер')
    expect(
      wrapper
        .get('[data-test="topology-map-stub"]')
        .attributes('data-feature-count'),
    ).toBe('5')
    expect(subscribeTopologyEvents).toHaveBeenCalledTimes(1)
    // Обычному автору контролёрский вход не показывается.
    expect(wrapper.find('[data-test="topology-control-link"]').exists()).toBe(
      false,
    )

    await wrapper.get('[data-test="topology-network-main"]').setValue(false)
    await flushPromises()
    expect(listTopologyGraph).toHaveBeenLastCalledWith({
      networks: ['ski'],
    })
  })

  it('выбор ребра и узла показывает карточку, выбор снимается', async () => {
    const wrapper = await mountView('author')
    const features = topologyFeatures(GRAPH.nodes, GRAPH.edges)
    const map = wrapper.findComponent({ name: 'GeoMap' })

    map.vm.$emit(
      'select',
      features.find((feature) => feature.id === 'edge:11'),
    )
    await flushPromises()
    expect(wrapper.get('[data-test="topology-selection"]').text()).toContain(
      'Ребро #11',
    )
    expect(wrapper.get('[data-test="topology-selection"]').text()).toContain(
      'Тропка',
    )
    expect(wrapper.get('[data-test="topology-selection"]').text()).toContain(
      '1,2 км',
    )
    expect(wrapper.get('[data-test="topology-map-stub"]').attributes('data-selected')).toBe(
      'edge:11',
    )

    map.vm.$emit(
      'select',
      features.find((feature) => feature.id === 'node:3'),
    )
    await flushPromises()
    expect(wrapper.get('[data-test="topology-selection"]').text()).toContain(
      'Узел #3',
    )
    expect(wrapper.get('[data-test="topology-selection"]').text()).toContain(
      'Степень',
    )
    expect(wrapper.get('[data-test="topology-selection"]').text()).toContain(
      '#5',
    )

    await wrapper.get('[data-test="topology-selection-close"]').trigger('click')
    expect(wrapper.get('[data-test="topology-selection"]').text()).toContain(
      'Выберите узел или ребро',
    )
  })

  it('SSE-кадр перечитывает граф', async () => {
    await mountView('author')
    expect(listTopologyGraph).toHaveBeenCalledTimes(1)

    const onEvent = vi.mocked(subscribeTopologyEvents).mock.calls[0]?.[0]
    expect(typeof onEvent).toBe('function')
    onEvent?.({ scope: 'graph', actorId: 'u-1', at: '2026-12-22T00:00:01Z' })
    await flushPromises()

    expect(listTopologyGraph).toHaveBeenCalledTimes(2)
  })

  it('топограф видит ссылку на экран контролёра', async () => {
    vi.mocked(listTopologyGraph).mockResolvedValue({
      ...GRAPH,
      viewer: { isController: true, canRebuild: true },
    })
    const wrapper = await mountView('author')
    expect(wrapper.find('[data-test="topology-control-link"]').exists()).toBe(
      true,
    )
  })

  it('экран контролёра: диагностика и ручная пересборка', async () => {
    const wrapper = await mountView('control')

    expect(getTopologyControl).toHaveBeenCalledTimes(1)
    expect(listTopologyGraph).toHaveBeenCalledTimes(1)
    const panel = wrapper.get('[data-test="topology-control-panel"]').text()
    expect(panel).toContain('Концов (степень 1): 1')
    expect(panel).toContain('Ветвлений (степень ≥ 3): 1')
    expect(panel).toContain('Петель: 0')
    expect(panel).toContain('1 — 1, 2 — 1, 3 — 1')

    await wrapper.get('[data-test="topology-rebuild"]').trigger('click')
    await flushPromises()

    expect(rebuildTopology).toHaveBeenCalledTimes(1)
    expect(getTopologyControl).toHaveBeenCalledTimes(2)
    expect(listTopologyGraph).toHaveBeenCalledTimes(2)
    expect(
      wrapper.get('[data-test="topology-rebuild-notice"]').text(),
    ).toContain('Граф пересобран')
  })

  it('экран контролёра без прав показывает отказ и не читает граф', async () => {
    vi.mocked(getTopologyControl).mockRejectedValueOnce(
      new ApiError(403, 'Экран контролёра доступен только топографам'),
    )
    const wrapper = await mountView('control')

    expect(wrapper.find('[data-test="topology-denied"]').exists()).toBe(true)
    expect(wrapper.get('[data-test="topology-denied"]').text()).toContain(
      'только топографам',
    )
    expect(listTopologyGraph).not.toHaveBeenCalled()
    expect(subscribeTopologyEvents).not.toHaveBeenCalled()
  })

  it('полный экран прячет боковую карточку', async () => {
    const wrapper = await mountView('author')
    const map = wrapper.findComponent({ name: 'GeoMap' })
    expect(wrapper.find('[data-test="topology-selection"]').exists()).toBe(true)

    map.vm.$emit('toggle-fullscreen')
    await flushPromises()
    expect(
      wrapper.get('[data-test="topology-map-stub"]').attributes('data-fullscreen'),
    ).toBe('true')
    expect(wrapper.find('[data-test="topology-selection"]').exists()).toBe(false)

    map.vm.$emit('toggle-fullscreen')
    await flushPromises()
    expect(wrapper.find('[data-test="topology-selection"]').exists()).toBe(true)
  })
})

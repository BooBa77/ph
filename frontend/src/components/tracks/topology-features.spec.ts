import { describe, expect, it } from 'vitest'

import {
  TOPOLOGY_NODE_TYPE_CODE,
  formatTopologyLength,
  topologyEdgeFeature,
  topologyFeatureKind,
  topologyFeatureObjectId,
  topologyFeatures,
  topologyFocusFeature,
  topologyNetworkLabel,
  topologyNodeColor,
  topologyNodeFeature,
} from '@/components/tracks/topology-features'
import type { GeoType } from '@/types/geo'
import type { TopologyEdge, TopologyNode } from '@/types/topology'

const TRAIL: GeoType = {
  code: 'trail',
  name: 'Тропка',
  geometryKind: 'line',
  icon: 'route',
  color: '#7c4a21',
  sortOrder: 10,
}

function node(id: string, degree: number): TopologyNode {
  return {
    id,
    network: 'main',
    lng: 80.1,
    lat: 30.2,
    degree,
    forkId: null,
    createdAt: '2026-12-22T00:00:00.000Z',
  }
}

function edge(id: string): TopologyEdge {
  return {
    id,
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
  }
}

describe('преобразование топологии в объекты карты', () => {
  it('цвет узла зависит от степени: конец, проходной, ветвление', () => {
    expect(topologyNodeColor(1)).toBe('#0ea5e9')
    expect(topologyNodeColor(2)).toBe('#64748b')
    expect(topologyNodeColor(3)).toBe('#f59e0b')
    expect(topologyNodeColor(12)).toBe('#f59e0b')
  })

  it('узел и ребро получают понятные id с префиксом и свои свойства', () => {
    const nodeFeature = topologyNodeFeature(node('7', 3))
    expect(nodeFeature.id).toBe('node:7')
    expect(nodeFeature.geometry).toEqual({
      type: 'Point',
      coordinates: [80.1, 30.2],
    })
    expect(nodeFeature.properties.type.code).toBe(TOPOLOGY_NODE_TYPE_CODE)
    expect(nodeFeature.properties.type.color).toBe('#f59e0b')
    expect(nodeFeature.properties.name).toContain('степень 3')
    expect(nodeFeature.properties.lengthMeters).toBeNull()

    const edgeFeature = topologyEdgeFeature(edge('11'))
    expect(edgeFeature.id).toBe('edge:11')
    expect(edgeFeature.geometry).toEqual({
      type: 'LineString',
      coordinates: [
        [80, 30],
        [80.1, 30],
      ],
    })
    expect(edgeFeature.properties.type).toBe(TRAIL)
    expect(edgeFeature.properties.lengthMeters).toBe(1200)
    expect(edgeFeature.properties.name).toContain('Тропка')
  })

  it('рёбра идут перед узлами, чтобы маркеры были поверх линий', () => {
    const features = topologyFeatures(
      [node('1', 1), node('2', 2)],
      [edge('11')],
    )
    expect(features.map((feature) => feature.id)).toEqual([
      'edge:11',
      'node:1',
      'node:2',
    ])
  })

  it('focus-объект охватывает все рёбра, пустой граф — null', () => {
    const focus = topologyFocusFeature([edge('11'), edge('12')])
    expect(focus?.id).toBe('topology:focus')
    expect(focus?.geometry).toEqual({
      type: 'MultiLineString',
      coordinates: [
        [
          [80, 30],
          [80.1, 30],
        ],
        [
          [80, 30],
          [80.1, 30],
        ],
      ],
    })
    expect(topologyFocusFeature([])).toBeNull()
  })

  it('по id определяется вид объекта и его id без префикса', () => {
    expect(topologyFeatureKind('node:5')).toBe('node')
    expect(topologyFeatureKind('edge:9')).toBe('edge')
    expect(topologyFeatureKind('5')).toBeNull()
    expect(topologyFeatureObjectId('node:5')).toBe('5')
    expect(topologyFeatureObjectId('edge:9')).toBe('9')
    expect(topologyFeatureObjectId('9')).toBe('9')
  })

  it('длина форматируется как в «Тропах» и сети называются по-русски', () => {
    expect(formatTopologyLength(840)).toBe('840 м')
    expect(formatTopologyLength(1200)).toBe('1,2 км')
    expect(formatTopologyLength(1000)).toBe('1,0 км')
    expect(topologyNetworkLabel('main')).toBe('Основная')
    expect(topologyNetworkLabel('ski')).toBe('Лыжная')
  })
})

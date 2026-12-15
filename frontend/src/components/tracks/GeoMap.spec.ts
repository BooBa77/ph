import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { GeoFeature } from '@/types/geo'

/**
 * Карта гео-объектов (15.12.2026).
 *
 * Leaflet в jsdom не работает (нет размеров и тайлов), поэтому здесь
 * подменён небольшим двойником: он запоминает вызовы, а тест сам дёргает
 * обработчики клика и moveend. Проверяем то, что действительно наше:
 * подложки с атрибуцией, отрисовку точек/линий и события наружу.
 */
const leaflet = vi.hoisted(() => {
  const handlers = new Map<string, () => void>()

  const map = {
    on: vi.fn((event: string, handler: () => void) => {
      handlers.set(event, handler)
    }),
    getBounds: vi.fn(() => ({
      getWest: () => 103,
      getSouth: () => 51,
      getEast: () => 110,
      getNorth: () => 56,
    })),
    invalidateSize: vi.fn(),
    remove: vi.fn(),
  }

  const layerGroup = {
    clearLayers: vi.fn(),
    addTo: vi.fn(),
  }
  layerGroup.addTo.mockReturnValue(layerGroup)

  const circleMarker = vi.fn((coords: unknown, options: unknown) => {
    const marker = {
      coords,
      options,
      handler: null as null | (() => void),
      bindTooltip: vi.fn(),
      on: vi.fn((event: string, handler: () => void) => {
        if (event === 'click') marker.handler = handler
        return marker
      }),
      addTo: vi.fn(),
    }
    marker.addTo.mockReturnValue(marker)
    return marker
  })

  const polyline = vi.fn((points: unknown, options: unknown) => {
    const line = {
      points,
      options,
      handler: null as null | (() => void),
      on: vi.fn((event: string, handler: () => void) => {
        if (event === 'click') line.handler = handler
        return line
      }),
      addTo: vi.fn(),
    }
    line.addTo.mockReturnValue(line)
    return line
  })

  const tileLayer = vi.fn((url: string, options: unknown) => ({
    url,
    options,
    addTo: vi.fn(),
  }))

  const layersControl = { addTo: vi.fn() }

  const L = {
    map: vi.fn(() => map),
    tileLayer,
    control: {
      layers: vi.fn(() => layersControl),
    },
    layerGroup: vi.fn(() => layerGroup),
    circleMarker,
    polyline,
  }

  return {
    L,
    map,
    handlers,
    layerGroup,
    circleMarker,
    polyline,
    tileLayer,
    layersControl,
  }
})

vi.mock('leaflet', () => ({ default: leaflet.L }))

import GeoMap from '@/components/tracks/GeoMap.vue'

function feature(overrides: Partial<GeoFeature> = {}): GeoFeature {
  return {
    type: 'Feature',
    id: '1',
    geometry: { type: 'Point', coordinates: [106.9, 53.05] },
    properties: {
      id: '1',
      name: 'Изба',
      type: {
        code: 'hut',
        name: 'Изба',
        geometryKind: 'point',
        icon: 'home',
        color: '#92400e',
        sortOrder: 40,
      },
      author: { id: 'u1', displayName: 'Ирина', avatarUrl: null },
      createdAt: '2026-11-21T01:30:00.000Z',
      updatedAt: '2026-11-21T01:30:00.000Z',
      description: 'Тёплая изба',
      photos: [],
      photoItems: [],
      review: null,
    },
    ...overrides,
  }
}

describe('GeoMap', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    leaflet.handlers.clear()
  })

  it('поднимает OSM и OpenTopoMap с обязательной атрибуцией', () => {
    mount(GeoMap, { props: { features: [] } })

    expect(leaflet.tileLayer).toHaveBeenCalledWith(
      'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
      expect.objectContaining({
        attribution: expect.stringContaining('OpenStreetMap'),
      }),
    )
    expect(leaflet.tileLayer).toHaveBeenCalledWith(
      'https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png',
      expect.objectContaining({
        attribution: expect.stringContaining('OpenTopoMap'),
      }),
    )
    expect(leaflet.L.control.layers).toHaveBeenCalled()
  })

  it('при старте сообщает bbox окна наружу', () => {
    const wrapper = mount(GeoMap, { props: { features: [] } })

    expect(wrapper.emitted('bbox-change')?.[0]).toEqual([
      { minLon: 103, minLat: 51, maxLon: 110, maxLat: 56 },
    ])
  })

  it('рисует точку кружком и линию полилинией, клик отдаёт объект', async () => {
    const point = feature()
    const line = feature({
      id: '2',
      geometry: {
        type: 'LineString',
        coordinates: [
          [105.07, 51.87],
          [105.25, 51.88],
        ],
      },
      properties: {
        ...feature().properties,
        id: '2',
        name: 'Тропа <берег>',
        type: {
          code: 'trail',
          name: 'Тропа',
          geometryKind: 'line',
          icon: 'route',
          color: '#b45309',
          sortOrder: 10,
        },
      },
    })

    const wrapper = mount(GeoMap, { props: { features: [point, line] } })

    expect(leaflet.circleMarker).toHaveBeenCalledWith(
      [53.05, 106.9],
      expect.objectContaining({ fillColor: '#92400e' }),
    )
    expect(leaflet.polyline).toHaveBeenCalledWith(
      [
        [51.87, 105.07],
        [51.88, 105.25],
      ],
      expect.objectContaining({ color: '#b45309' }),
    )

    // Имя с угловыми скобками в подсказку попадает экранированным.
    const marker = leaflet.circleMarker.mock.results[0]?.value as {
      bindTooltip: ReturnType<typeof vi.fn>
      handler: null | (() => void)
    }
    expect(marker.bindTooltip.mock.calls[0]?.[0]).toBe('Изба')

    const lineMock = leaflet.polyline.mock.results[0]?.value as {
      handler: null | (() => void)
    }
    lineMock.handler?.()

    const selected = wrapper.emitted('select')?.[0]?.[0] as GeoFeature
    expect(selected.id).toBe('2')
  })

  it('после pan/zoom отдаёт новый bbox', async () => {
    const wrapper = mount(GeoMap, { props: { features: [] } })
    const moveEnd = leaflet.handlers.get('moveend')
    expect(moveEnd).toBeTypeOf('function')

    moveEnd?.()
    await flushPromises()

    const events = wrapper.emitted('bbox-change') ?? []
    expect(events.length).toBe(2)
    expect(events[1]?.[0]).toEqual({
      minLon: 103,
      minLat: 51,
      maxLon: 110,
      maxLat: 56,
    })
  })

  it('кнопка включает и выключает полноэкранный режим карты', async () => {
    const wrapper = mount(GeoMap, { props: { features: [] } })
    expect(wrapper.find('[data-test="geo-map"]').classes()).not.toContain(
      'fixed',
    )

    await wrapper.find('[data-test="geo-fullscreen"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-test="geo-map"]').classes()).toContain('fixed')
    expect(leaflet.map.invalidateSize).toHaveBeenCalled()
    expect(wrapper.find('[data-test="geo-fullscreen"]').text()).toBe('Свернуть')

    await wrapper.find('[data-test="geo-fullscreen"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-test="geo-map"]').classes()).not.toContain(
      'fixed',
    )
  })

  it('при смене features перерисовывает слой', async () => {
    const wrapper = mount(GeoMap, { props: { features: [] } })
    const clearBefore = leaflet.layerGroup.clearLayers.mock.calls.length

    await wrapper.setProps({ features: [feature()] })

    expect(leaflet.layerGroup.clearLayers.mock.calls.length).toBeGreaterThan(
      clearBefore,
    )
    expect(leaflet.circleMarker).toHaveBeenCalledTimes(1)
  })
})

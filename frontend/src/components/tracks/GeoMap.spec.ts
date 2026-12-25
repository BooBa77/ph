import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { GeoFeature, GeoForkMarker } from '@/types/geo'

/**
 * Карта гео-объектов (15.12.2026; иконки точек и полноэкранный режим —
 * 16.12.2026).
 *
 * Leaflet в jsdom не работает, поэтому подменён небольшим двойником.
 * Проверяем: подложки с атрибуцией, иконки точек через divIcon по `icon`
 * (и прежний кружок для неизвестного/пустого), линии, события наружу и
 * кнопку полноэкранного режима (состояние теперь на странице).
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
    getCenter: vi.fn(() => ({ lat: 53.5, lng: 106.5 })),
    getZoom: vi.fn(() => 6),
    invalidateSize: vi.fn(),
    remove: vi.fn(),
    setView: vi.fn(),
    fitBounds: vi.fn(),
  }

  const layerGroup = {
    clearLayers: vi.fn(),
    addTo: vi.fn(),
  }
  layerGroup.addTo.mockReturnValue(layerGroup)

  const clickable = (
    coords: unknown,
    options: unknown,
  ): {
    coords: unknown
    options: unknown
    handler: null | (() => void)
    bindTooltip: ReturnType<typeof vi.fn>
    on: ReturnType<typeof vi.fn>
    addTo: ReturnType<typeof vi.fn>
  } => {
    const item = {
      coords,
      options,
      handler: null as null | (() => void),
      bindTooltip: vi.fn(),
      on: vi.fn((event: string, handler: () => void) => {
        if (event === 'click') item.handler = handler
        return item
      }),
      addTo: vi.fn(),
    }
    item.addTo.mockReturnValue(item)
    return item
  }

  const circleMarker = vi.fn((coords: unknown, options: unknown) =>
    clickable(coords, options),
  )
  const marker = vi.fn((coords: unknown, options: unknown) =>
    clickable(coords, options),
  )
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
  const divIcon = vi.fn((options: unknown) => ({ options }))
  const latLngBounds = vi.fn((points: unknown) => ({ points }))

  const L = {
    map: vi.fn(() => map),
    tileLayer,
    control: {
      layers: vi.fn(() => layersControl),
    },
    layerGroup: vi.fn(() => layerGroup),
    circleMarker,
    marker,
    polyline,
    divIcon,
    latLngBounds,
  }

  return {
    L,
    map,
    handlers,
    layerGroup,
    circleMarker,
    marker,
    polyline,
    tileLayer,
    layersControl,
    divIcon,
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
      lengthMeters: null,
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

  it('точку с известной иконкой рисует divIcon, линию — полилинией', () => {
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
        lengthMeters: 1000,
      },
    })

    const wrapper = mount(GeoMap, { props: { features: [point, line] } })

    expect(leaflet.divIcon).toHaveBeenCalledWith(
      expect.objectContaining({
        html: expect.stringContaining('<svg'),
        iconSize: [32, 32],
      }),
    )
    const iconHtml = String(
      (leaflet.divIcon.mock.calls[0]?.[0] as { html: string }).html,
    )
    expect(iconHtml).toContain('border:2px solid #92400e')
    expect(iconHtml).toContain('stroke-width="2"')
    expect(leaflet.marker).toHaveBeenCalledWith(
      [53.05, 106.9],
      expect.anything(),
    )
    expect(leaflet.circleMarker).not.toHaveBeenCalled()
    expect(leaflet.polyline).toHaveBeenCalledWith(
      [
        [51.87, 105.07],
        [51.88, 105.25],
      ],
      expect.objectContaining({ color: '#b45309' }),
    )

    const markerMock = leaflet.marker.mock.results[0]?.value as {
      bindTooltip: ReturnType<typeof vi.fn>
      handler: null | (() => void)
    }
    expect(markerMock.bindTooltip.mock.calls[0]?.[0]).toBe('Изба')

    const lineMock = leaflet.polyline.mock.results[0]?.value as {
      handler: null | (() => void)
    }
    lineMock.handler?.()
    const selected = wrapper.emitted('select')?.[0]?.[0] as GeoFeature
    expect(selected.id).toBe('2')
  })

  it('линии: дороги 6, заросшая пунктиром, тропка точками, лыжня с казингом', () => {
    const line = (
      code: string,
      color: string,
      name: string,
    ): GeoFeature => ({
      ...feature({
        geometry: {
          type: 'LineString',
          coordinates: [
            [105.07, 51.87],
            [105.25, 51.88],
          ],
        },
        properties: {
          ...feature().properties,
          id: code,
          name,
          type: {
            code,
            name,
            geometryKind: 'line',
            icon: 'route',
            color,
            sortOrder: 10,
          },
          lengthMeters: 1000,
        },
      }),
      id: code,
    })

    mount(GeoMap, {
      props: {
        features: [
          line('road', '#3f3f46', 'Дорога'),
          line('overgrown_road', '#3f3f46', 'Дорога заросшая'),
          line('trail', '#7c4a21', 'Тропка'),
          line('ski_track', '#6b7280', 'Лыжня'),
        ],
      },
    })

    const calls = leaflet.polyline.mock.calls as Array<
      [unknown, Record<string, unknown>]
    >

    const roads = calls.filter((call) => call[1].color === '#3f3f46')
    expect(roads).toHaveLength(2)
    expect(
      roads.some((call) => call[1].weight === 6 && call[1].dashArray === undefined),
    ).toBe(true)
    expect(
      roads.some(
        (call) =>
          call[1].weight === 6 &&
          call[1].dashArray === '12 8' &&
          call[1].lineCap === 'butt',
      ),
    ).toBe(true)

    expect(
      calls.some(
        (call) =>
          call[1].color === '#7c4a21' &&
          call[1].weight === 4 &&
          call[1].dashArray === '0.1 8' &&
          call[1].lineCap === 'round',
      ),
    ).toBe(true)

    const casing = calls.findIndex((call) => call[1].color === '#6b7280')
    const skiInner = calls.findIndex((call) => call[1].color === '#ffffff')
    expect(casing).toBeGreaterThanOrEqual(0)
    expect(skiInner).toBeGreaterThan(casing)
    expect(calls[casing]?.[1]).toMatchObject({ weight: 6 })
    // Внутренняя белая «Лыжня» — 2 (правка владельца 19.12.2026).
    expect(calls[skiInner]?.[1]).toMatchObject({ weight: 2 })
  })

  it('неизвестная или пустая иконка точки — прежний цветной кружок', () => {
    const unknown = feature({
      properties: {
        ...feature().properties,
        name: 'Неизвестная точка',
        type: {
          ...feature().properties.type,
          code: 'custom',
          icon: 'unknown-icon',
        },
      },
    })
    mount(GeoMap, { props: { features: [unknown] } })

    expect(leaflet.divIcon).not.toHaveBeenCalled()
    expect(leaflet.circleMarker).toHaveBeenCalledWith(
      [53.05, 106.9],
      expect.objectContaining({ fillColor: '#92400e' }),
    )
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

    // Центр и зум тоже уходят наверх — для восстановления состояния.
    const views = wrapper.emitted('view-change') ?? []
    expect(views[views.length - 1]?.[0]).toEqual({
      bbox: { minLon: 103, minLat: 51, maxLon: 110, maxLat: 56 },
      center: [53.5, 106.5],
      zoom: 6,
    })
  })

  it('восстанавливает сохранённые центр и зум карты', () => {
    mount(GeoMap, {
      props: {
        features: [],
        initialView: { center: [52.1, 104.2], zoom: 11 },
      },
    })

    expect(leaflet.L.map).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ center: [52.1, 104.2], zoom: 11 }),
    )
  })

  it('кнопка сообщает о переключении полноэкранного режима наружу', async () => {
    const wrapper = mount(GeoMap, { props: { features: [] } })
    expect(wrapper.find('[data-test="geo-map"]').classes()).not.toContain(
      'fixed',
    )

    await wrapper.find('[data-test="geo-fullscreen"]').trigger('click')
    expect(wrapper.emitted('toggle-fullscreen')).toHaveLength(1)

    await wrapper.setProps({ fullscreen: true })
    await flushPromises()
    expect(wrapper.find('[data-test="geo-map"]').classes()).toContain('h-full')
    expect(leaflet.map.invalidateSize).toHaveBeenCalled()
    expect(wrapper.find('[data-test="geo-fullscreen"]').text()).toBe(
      'Вернуться на сайт',
    )
  })

  it('мини-карта точки: ниже обычной, без зума, слоёв и кнопки полного экрана', () => {
    const wrapper = mount(GeoMap, { props: { features: [], mini: true } })

    expect(wrapper.find('[data-test="geo-map"]').classes()).toContain(
      'aspect-square',
    )
    expect(wrapper.find('[data-test="geo-fullscreen"]').exists()).toBe(false)
    expect(leaflet.L.control.layers).not.toHaveBeenCalled()
    expect(leaflet.L.map).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ zoomControl: false }),
    )
  })

  it('мини-карта точки и узла — максимальный зум, у узла кольцо в точке', () => {
    mount(GeoMap, {
      props: {
        features: [],
        mini: true,
        focusPoint: { lat: 10.25, lng: 60.5 },
        focusPointMarker: true,
      },
    })

    expect(leaflet.map.setView).toHaveBeenCalledWith([10.25, 60.5], 19)
    expect(leaflet.circleMarker).toHaveBeenCalledWith(
      [10.25, 60.5],
      expect.objectContaining({ color: '#f59e0b' }),
    )
  })

  it('выбранный объект — красная мигающая подсветка, снимается при сбросе выбора', async () => {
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
        name: 'Тропка',
        type: {
          code: 'trail',
          name: 'Тропка',
          geometryKind: 'line',
          icon: 'route',
          color: '#7c4a21',
          sortOrder: 10,
        },
        lengthMeters: 1000,
      },
    })

    const wrapper = mount(GeoMap, {
      props: { features: [point, line], selected: line },
    })

    const lineCalls = leaflet.polyline.mock.calls as Array<
      [unknown, Record<string, unknown>]
    >
    const highlightLine = lineCalls.find(
      (call) => call[1].color === '#ef4444',
    )
    expect(highlightLine?.[1]).toMatchObject({
      className: 'geo-selected-line',
      interactive: false,
      weight: 8,
    })
    expect(
      (leaflet.circleMarker.mock.calls as Array<
        [unknown, Record<string, unknown>]
      >).some((call) => call[1].className === 'geo-selected-pulse'),
    ).toBe(false)

    await wrapper.setProps({ selected: point })
    const ring = (leaflet.circleMarker.mock.calls as Array<
      [unknown, Record<string, unknown>]
    >).find((call) => call[1].className === 'geo-selected-pulse')
    expect(ring?.[0]).toEqual([53.05, 106.9])
    expect(ring?.[1]).toMatchObject({
      color: '#ef4444',
      interactive: false,
    })

    const pulseCount = () =>
      (leaflet.circleMarker.mock.calls as Array<
        [unknown, Record<string, unknown>]
      >).filter((call) => call[1].className === 'geo-selected-pulse').length
    expect(pulseCount()).toBe(1)

    await wrapper.setProps({ selected: null })
    expect(pulseCount()).toBe(1)
  })

  it('при смене features перерисовывает слой', async () => {
    const wrapper = mount(GeoMap, { props: { features: [] } })
    const clearBefore = leaflet.layerGroup.clearLayers.mock.calls.length

    await wrapper.setProps({ features: [feature()] })

    expect(leaflet.layerGroup.clearLayers.mock.calls.length).toBeGreaterThan(
      clearBefore,
    )
    expect(leaflet.marker).toHaveBeenCalledTimes(1)
  })

  it('черновые точки из KMZ — красные шарики с номером, клик открывает секцию', async () => {
    const wrapper = mount(GeoMap, {
      props: {
        features: [],
        draftPoints: [
          { lat: 10.3, lng: 60.3 },
          { lat: 10.4, lng: 60.4 },
        ],
        draftActiveIndex: 0,
      },
    })

    const draftIcons = leaflet.divIcon.mock.calls.map(
      (call) => call[0] as { html: string },
    )
    expect(draftIcons).toHaveLength(2)
    expect(draftIcons[0]?.html).toContain('geo-draft-marker is-active')
    expect(draftIcons[0]?.html).toContain('>1<')
    expect(draftIcons[1]?.html).toContain('geo-draft-marker')
    expect(draftIcons[1]?.html).not.toContain('is-active')
    expect(draftIcons[1]?.html).toContain('>2<')
    expect(leaflet.marker).toHaveBeenCalledWith(
      [10.3, 60.3],
      expect.objectContaining({ title: 'Точка 1' }),
    )
    expect(leaflet.circleMarker).not.toHaveBeenCalled()

    const draftMarker = leaflet.marker.mock.results[1]?.value as {
      handler: null | (() => void)
    }
    draftMarker.handler?.()
    expect(wrapper.emitted('draft-point-click')?.[0]).toEqual([1])

    await wrapper.setProps({ draftActiveIndex: 1 })
    expect(leaflet.map.setView).toHaveBeenCalledWith([10.4, 60.4], 6)
    expect(leaflet.map.fitBounds).not.toHaveBeenCalled()

    // Новый набор точек (загрузка файла) — карта показывает все сразу.
    await wrapper.setProps({
      draftPoints: [
        { lat: 11, lng: 61 },
        { lat: 12, lng: 62 },
        { lat: 13, lng: 63 },
      ],
    })
    expect(leaflet.map.fitBounds).toHaveBeenCalled()

    // Смена размера карты (полный экран) снова показывает все черновые точки.
    const fitCalls = leaflet.map.fitBounds.mock.calls.length
    await wrapper.setProps({ fullscreen: true })
    await flushPromises()
    expect(leaflet.map.invalidateSize).toHaveBeenCalled()
    expect(leaflet.map.fitBounds.mock.calls.length).toBe(fitCalls + 1)
  })

  it('заполненная черновая точка зелёная, активная — с янтарным кольцом', () => {
    mount(GeoMap, {
      props: {
        features: [],
        draftPoints: [
          { lat: 10.3, lng: 60.3, filled: true },
          { lat: 10.4, lng: 60.4, filled: false },
        ],
        draftActiveIndex: 0,
      },
    })

    const icons = leaflet.divIcon.mock.calls.map(
      (call) => call[0] as { html: string },
    )
    expect(icons[0]?.html).toContain('geo-draft-marker is-filled is-active')
    expect(icons[1]?.html).not.toContain('is-filled')
  })

  it('линия добавляемого трека рисуется до публикации', () => {
    mount(GeoMap, {
      props: {
        features: [],
        draftLine: [
          [
            { lat: 10, lng: 60 },
            { lat: 11, lng: 61 },
          ],
        ],
      },
    })

    expect(leaflet.polyline).toHaveBeenCalledWith(
      [
        [10, 60],
        [11, 61],
      ],
      expect.objectContaining({ color: '#2563eb', interactive: false }),
    )
  })

  it('развилки — X в круге, пересекающая линия пунктиром, клик отдаёт select-fork', async () => {
    const fork: GeoForkMarker = {
      id: '501',
      trackId: '2',
      arms: 5,
      lng: 105.2,
      lat: 51.9,
      description: 'Развилка на тропу',
      photoUrl: null,
      createdAt: '2026-12-26T00:00:00.000Z',
    }
    const wrapper = mount(GeoMap, { props: { features: [], forks: [fork] } })

    const icons = leaflet.divIcon.mock.calls.map(
      (call) => call[0] as { html: string },
    )
    const forkHtml = icons.find((icon) => icon.html.includes('geo-fork-marker'))
    expect(forkHtml?.html).toContain('<circle')
    expect(forkHtml?.html).toContain('stroke-dasharray')

    const marker = leaflet.marker.mock.results.at(-1)?.value as {
      handler: null | (() => void)
      bindTooltip: ReturnType<typeof vi.fn>
    }
    expect(marker.bindTooltip.mock.calls[0]?.[0]).toContain('5 лучей')
    marker.handler?.()
    expect(wrapper.emitted('select-fork')?.[0]?.[0]).toEqual(fork)

    await wrapper.setProps({ selectedFork: '501' })
    const activeIcons = leaflet.divIcon.mock.calls.map(
      (call) => call[0] as { html: string },
    )
    expect(
      activeIcons.some(
        (icon) =>
          icon.html.includes('geo-fork-marker is-active') &&
          icon.html.includes('stroke-dasharray'),
      ),
    ).toBe(true)
  })
})

import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { GeoFeature, GeoFeatureCollection, GeoType } from '@/types/geo'

/**
 * Страница «Треки и маршруты» (15.12.2026).
 *
 * Здесь проверяем поведение страницы, а не Leaflet: карта подменена
 * заглушкой, которая сразу сообщает bbox и умеет эмитить выбор объекта.
 * API тоже подменён — проверяются вызовы с bbox и фильтром типов,
 * карточка, число объектов, предупреждение о большом экспорте и скачивание
 * GPX с именем файла.
 */
const testData = vi.hoisted(() => ({
  bbox: { minLon: 103, minLat: 51, maxLon: 110, maxLat: 56 },
}))

vi.mock('@/components/tracks/GeoMap.vue', async () => {
  const { defineComponent, h, onMounted } = await import('vue')

  return {
    default: defineComponent({
      name: 'GeoMap',
      props: {
        features: { type: Array, default: () => [] },
      },
      emits: ['bbox-change', 'select'],
      setup(_props, { emit }) {
        onMounted(() => emit('bbox-change', testData.bbox))
        return () => h('div', { 'data-test': 'geo-map-stub' })
      },
    }),
  }
})

vi.mock('@/api/geo', () => ({
  listGeoTypes: vi.fn(),
  listGeoObjects: vi.fn(),
  downloadGeoGpx: vi.fn(),
}))

import { downloadGeoGpx, listGeoObjects, listGeoTypes } from '@/api/geo'
import TracksView from '@/views/tracks/TracksView.vue'

const TYPES: GeoType[] = [
  {
    code: 'hut',
    name: 'Изба',
    geometryKind: 'point',
    icon: 'home',
    color: '#92400e',
    sortOrder: 40,
  },
  {
    code: 'trail',
    name: 'Тропа',
    geometryKind: 'line',
    icon: 'route',
    color: '#b45309',
    sortOrder: 10,
  },
]

const POINT: GeoFeature = {
  type: 'Feature',
  id: '1',
  geometry: { type: 'Point', coordinates: [106.9, 53.05] },
  properties: {
    id: '1',
    name: 'Изба на Малом Море',
    type: TYPES[0]!,
    author: { id: 'u1', displayName: 'Ирина Соколова' },
    createdAt: '2026-11-21T01:30:00.000Z',
    updatedAt: '2026-11-21T01:30:00.000Z',
    description: 'Бревенчатая изба с печкой.',
    photos: ['/api/uploads/photos/geo/hut-1.webp'],
  },
}

const LINE: GeoFeature = {
  type: 'Feature',
  id: '2',
  geometry: {
    type: 'LineString',
    coordinates: [
      [105.07, 51.87],
      [105.25, 51.88],
    ],
  },
  properties: {
    id: '2',
    name: 'Тропа Листвянка — Большие Коты',
    type: TYPES[1]!,
    author: { id: 'u2', displayName: 'Максим Ветров' },
    createdAt: '2026-08-05T00:50:00.000Z',
    updatedAt: '2026-08-05T00:50:00.000Z',
    description: 'Береговая тропа.',
    photos: [],
  },
}

function collection(features: GeoFeature[]): GeoFeatureCollection {
  return { type: 'FeatureCollection', features }
}

describe('TracksView', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(listGeoTypes).mockResolvedValue(TYPES)
    vi.mocked(listGeoObjects).mockImplementation(
      async (_bbox, codes) =>
        collection(
          [POINT, LINE].filter((feature) =>
            codes.includes(feature.properties.type.code),
          ),
        ),
    )
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('читает типы и объекты окна, показывает число объектов', async () => {
    const wrapper = mount(TracksView)
    await flushPromises()

    expect(listGeoTypes).toHaveBeenCalledTimes(1)
    expect(listGeoObjects).toHaveBeenCalledWith(testData.bbox, [
      'hut',
      'trail',
    ])
    expect(wrapper.find('[data-test="geo-count"]').text()).toContain('2')
    expect(wrapper.findAll('[data-test="geo-type"]')).toHaveLength(2)
  })

  it('клик по точке открывает карточку с автором, датой, описанием и фото', async () => {
    const wrapper = mount(TracksView)
    await flushPromises()

    const map = wrapper.findComponent({ name: 'GeoMap' })
    map.vm.$emit('select', POINT)
    await wrapper.vm.$nextTick()

    const card = wrapper.find('[data-test="geo-card"]')
    expect(card.exists()).toBe(true)
    expect(card.find('[data-test="geo-card-name"]').text()).toBe(
      'Изба на Малом Море',
    )
    expect(card.find('[data-test="geo-card-type"]').text()).toBe('Изба')
    expect(card.find('[data-test="geo-card-author"]').text()).toBe(
      'Ирина Соколова',
    )
    expect(card.find('[data-test="geo-card-date"]').text()).toContain('2026')
    expect(card.find('[data-test="geo-card-description"]').text()).toContain(
      'печкой',
    )
    const photos = card.findAll('[data-test="geo-card-photos"] img')
    expect(photos).toHaveLength(1)
    expect(photos[0]?.attributes('src')).toBe(
      '/api/uploads/photos/geo/hut-1.webp',
    )
  })

  it('у линии карточка без блока фото', async () => {
    const wrapper = mount(TracksView)
    await flushPromises()

    wrapper
      .findComponent({ name: 'GeoMap' })
      .vm.$emit('select', LINE)
    await wrapper.vm.$nextTick()

    expect(wrapper.find('[data-test="geo-card-type"]').text()).toBe('Тропа')
    expect(wrapper.find('[data-test="geo-card-photos"]').exists()).toBe(false)
  })

  it('фильтр по типам перечитывает объекты и передаёт выбранные коды', async () => {
    const wrapper = mount(TracksView)
    await flushPromises()

    const checkboxes = wrapper.findAll('[data-test="geo-type"]')
    await checkboxes[0]?.setValue(false)
    await flushPromises()

    expect(listGeoObjects).toHaveBeenLastCalledWith(testData.bbox, ['trail'])
    expect(wrapper.find('[data-test="geo-count"]').text()).toContain('1')

    // Снимаем и второй тип: запросов больше нет, объектов ноль.
    await checkboxes[1]?.setValue(false)
    await flushPromises()

    expect(listGeoObjects).toHaveBeenCalledTimes(2)
    expect(wrapper.find('[data-test="geo-count"]').text()).toContain('0')
    expect(wrapper.find('[data-test="geo-empty"]').text()).toContain(
      'Выберите хотя бы один тип',
    )
    expect(
      wrapper.find('[data-test="geo-export"]').attributes('disabled'),
    ).toBeDefined()
  })

  it('экспорт скачивает один GPX с текущим bbox и фильтром', async () => {
    vi.mocked(downloadGeoGpx).mockResolvedValue(
      new Blob(['<gpx/>'], { type: 'application/gpx+xml' }),
    )

    const urlApi = URL as unknown as {
      createObjectURL: (blob: Blob) => string
      revokeObjectURL: (url: string) => void
    }
    urlApi.createObjectURL = vi.fn(() => 'blob:geo')
    urlApi.revokeObjectURL = vi.fn()

    let clicked: { anchor: HTMLAnchorElement | null } = { anchor: null }
    const clickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(function (this: HTMLAnchorElement) {
        clicked = { anchor: this }
      })

    const wrapper = mount(TracksView)
    await flushPromises()

    await wrapper.find('[data-test="geo-export"]').trigger('click')
    await flushPromises()

    expect(downloadGeoGpx).toHaveBeenCalledWith(testData.bbox, [
      'hut',
      'trail',
    ])
    expect(urlApi.createObjectURL).toHaveBeenCalled()
    expect(clicked.anchor).not.toBeNull()
    expect(clicked.anchor?.download).toBe('peakhunter-geo-objects.gpx')
    expect(clicked.anchor?.getAttribute('href')).toBe('blob:geo')

    clickSpy.mockRestore()
  })

  it('при объектах больше предела предупреждает и блокирует экспорт', async () => {
    const many = Array.from({ length: 501 }, (_, index) => ({
      ...POINT,
      id: String(index + 1),
    }))
    vi.mocked(listGeoObjects).mockResolvedValue(collection(many))

    const wrapper = mount(TracksView)
    await flushPromises()

    const warning = wrapper.find('[data-test="geo-export-warning"]')
    expect(warning.exists()).toBe(true)
    expect(warning.text()).toContain('501')
    expect(warning.text()).toContain('предела 500')
    expect(
      wrapper.find('[data-test="geo-export"]').attributes('disabled'),
    ).toBeDefined()
    expect(wrapper.find('[data-test="geo-count"]').text()).toContain('501')
  })

  it('ошибка загрузки типов показывается на странице', async () => {
    vi.mocked(listGeoTypes).mockRejectedValue(new Error('Сервер недоступен'))

    const wrapper = mount(TracksView)
    await flushPromises()

    expect(wrapper.find('[data-test="geo-error"]').text()).toContain(
      'Сервер недоступен',
    )
  })
})

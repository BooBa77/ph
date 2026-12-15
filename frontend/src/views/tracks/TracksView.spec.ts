import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useAuthStore } from '@/stores/auth'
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

vi.mock('vue-router', async () => {
  const { defineComponent, h } = await import('vue')

  return {
    useRoute: () => ({ query: {} }),
    RouterLink: defineComponent({
      name: 'RouterLink',
      props: { to: { type: [String, Object], default: null } },
      setup(_props, { slots }) {
        return () => h('a', slots.default?.())
      },
    }),
  }
})

vi.mock('@/components/tracks/GeoMap.vue', async () => {
  const { defineComponent, h, onMounted } = await import('vue')

  return {
    default: defineComponent({
      name: 'GeoMap',
      props: {
        features: { type: Array, default: () => [] },
        focus: { type: Object, default: null },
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
  getGeoObject: vi.fn(),
  createGeoObjectTrack: vi.fn(),
  updateGeoObjectTrack: vi.fn(),
  approveGeoObjectTrack: vi.fn(),
  rejectGeoObjectTrack: vi.fn(),
  requestGeoDeletion: vi.fn(),
  listGeoMessages: vi.fn(),
  addGeoMessage: vi.fn(),
}))

import {
  addGeoMessage,
  approveGeoObjectTrack,
  createGeoObjectTrack,
  downloadGeoGpx,
  listGeoMessages,
  listGeoObjects,
  listGeoTypes,
  rejectGeoObjectTrack,
  requestGeoDeletion,
  updateGeoObjectTrack,
} from '@/api/geo'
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
    author: { id: 'u1', displayName: 'Ирина Соколова', avatarUrl: null },
    createdAt: '2026-11-21T01:30:00.000Z',
    updatedAt: '2026-11-21T01:30:00.000Z',
    description: 'Бревенчатая изба с печкой.',
    photos: ['/api/uploads/photos/geo/hut-1.webp'],
    photoItems: [
      { id: 'p1', url: '/api/uploads/photos/geo/hut-1.webp' },
    ],
    review: null,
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
    author: { id: 'u2', displayName: 'Максим Ветров', avatarUrl: null },
    createdAt: '2026-08-05T00:50:00.000Z',
    updatedAt: '2026-08-05T00:50:00.000Z',
    description: 'Береговая тропа.',
    photos: [],
    photoItems: [],
    review: null,
  },
}

function collection(features: GeoFeature[]): GeoFeatureCollection {
  return { type: 'FeatureCollection', features }
}

function mountView(groups: string[] = []) {
  const pinia = createPinia()
  setActivePinia(pinia)
  const auth = useAuthStore()
  auth.user = {
    id: 'me',
    displayName: 'Я',
    location: null,
    avatarUrl: null,
    gender: 'm',
    isVegetarian: false,
    allergies: null,
    sportExperience: null,
    paymentDetails: null,
    paymentBank: null,
    isAdmin: false,
    groups,
  }

  return mount(TracksView, { global: { plugins: [pinia] } })
}

describe('TracksView', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(listGeoTypes).mockResolvedValue(TYPES)
    vi.mocked(listGeoMessages).mockResolvedValue([])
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
    const wrapper = mountView()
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
    const wrapper = mountView()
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
    const wrapper = mountView()
    await flushPromises()

    wrapper
      .findComponent({ name: 'GeoMap' })
      .vm.$emit('select', LINE)
    await wrapper.vm.$nextTick()

    expect(wrapper.find('[data-test="geo-card-type"]').text()).toBe('Тропа')
    expect(wrapper.find('[data-test="geo-card-photos"]').exists()).toBe(false)
  })

  it('фильтр по типам перечитывает объекты и передаёт выбранные коды', async () => {
    const wrapper = mountView()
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

    const wrapper = mountView()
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

    const wrapper = mountView()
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

    const wrapper = mountView()
    await flushPromises()

    expect(wrapper.find('[data-test="geo-error"]').text()).toContain(
      'Сервер недоступен',
    )
  })

  it('участник без особой роли добавляет трек ссылкой nakarte', async () => {
    vi.mocked(createGeoObjectTrack).mockResolvedValue({
      ...LINE,
      id: '10',
      properties: {
        ...LINE.properties,
        id: '10',
        name: 'Новый трек',
      },
    })

    const wrapper = mountView(['topographers'])
    await flushPromises()

    await wrapper.find('[data-test="geo-add"]').trigger('click')
    await wrapper.find('[data-test="geo-form-name"]').setValue('Новый трек')
    await wrapper.find('[data-test="geo-form-description"]').setValue('Описание')
    await wrapper.find('[data-test="geo-form-source-link"]').setValue(true)
    await wrapper
      .find('[data-test="geo-form-link"]')
      .setValue('https://nakarte.me/#m=13/53/107&nktl=abc')
    await wrapper.find('[data-test="geo-form-submit"]').trigger('click')
    await flushPromises()

    expect(createGeoObjectTrack).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'Новый трек',
        typeCode: 'trail',
        description: 'Описание',
        nakarteUrl: 'https://nakarte.me/#m=13/53/107&nktl=abc',
      }),
    )
    expect(wrapper.find('[data-test="geo-track-form"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="geo-card-name"]').text()).toBe('Новый трек')
  })

  it('автор правит свой трек до утверждения', async () => {
    const editable: GeoFeature = {
      ...LINE,
      id: '20',
      properties: {
        ...LINE.properties,
        id: '20',
        name: 'Трек до правки',
        author: { id: 'me', displayName: 'Я', avatarUrl: null },
        review: {
          round: 1,
          dueAt: '2026-12-22T00:00:00.000Z',
          approvedAt: null,
          approvedBy: null,
          assignees: [{ id: 'top1', displayName: 'Топограф', avatarUrl: null }],
        },
      },
    }
    vi.mocked(listGeoObjects).mockResolvedValue(collection([editable]))
    vi.mocked(updateGeoObjectTrack).mockResolvedValue({
      ...editable,
      properties: { ...editable.properties, name: 'Трек после правки' },
    })

    const wrapper = mountView(['topographers'])
    await flushPromises()
    wrapper.findComponent({ name: 'GeoMap' }).vm.$emit('select', editable)
    await wrapper.vm.$nextTick()

    await wrapper.find('[data-test="geo-edit"]').trigger('click')
    await wrapper.find('[data-test="geo-form-name"]').setValue('Трек после правки')
    await wrapper.find('[data-test="geo-form-submit"]').trigger('click')
    await flushPromises()

    expect(updateGeoObjectTrack).toHaveBeenCalledWith(
      '20',
      expect.objectContaining({ name: 'Трек после правки', typeCode: 'trail' }),
    )
    expect(wrapper.find('[data-test="geo-card-name"]').text()).toBe(
      'Трек после правки',
    )
  })

  it('назначенный топограф утверждает трек', async () => {
    const pending: GeoFeature = {
      ...LINE,
      id: '30',
      properties: {
        ...LINE.properties,
        id: '30',
        name: 'Трек на проверке',
        author: { id: 'author1', displayName: 'Автор', avatarUrl: null },
        review: {
          round: 1,
          dueAt: '2026-12-22T00:00:00.000Z',
          approvedAt: null,
          approvedBy: null,
          assignees: [{ id: 'me', displayName: 'Топограф', avatarUrl: null }],
        },
      },
    }
    const approved: GeoFeature = {
      ...pending,
      properties: {
        ...pending.properties,
        review: {
          ...pending.properties.review!,
          approvedAt: '2026-12-15T10:00:00.000Z',
          approvedBy: { id: 'me', displayName: 'Топограф', avatarUrl: null },
        },
      },
    }
    vi.mocked(listGeoObjects).mockResolvedValue(collection([pending]))
    vi.mocked(approveGeoObjectTrack).mockResolvedValue(approved)

    const wrapper = mountView(['topographers'])
    await flushPromises()
    wrapper.findComponent({ name: 'GeoMap' }).vm.$emit('select', pending)
    await wrapper.vm.$nextTick()

    expect(wrapper.find('[data-test="geo-reject"]').exists()).toBe(true)
    await wrapper.find('[data-test="geo-approve"]').trigger('click')
    await flushPromises()

    expect(approveGeoObjectTrack).toHaveBeenCalledWith('30')
  })

  it('топограф отклоняет трек на проверке', async () => {
    const pending: GeoFeature = {
      ...LINE,
      id: '40',
      properties: {
        ...LINE.properties,
        id: '40',
        name: 'Трек под снятие',
        author: { id: 'author1', displayName: 'Автор', avatarUrl: null },
        review: {
          round: 1,
          dueAt: '2026-12-22T00:00:00.000Z',
          approvedAt: null,
          approvedBy: null,
          assignees: [{ id: 'me', displayName: 'Топограф', avatarUrl: null }],
        },
      },
    }
    vi.mocked(listGeoObjects).mockResolvedValue(collection([pending]))
    vi.mocked(rejectGeoObjectTrack).mockResolvedValue(undefined)

    const wrapper = mountView(['topographers'])
    await flushPromises()
    wrapper.findComponent({ name: 'GeoMap' }).vm.$emit('select', pending)
    await wrapper.vm.$nextTick()

    await wrapper.find('[data-test="geo-reject"]').trigger('click')
    await flushPromises()

    expect(rejectGeoObjectTrack).toHaveBeenCalledWith('40')
    expect(wrapper.find('[data-test="geo-card"]').exists()).toBe(false)
  })

  it('пустое название не ошибка: сервер сам даёт имя', async () => {
    vi.mocked(createGeoObjectTrack).mockResolvedValue({
      ...LINE,
      id: '50',
      properties: {
        ...LINE.properties,
        id: '50',
        name: 'Тропа_a1b2c3',
      },
    })

    const wrapper = mountView()
    await flushPromises()

    await wrapper.find('[data-test="geo-add"]').trigger('click')
    await wrapper.find('[data-test="geo-form-source-link"]').setValue(true)
    await wrapper
      .find('[data-test="geo-form-link"]')
      .setValue('https://nakarte.me/#m=13/53/107&nktl=abc')
    await wrapper.find('[data-test="geo-form-submit"]').trigger('click')
    await flushPromises()

    expect(createGeoObjectTrack).toHaveBeenCalledWith(
      expect.objectContaining({ name: '', typeCode: 'trail' }),
    )
    expect(wrapper.find('[data-test="geo-form-error"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="geo-card-name"]').text()).toBe(
      'Тропа_a1b2c3',
    )
  })

  it('в карточке чат трека: новые сообщения сверху, автор — ссылкой', async () => {
    const first = {
      id: 'm1',
      body: 'Тропа сухая',
      createdAt: '2026-12-15T10:00:00.000Z',
      author: { id: 'u2', displayName: 'Максим Ветров', avatarUrl: null },
    }
    vi.mocked(listGeoMessages).mockResolvedValue([first])
    vi.mocked(addGeoMessage).mockResolvedValue({
      id: 'm2',
      body: 'Появился завал',
      createdAt: '2026-12-15T11:00:00.000Z',
      author: { id: 'me', displayName: 'Я', avatarUrl: null },
    })

    const wrapper = mountView()
    await flushPromises()
    wrapper.findComponent({ name: 'GeoMap' }).vm.$emit('select', LINE)
    await flushPromises()

    expect(listGeoMessages).toHaveBeenCalledWith('2')
    expect(wrapper.find('[data-test="geo-chat-messages"]').text()).toContain(
      'Тропа сухая',
    )
    const authorLink = wrapper.find('[data-test="geo-chat-author"]')
    expect(authorLink.text()).toBe('Максим Ветров')
    expect(authorLink.element.tagName).toBe('A')

    await wrapper.find('[data-test="geo-chat-input"]').setValue('Появился завал')
    await wrapper.find('[data-test="geo-chat-send"]').trigger('click')
    await flushPromises()

    expect(addGeoMessage).toHaveBeenCalledWith('2', 'Появился завал')
    const items = wrapper.findAll('[data-test="geo-chat-message"]')
    expect(items).toHaveLength(2)
    expect(items[0]?.text()).toContain('Появился завал')
    expect(items[1]?.text()).toContain('Тропа сухая')
    expect(
      (wrapper.find('[data-test="geo-chat-input"]').element as HTMLInputElement)
        .value,
    ).toBe('')
  })

  it('утверждённый трек: зелёная галочка всем, «Проверил» — топографу', async () => {
    const approved: GeoFeature = {
      ...LINE,
      id: '60',
      properties: {
        ...LINE.properties,
        id: '60',
        name: 'Старый трек',
        review: {
          round: 1,
          dueAt: null,
          approvedAt: '2026-12-15T10:00:00.000Z',
          approvedBy: { id: 'top1', displayName: 'Иван', avatarUrl: null },
          assignees: [],
        },
      },
    }
    vi.mocked(listGeoObjects).mockResolvedValue(collection([approved]))

    const writer = mountView()
    await flushPromises()
    writer.findComponent({ name: 'GeoMap' }).vm.$emit('select', approved)
    await flushPromises()
    expect(writer.find('[data-test="geo-card-approved"]').exists()).toBe(true)
    expect(writer.find('[data-test="geo-card-approved-by"]').exists()).toBe(false)

    const topographer = mountView(['topographers'])
    await flushPromises()
    topographer.findComponent({ name: 'GeoMap' }).vm.$emit('select', approved)
    await flushPromises()
    expect(
      topographer.find('[data-test="geo-card-approved-by"]').text(),
    ).toContain('Иван')
  })

  it('топограф запрашивает удаление утверждённого трека', async () => {
    const approved: GeoFeature = {
      ...LINE,
      id: '70',
      properties: {
        ...LINE.properties,
        id: '70',
        name: 'Старый трек',
        review: {
          round: 1,
          dueAt: null,
          approvedAt: '2026-12-15T10:00:00.000Z',
          approvedBy: { id: 'top2', displayName: 'Иван', avatarUrl: null },
          assignees: [],
        },
      },
    }
    vi.mocked(listGeoObjects).mockResolvedValue(collection([approved]))
    vi.mocked(requestGeoDeletion).mockResolvedValue(undefined)

    const wrapper = mountView(['topographers'])
    await flushPromises()
    wrapper.findComponent({ name: 'GeoMap' }).vm.$emit('select', approved)
    await flushPromises()

    await wrapper.find('[data-test="geo-delete"]').trigger('click')
    await flushPromises()

    expect(requestGeoDeletion).toHaveBeenCalledWith('70')
    expect(wrapper.find('[data-test="geo-action-notice"]').text()).toContain(
      'Запрос на удаление отправлен',
    )
  })

  it('топограф, утвердивший трек, удаляет его сразу после подтверждения', async () => {
    const approved: GeoFeature = {
      ...LINE,
      id: '71',
      properties: {
        ...LINE.properties,
        id: '71',
        name: 'Свой утверждённый трек',
        author: { id: 'me', displayName: 'Я', avatarUrl: null },
        review: {
          round: 1,
          dueAt: null,
          approvedAt: '2026-12-15T10:00:00.000Z',
          approvedBy: { id: 'me', displayName: 'Я', avatarUrl: null },
          assignees: [],
        },
      },
    }
    vi.mocked(listGeoObjects).mockResolvedValue(collection([approved]))
    vi.mocked(requestGeoDeletion).mockResolvedValue(undefined)

    const wrapper = mountView(['topographers'])
    await flushPromises()
    wrapper.findComponent({ name: 'GeoMap' }).vm.$emit('select', approved)
    await flushPromises()

    await wrapper.find('[data-test="geo-delete"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-test="geo-card"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="geo-action-notice"]').text()).toContain(
      'Трек удалён',
    )
  })
})

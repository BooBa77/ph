import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useAuthStore } from '@/stores/auth'
import type {
  GeoFeature,
  GeoFeatureCollection,
  GeoForkMarker,
  GeoType,
} from '@/types/geo'

/**
 * Страница «Тропы» (15.12.2026; доработки 16.12.2026).
 *
 * Карта подменена заглушкой, API — моками. Проверяем: фильтр (ANY,
 * «Мною», выбор людей), экспорт под картой (GPX/KMZ, послойный ZIP),
 * полноэкранный режим с фильтром и карточкой, длину над датой, модалку
 * фото, чат и «обратить внимание», правку топографом только семантики,
 * пометку удаления без снятия публикации, кандидатов фото и выбор одного,
 * разбор KMZ в браузере и очистку фото при смене источника.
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
        focusPoint: { type: Object, default: null },
        focusPointMarker: { type: Boolean, default: false },
        draftPoints: { type: Array, default: () => [] },
        draftLine: { type: Array, default: null },
        forks: { type: Array, default: () => [] },
        selectedFork: { type: String, default: null },
        draftActiveIndex: { type: Number, default: null },
        fullscreen: { type: Boolean, default: false },
        initialView: { type: Object, default: null },
        selected: { type: Object, default: null },
        mini: { type: Boolean, default: false },
      },
      emits: [
        'bbox-change',
        'view-change',
        'select',
        'select-fork',
        'draft-point-click',
        'toggle-fullscreen',
      ],
      setup(props, { emit }) {
        onMounted(() => {
          emit('bbox-change', testData.bbox)
          emit('view-change', {
            bbox: testData.bbox,
            center: [53.5, 106.5],
            zoom: 6,
          })
        })
        return () =>
          h('div', {
            'data-test': 'geo-map-stub',
            'data-fullscreen': String(props.fullscreen),
            'data-mini': String(props.mini),
          })
      },
    }),
  }
})

vi.mock('@/api/geo', () => ({
  listGeoTypes: vi.fn(),
  listGeoObjects: vi.fn(),
  downloadGeoGpx: vi.fn(),
  downloadGeoKmz: vi.fn(),
  downloadGeoLayered: vi.fn(),
  getGeoObject: vi.fn(),
  getGeoStatus: vi.fn(),
  createGeoObjectTrack: vi.fn(),
  createGeoObjectPoint: vi.fn(),
  createGeoObjectFork: vi.fn(),
  updateGeoObjectTrack: vi.fn(),
  editGeoObject: vi.fn(),
  approveGeoObjectTrack: vi.fn(),
  rejectGeoObjectTrack: vi.fn(),
  deleteGeoObjectOwn: vi.fn(),
  requestGeoDeletion: vi.fn(),
  closeGeoRiddle: vi.fn(),
  markGeoChatPresence: vi.fn(),
  clearGeoChatPresence: vi.fn(),
  listGeoMessages: vi.fn(),
  listGeoForks: vi.fn(),
  addGeoMessage: vi.fn(),
  proposeGeoPhoto: vi.fn(),
  acceptGeoPhotoProposal: vi.fn(),
  declineGeoPhotoProposal: vi.fn(),
}))

// KMZ разбирает браузер; в тестах подменяем разбор, чтобы не собирать
// настоящий ZIP и не декодировать картинки.
vi.mock('@/utils/kmz', () => ({
  isZipFile: vi.fn(),
  parseKmzFile: vi.fn(),
  parseKmlFile: vi.fn(),
  buildTrackKml: vi.fn(() => '<kml/>'),
  buildPointKml: vi.fn(() => '<kml><Point/></kml>'),
  readKmzAttachment: vi.fn(),
}))

// Поток чата в тестах не открываем: проверяем UI, а не сеть.
vi.mock('@/api/events', () => ({
  subscribeGeoEvents: vi.fn(() => () => {}),
}))

vi.mock('@/utils/photo', () => ({
  toSquarePhoto: vi.fn(async () => new Blob(['square'], { type: 'image/jpeg' })),
}))

vi.mock('@/api/users', () => ({
  searchUsers: vi.fn(),
  listUsersByIds: vi.fn(),
}))

import {
  acceptGeoPhotoProposal,
  addGeoMessage,
  approveGeoObjectTrack,
  clearGeoChatPresence,
  closeGeoRiddle,
  createGeoObjectFork,
  createGeoObjectPoint,
  createGeoObjectTrack,
  declineGeoPhotoProposal,
  deleteGeoObjectOwn,
  downloadGeoGpx,
  downloadGeoKmz,
  downloadGeoLayered,
  editGeoObject,
  getGeoObject,
  getGeoStatus,
  listGeoForks,
  listGeoMessages,
  listGeoObjects,
  listGeoTypes,
  markGeoChatPresence,
  proposeGeoPhoto,
  rejectGeoObjectTrack,
  requestGeoDeletion,
  updateGeoObjectTrack,
} from '@/api/geo'
import { subscribeGeoEvents, type GeoEvent } from '@/api/events'
import { listUsersByIds, searchUsers } from '@/api/users'
import {
  buildPointKml,
  buildTrackKml,
  isZipFile,
  parseKmzFile,
  readKmzAttachment,
  type ParsedLocalTrack,
} from '@/utils/kmz'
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
    lengthMeters: null,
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
    lengthMeters: 1234.5,
    photos: [],
    photoItems: [],
    review: null,
  },
}

const TRIP_TYPE: GeoType = {
  code: 'trip',
  name: 'Поход',
  geometryKind: 'line',
  icon: 'backpack',
  color: '#0d9488',
  sortOrder: 80,
}

/** Read-only «Поход» в «Тропах» (18.12.2026, шаг 7). */
const TRIP: GeoFeature = {
  type: 'Feature',
  id: 'trip-track:501',
  geometry: {
    type: 'LineString',
    coordinates: [
      [105.0, 51.5],
      [105.2, 51.7],
    ],
  },
  properties: {
    id: 'trip-track:501',
    name: 'Хамар-Дабан',
    type: TRIP_TYPE,
    author: { id: 'u1', displayName: 'Ирина Соколова', avatarUrl: null },
    createdAt: '2026-08-01T00:00:00.000Z',
    updatedAt: '2026-08-05T00:00:00.000Z',
    description: 'Итоги похода',
    lengthMeters: 21000,
    photos: [],
    photoItems: [],
    review: null,
    trip: {
      id: '501',
      name: 'Хамар-Дабан',
      coverUrl: '/api/uploads/photos/cover-501.webp',
      startsAt: '2026-08-01T00:00:00.000Z',
      endsAt: '2026-08-05T00:00:00.000Z',
      participants: [
        {
          id: 'u1',
          displayName: 'Ирина Соколова',
          avatarUrl: null,
          isOrganizer: true,
          isVirtual: false,
        },
        {
          id: 'u9',
          displayName: 'Гость без аккаунта',
          avatarUrl: null,
          isOrganizer: false,
          isVirtual: true,
        },
      ],
    },
  },
}

function collection(features: GeoFeature[]): GeoFeatureCollection {
  return { type: 'FeatureCollection', features }
}

let attachedWrappers: Array<{ unmount: () => void }> = []

function mountView(groups: string[] = [], attachToBody = false) {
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

  const wrapper = mount(TracksView, {
    global: { plugins: [pinia] },
    ...(attachToBody ? { attachTo: document.body } : {}),
  })
  if (attachToBody) attachedWrappers.push(wrapper)
  return wrapper
}

function stubUrls(): {
  createObjectURL: ReturnType<typeof vi.fn>
  revokeObjectURL: ReturnType<typeof vi.fn>
} {
  const urlApi = URL as unknown as {
    createObjectURL: ReturnType<typeof vi.fn>
    revokeObjectURL: ReturnType<typeof vi.fn>
  }
  urlApi.createObjectURL = vi.fn(() => 'blob:geo')
  urlApi.revokeObjectURL = vi.fn()
  return urlApi as unknown as {
    createObjectURL: ReturnType<typeof vi.fn>
    revokeObjectURL: ReturnType<typeof vi.fn>
  }
}

function stubAnchorClick(): {
  clicked: () => HTMLAnchorElement | null
  restore: () => void
} {
  let anchor: HTMLAnchorElement | null = null
  const spy = vi
    .spyOn(HTMLAnchorElement.prototype, 'click')
    .mockImplementation(function (this: HTMLAnchorElement) {
      anchor = this
    })
  return { clicked: () => anchor, restore: () => spy.mockRestore() }
}

describe('TracksView', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    window.sessionStorage.clear()
    vi.mocked(listGeoTypes).mockResolvedValue(TYPES)
    vi.mocked(listGeoMessages).mockResolvedValue([])
    vi.mocked(listGeoForks).mockResolvedValue([])
    vi.mocked(getGeoStatus).mockResolvedValue({ banned: false, dislikes: 0 })
    vi.mocked(searchUsers).mockResolvedValue([])
    vi.mocked(listUsersByIds).mockResolvedValue([])
    vi.mocked(getGeoObject).mockRejectedValue(new Error('not found'))
    vi.mocked(isZipFile).mockResolvedValue(false)
    vi.mocked(parseKmzFile).mockResolvedValue({
      format: 'kmz',
      segments: [],
      points: [],
      photos: [],
    })
    vi.mocked(markGeoChatPresence).mockResolvedValue({ active: true })
    vi.mocked(clearGeoChatPresence).mockResolvedValue(undefined)
    vi.mocked(readKmzAttachment).mockResolvedValue(new Uint8Array([1, 2, 3]))
    const urlApi = URL as unknown as {
      createObjectURL: ReturnType<typeof vi.fn>
      revokeObjectURL: ReturnType<typeof vi.fn>
    }
    urlApi.createObjectURL = vi.fn(() => 'blob:geo')
    urlApi.revokeObjectURL = vi.fn()
    // Отмеченные типы показываются, снятые скрыты; пустой набор — ничего.
    vi.mocked(listGeoObjects).mockImplementation(
      async (_bbox, codes, authors = []) =>
        collection(
          [POINT, LINE].filter((feature) => {
            const byType = codes.includes(feature.properties.type.code)
            const byAuthor =
              authors.length === 0 ||
              authors.includes(feature.properties.author.id)
            return byType && byAuthor
          }),
        ),
    )
  })

  afterEach(() => {
    for (const wrapper of attachedWrappers) wrapper.unmount()
    attachedWrappers = []
    vi.restoreAllMocks()
  })

  it('читает типы и объекты окна: по умолчанию отмечены все типы', async () => {
    const wrapper = mountView()
    await flushPromises()

    expect(listGeoTypes).toHaveBeenCalledTimes(1)
    expect(listGeoObjects).toHaveBeenCalledWith(
      testData.bbox,
      ['hut', 'trail'],
      [],
      'current',
    )
    expect(wrapper.find('[data-test="geo-count"]').text()).toContain('2')
    expect(wrapper.findAll('[data-test="geo-type"]')).toHaveLength(2)
    expect(
      (wrapper.find('[data-test="geo-type"]').element as HTMLInputElement)
        .checked,
    ).toBe(true)
    expect(wrapper.find('h1').text()).toBe('Тропы')
    expect(wrapper.text()).toContain(
      'Сеть троп и дорожек, создаваемая сообществом ph',
    )
    // Обе устаревшие подписи убраны.
    expect(wrapper.text()).not.toContain('Ничего не выбрано')
    expect(wrapper.text()).not.toContain('Отмеченное сужает показ')
  })

  it('точка: длина не показывается, фото открывается в модалке', async () => {
    const wrapper = mountView()
    await flushPromises()
    wrapper.findComponent({ name: 'GeoMap' }).vm.$emit('select', POINT)
    await flushPromises()

    const card = wrapper.find('[data-test="geo-card"]')
    expect(card.find('[data-test="geo-card-length"]').exists()).toBe(false)
    expect(card.find('[data-test="geo-card-photos"] img').attributes('src')).toBe(
      '/api/uploads/photos/geo/hut-1.webp',
    )
    expect(wrapper.find('[data-test="photo-lightbox"]').exists()).toBe(false)

    await card.find('[data-test="geo-card-photo-0"]').trigger('click')
    expect(wrapper.find('[data-test="photo-lightbox"]').exists()).toBe(true)
    expect(
      wrapper.find('[data-test="photo-lightbox-image"]').attributes('src'),
    ).toBe('/api/uploads/photos/geo/hut-1.webp')
  })

  it('выбранный объект уходит в карту для красной подсветки, после закрытия — снимается', async () => {
    const wrapper = mountView()
    await flushPromises()
    const map = wrapper.findComponent({ name: 'GeoMap' })

    expect(map.props('selected')).toBeNull()
    map.vm.$emit('select', POINT)
    await flushPromises()
    expect(map.props('selected')).toEqual(POINT)

    await wrapper.find('[data-test="geo-card-close"]').trigger('click')
    expect(map.props('selected')).toBeNull()
  })

  it('«Поход» — read-only карточка: обложка, даты, состав, альманах, без чата и правок', async () => {
    vi.mocked(listGeoTypes).mockResolvedValue([...TYPES, TRIP_TYPE])
    vi.mocked(listGeoObjects).mockResolvedValue(collection([TRIP]))
    const wrapper = mountView(['topographers'])
    await flushPromises()

    wrapper.findComponent({ name: 'GeoMap' }).vm.$emit('select', TRIP)
    await flushPromises()

    const card = wrapper.find('[data-test="geo-card"]')
    expect(card.find('[data-test="geo-card-name"]').text()).toBe('Хамар-Дабан')
    expect(
      card.find('[data-test="geo-card-trip-cover"] img').attributes('src'),
    ).toBe('/api/uploads/photos/cover-501.webp')
    expect(card.find('[data-test="geo-card-trip-dates"]').text()).toContain(
      '2026',
    )
    const participants = card.find('[data-test="geo-card-trip-participants"]')
    expect(participants.text()).toContain('Ирина Соколова')
    expect(participants.text()).toContain('организатор')
    expect(participants.text()).toContain('Гость без аккаунта')
    expect(card.find('[data-test="geo-card-trip-almanac"]').exists()).toBe(true)

    // Своей проверки, чата, шестерёнок и удаления у «Похода» нет.
    expect(card.find('[data-test="geo-card-chat"]').exists()).toBe(false)
    expect(card.find('[data-test="geo-card-actions"]').exists()).toBe(false)
    expect(card.find('[data-test="geo-edit-type"]').exists()).toBe(false)
    expect(card.find('[data-test="geo-edit-description"]').exists()).toBe(false)
    expect(card.find('[data-test="geo-edit-photo"]').exists()).toBe(false)
    expect(listGeoMessages).not.toHaveBeenCalled()
    expect(subscribeGeoEvents).not.toHaveBeenCalled()
  })

  it('у линии длина над датой: 1,2 км; для 840 м — в метрах', async () => {
    const wrapper = mountView()
    await flushPromises()
    wrapper.findComponent({ name: 'GeoMap' }).vm.$emit('select', LINE)
    await flushPromises()

    const card = wrapper.find('[data-test="geo-card"]')
    expect(card.find('[data-test="geo-card-length-value"]').text()).toBe(
      '1,2 км',
    )
    const dl = card.find('dl').text()
    expect(dl.indexOf('Длина')).toBeLessThan(dl.indexOf('Дата'))

    const short = {
      ...LINE,
      id: '21',
      properties: { ...LINE.properties, id: '21', lengthMeters: 840 },
    }
    wrapper.findComponent({ name: 'GeoMap' }).vm.$emit('select', short)
    await flushPromises()
    expect(
      wrapper.find('[data-test="geo-card-length-value"]').text(),
    ).toBe('840 м')
  })

  it('фильтр типов: снятый тип скрыт, пустой набор не показывает ничего', async () => {
    const wrapper = mountView()
    await flushPromises()

    const checkboxes = wrapper.findAll('[data-test="geo-type"]')
    // В фильтре сначала линейные типы (тропа), потом точечные (изба).
    await checkboxes[1]?.setValue(false)
    await flushPromises()
    expect(listGeoObjects).toHaveBeenLastCalledWith(
      testData.bbox,
      ['trail'],
      [],
      'current',
    )
    expect(wrapper.find('[data-test="geo-count"]').text()).toContain('1')

    await checkboxes[0]?.setValue(false)
    await flushPromises()
    expect(listGeoObjects).toHaveBeenLastCalledWith(
      testData.bbox,
      [],
      [],
      'current',
    )
    expect(wrapper.find('[data-test="geo-count"]').text()).toContain('0')
    expect(wrapper.find('[data-test="geo-empty"]').exists()).toBe(true)
  })

  it('групповые чекбоксы снимают и выбирают все типы группы', async () => {
    const wrapper = mountView()
    await flushPromises()

    const lineAll = wrapper.find('[data-test="geo-filter-line-all"]')
    await lineAll.setValue(false)
    await flushPromises()
    expect(listGeoObjects).toHaveBeenLastCalledWith(
      testData.bbox,
      ['hut'],
      [],
      'current',
    )

    const pointAll = wrapper.find('[data-test="geo-filter-point-all"]')
    await pointAll.setValue(false)
    await flushPromises()
    expect(listGeoObjects).toHaveBeenLastCalledWith(
      testData.bbox,
      [],
      [],
      'current',
    )

    await lineAll.setValue(true)
    await pointAll.setValue(true)
    await flushPromises()
    expect(listGeoObjects).toHaveBeenLastCalledWith(
      testData.bbox,
      ['trail', 'hut'],
      [],
      'current',
    )
  })

  it('линейные и точечные — сворачиваемые секции: «все» в заголовке, Лыжня последней', async () => {
    const withSkiAndRoute: GeoType[] = [
      ...TYPES,
      {
        code: 'ski_track',
        name: 'Лыжня',
        geometryKind: 'line',
        icon: 'snowflake',
        color: '#0284c7',
        sortOrder: 60,
      },
      {
        code: 'route',
        name: 'Маршрут',
        geometryKind: 'line',
        icon: 'map-2',
        color: '#7c3aed',
        sortOrder: 70,
      },
    ]
    vi.mocked(listGeoTypes).mockResolvedValue(withSkiAndRoute)
    const wrapper = mountView()
    await flushPromises()

    const line = wrapper.find('[data-test="geo-filter-line"]')
    const point = wrapper.find('[data-test="geo-filter-point"]')
    expect(line.element.tagName).toBe('DETAILS')
    expect(point.element.tagName).toBe('DETAILS')
    expect((line.element as HTMLDetailsElement).open).toBe(true)
    expect((point.element as HTMLDetailsElement).open).toBe(true)
    // Групповые «все» — в заголовке секции, а не отдельной строкой в теле.
    expect(
      line.find('summary [data-test="geo-filter-line-all"]').exists(),
    ).toBe(true)
    expect(
      point.find('summary [data-test="geo-filter-point-all"]').exists(),
    ).toBe(true)
    expect(line.find('summary').text()).toContain('все')
    expect(point.find('summary').text()).toContain('все')

    // Лыжня — последняя в линейных, сезон в одном элементе с её чекбоксом.
    const lineCodes = line
      .findAll('[data-test="geo-type"]')
      .map((item) => item.attributes('value'))
    expect(lineCodes).toEqual(['trail', 'route', 'ski_track'])
    const skiRow = line.find('[data-test="geo-filter-line-item-ski_track"]')
    expect(skiRow.exists()).toBe(true)
    expect(skiRow.find('[data-test="geo-type"]').exists()).toBe(true)
    expect(
      skiRow.find('[data-test="geo-filter-ski-season"]').exists(),
    ).toBe(true)
  })

  it('фильтр «автор»: «мои» и выбор пользователя с именем и аватаркой', async () => {
    vi.mocked(searchUsers).mockResolvedValue([
      {
        id: 'u2',
        displayName: 'Максим Ветров',
        avatarUrl: '/api/uploads/avatars/u2.webp',
      },
    ] as unknown as Awaited<ReturnType<typeof searchUsers>>)
    const wrapper = mountView()
    await flushPromises()

    expect(wrapper.find('[data-test="geo-filter-published"]').text()).toContain(
      'автор',
    )
    expect(wrapper.find('[data-test="geo-filter-mine"]').text()).toBe('мои')

    await wrapper.find('[data-test="geo-filter-mine"]').trigger('click')
    await flushPromises()
    expect(listGeoObjects).toHaveBeenLastCalledWith(
      testData.bbox,
      ['hut', 'trail'],
      ['me'],
      'current',
    )

    // Меняем автора на найденного пользователя.
    await wrapper.find('[data-test="geo-filter-mine"]').trigger('click')
    await wrapper
      .find('[data-test="geo-filter-user-search"]')
      .setValue('Мак')
    await flushPromises()
    expect(searchUsers).toHaveBeenCalledWith('Мак')
    await wrapper.find('[data-test="geo-filter-user-result-u2"]').trigger('click')
    await flushPromises()
    expect(listGeoObjects).toHaveBeenLastCalledWith(
      testData.bbox,
      ['hut', 'trail'],
      ['u2'],
      'current',
    )
    const chip = wrapper.find('[data-test="geo-filter-author-chip"]')
    expect(chip.text()).toContain('Максим Ветров')
    expect(chip.find('img').attributes('src')).toBe(
      '/api/uploads/avatars/u2.webp',
    )

    await wrapper.find('[data-test="geo-filter-author-remove-u2"]').trigger('click')
    await flushPromises()
    expect(listGeoObjects).toHaveBeenLastCalledWith(
      testData.bbox,
      ['hut', 'trail'],
      [],
      'current',
    )
  })

  it('экспорт под картой: GPX/KMZ и послойный ZIP с чекбоксом фото', async () => {
    stubUrls()
    const download = stubAnchorClick()
    vi.mocked(downloadGeoGpx).mockResolvedValue(new Blob(['<gpx/>']))
    vi.mocked(downloadGeoKmz).mockResolvedValue(new Blob(['PK']))
    vi.mocked(downloadGeoLayered).mockResolvedValue(new Blob(['PK']))

    const wrapper = mountView()
    await flushPromises()

    expect(wrapper.find('[data-test="geo-export-block"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="geo-export-block"]').text()).toContain(
      'Скачать карту',
    )
    // Секция сворачивается и снова раскрывается; по умолчанию раскрыта.
    expect(wrapper.find('[data-test="geo-export-body"]').exists()).toBe(true)
    await wrapper.find('[data-test="geo-export-toggle"]').trigger('click')
    expect(wrapper.find('[data-test="geo-export-body"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="geo-export"]').exists()).toBe(false)
    await wrapper.find('[data-test="geo-export-toggle"]').trigger('click')
    expect(wrapper.find('[data-test="geo-export-body"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="geo-export"]').text()).toBe(
      'Скачать GPX одним файлом',
    )
    expect(wrapper.find('[data-test="geo-export-layered"]').text()).toBe(
      'Скачать GPX послойно',
    )

    await wrapper.find('[data-test="geo-export"]').trigger('click')
    await flushPromises()
    expect(downloadGeoGpx).toHaveBeenCalledWith(
      testData.bbox,
      ['hut', 'trail'],
      [],
      'current',
    )
    expect(download.clicked()?.download).toBe('peakhunter-geo-objects.gpx')

    expect(wrapper.find('[data-test="geo-export-block"]').text()).toContain(
      'KMZ',
    )
    await wrapper.find('[data-test="geo-export-photos"]').setValue(true)
    expect(wrapper.find('[data-test="geo-export"]').text()).toBe(
      'Скачать KMZ одним файлом',
    )
    await wrapper.find('[data-test="geo-export"]').trigger('click')
    await flushPromises()
    expect(downloadGeoKmz).toHaveBeenCalledWith(
      testData.bbox,
      ['hut', 'trail'],
      [],
      true,
      'current',
    )
    expect(download.clicked()?.download).toBe('peakhunter-geo-objects.kmz')

    await wrapper.find('[data-test="geo-export-layered"]').trigger('click')
    await flushPromises()
    expect(downloadGeoLayered).toHaveBeenCalledWith(
      testData.bbox,
      ['hut', 'trail'],
      [],
      'kmz',
      true,
      'current',
    )
    expect(download.clicked()?.download).toMatch(/^ph_\d{12}\.zip$/)
    download.restore()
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
    expect(
      wrapper.find('[data-test="geo-export-layered"]').attributes('disabled'),
    ).toBeDefined()
  })

  it('полноэкранный режим: секции фильтра и файлов поверх карты, Escape выходит', async () => {
    const wrapper = mountView([], true)
    await flushPromises()

    wrapper.findComponent({ name: 'GeoMap' }).vm.$emit('select', LINE)
    await flushPromises()
    wrapper
      .findComponent({ name: 'GeoMap' })
      .vm.$emit('toggle-fullscreen')
    await flushPromises()

    // Внешней кнопки открытия фильтра нет: только сама секция «Фильтр».
    expect(
      wrapper.find('[data-test="geo-fullscreen-filter-toggle"]').exists(),
    ).toBe(false)
    const panel = wrapper.find('[data-test="geo-fullscreen-filter-panel"]')
    expect(panel.exists()).toBe(true)
    expect(panel.find('[data-test="geo-filter"]').exists()).toBe(true)
    const fullscreenPanel = wrapper.find('[data-test="geo-fullscreen-panel"]')
    expect(fullscreenPanel.classes()).toContain('max-w-[48rem]')
    expect(
      fullscreenPanel.find('[data-test="geo-export-block"]').text(),
    ).toContain('Скачать карту')
    // В полном экране есть сворачиваемая секция добавления/правки объекта.
    const objectSection = wrapper.find('[data-test="geo-object-section"]')
    expect(objectSection.exists()).toBe(true)
    expect(
      objectSection.find('[data-test="geo-fullscreen-add"]').text(),
    ).toBe('Добавить трек')
    expect(
      objectSection.find('[data-test="geo-fullscreen-add-point"]').text(),
    ).toBe('Добавить точку')
    await objectSection
      .find('[data-test="geo-object-section-toggle"]')
      .trigger('click')
    expect(wrapper.find('[data-test="geo-object-section-body"]').exists()).toBe(
      false,
    )
    await wrapper
      .find('[data-test="geo-object-section-toggle"]')
      .trigger('click')
    expect(wrapper.find('[data-test="geo-object-section-body"]').exists()).toBe(
      true,
    )
    // По умолчанию секция фильтра раскрыта.
    expect(panel.find('[data-test="geo-types"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="geo-card"]').exists()).toBe(true)

    // Сворачивается только сама секция фильтра.
    await panel.find('[data-test="geo-filter-toggle"]').trigger('click')
    expect(
      wrapper.find('[data-test="geo-fullscreen-filter-panel"] [data-test="geo-types"]').exists(),
    ).toBe(false)
    expect(wrapper.find('[data-test="geo-card"]').exists()).toBe(true)

    await wrapper.find('[data-test="geo-card-close"]').trigger('click')
    expect(wrapper.find('[data-test="geo-card"]').exists()).toBe(false)

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await flushPromises()
    expect(
      wrapper.find('[data-test="geo-fullscreen-filter-panel"]').exists(),
    ).toBe(false)
  })

  it('полноэкранный режим: автор правит свой объект до утверждения', async () => {
    const editable: GeoFeature = {
      ...LINE,
      id: '21',
      properties: {
        ...LINE.properties,
        id: '21',
        name: 'Трек на проверке',
        author: { id: 'me', displayName: 'Я', avatarUrl: null },
        review: {
          round: 1,
          dueAt: '2026-12-22T00:00:00.000Z',
          approvedAt: null,
          approvedBy: null,
          assignees: [],
        },
      },
    }
    vi.mocked(listGeoObjects).mockResolvedValue(collection([editable]))
    vi.mocked(updateGeoObjectTrack).mockResolvedValue({
      ...editable,
      properties: { ...editable.properties, description: 'Правка' },
    })

    const wrapper = mountView([], true)
    await flushPromises()
    wrapper.findComponent({ name: 'GeoMap' }).vm.$emit('select', editable)
    await flushPromises()
    wrapper
      .findComponent({ name: 'GeoMap' })
      .vm.$emit('toggle-fullscreen')
    await flushPromises()

    const edit = wrapper.find('[data-test="geo-edit"]')
    expect(edit.exists()).toBe(true)
    expect(edit.attributes('disabled')).toBeUndefined()

    // Секция добавления/правки свёрнута — клик «Редактировать» раскрывает её.
    await wrapper
      .find('[data-test="geo-object-section-toggle"]')
      .trigger('click')
    expect(wrapper.find('[data-test="geo-object-section-body"]').exists()).toBe(
      false,
    )
    await edit.trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-test="geo-object-section-body"]').exists()).toBe(
      true,
    )
    // При открытии правки фильтр и экспорт свернуты, секция правки мигает.
    expect(
      wrapper
        .find('[data-test="geo-fullscreen-filter-panel"] [data-test="geo-types"]')
        .exists(),
    ).toBe(false)
    expect(
      wrapper
        .find('[data-test="geo-fullscreen-export-panel"] [data-test="geo-export-body"]')
        .exists(),
    ).toBe(false)
    const section = wrapper.find('[data-test="geo-object-section"]')
    expect(section.classes()).toContain('geo-attention-blink')
    await section.trigger('mouseenter')
    expect(section.classes()).not.toContain('geo-attention-blink')
    const form = wrapper.find(
      '[data-test="geo-fullscreen-object-host"] [data-test="geo-track-form"]',
    )
    expect(form.exists()).toBe(true)
    await form.find('[data-test="geo-form-description"]').setValue('Правка')
    await form.find('[data-test="geo-form-submit"]').trigger('click')
    await flushPromises()
    expect(updateGeoObjectTrack).toHaveBeenCalledWith(
      '21',
      expect.objectContaining({ description: 'Правка' }),
    )
  })

  it('утверждение по SSE скрывает «Редактировать» и закрывает форму правки', async () => {
    const pending: GeoFeature = {
      ...LINE,
      id: '24',
      properties: {
        ...LINE.properties,
        id: '24',
        name: 'Трек на проверке',
        author: { id: 'me', displayName: 'Я', avatarUrl: null },
        review: {
          round: 1,
          dueAt: '2026-12-22T00:00:00.000Z',
          approvedAt: null,
          approvedBy: null,
          assignees: [],
        },
      },
    }
    const approved: GeoFeature = {
      ...pending,
      properties: {
        ...pending.properties,
        review: {
          ...pending.properties.review!,
          approvedAt: '2026-12-19T10:00:00.000Z',
          approvedBy: { id: 'top1', displayName: 'Иван', avatarUrl: null },
        },
      },
    }
    vi.mocked(listGeoObjects).mockResolvedValue(collection([pending]))
    vi.mocked(getGeoObject).mockResolvedValue(approved)
    let pushEvent: ((event: GeoEvent) => void) | null = null
    vi.mocked(subscribeGeoEvents).mockImplementationOnce((_id, onEvent) => {
      pushEvent = onEvent
      return () => {}
    })

    const wrapper = mountView()
    await flushPromises()
    wrapper.findComponent({ name: 'GeoMap' }).vm.$emit('select', pending)
    await flushPromises()
    await wrapper.find('[data-test="geo-edit"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-test="geo-track-form"]').exists()).toBe(true)

    expect(pushEvent).not.toBeNull()
    pushEvent!({
      kind: 'object',
      geoObjectId: '24',
      actorId: 'top1',
      at: '2026-12-19T10:00:00.000Z',
    })
    await flushPromises()

    expect(getGeoObject).toHaveBeenCalledWith('24')
    expect(wrapper.find('[data-test="geo-edit"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="geo-track-form"]').exists()).toBe(false)
  })

  it('чат: сообщение отправляется без флага, системное сообщение отличимо', async () => {
    vi.mocked(listGeoMessages).mockResolvedValue([
      {
        id: 'm1',
        body: 'Тропа сухая',
        kind: 'user',
        createdAt: '2026-12-15T10:00:00.000Z',
        author: { id: 'u2', displayName: 'Максим Ветров', avatarUrl: null },
      },
      {
        id: 'm2',
        body: "изменил описание на 'завалена камнями'",
        kind: 'system',
        createdAt: '2026-12-16T10:00:00.000Z',
        author: { id: 'top1', displayName: 'Иван Топограф', avatarUrl: null },
      },
    ])
    vi.mocked(addGeoMessage).mockResolvedValue({
      id: 'm3',
      body: 'Появился завал',
      kind: 'user',
      createdAt: '2026-12-16T11:00:00.000Z',
      author: { id: 'me', displayName: 'Я', avatarUrl: null },
    })

    const wrapper = mountView()
    await flushPromises()
    wrapper.findComponent({ name: 'GeoMap' }).vm.$emit('select', LINE)
    await flushPromises()

    expect(wrapper.find('[data-test="geo-chat-input"]').classes()).toContain(
      'w-full',
    )
    expect(
      wrapper.find('[data-test="geo-chat-input"]').attributes('placeholder'),
    ).toBe('Пиши сюда')
    expect(wrapper.find('[data-test="geo-chat-send"]').text()).toBe('Отправить')
    const system = wrapper.find('[data-test="geo-chat-system-message"]')
    expect(system.text()).toContain('изменил описание')
    expect(system.text()).not.toContain('системное')
    expect(wrapper.find('[data-test="geo-chat-message"]').text()).toContain(
      'Тропа сухая',
    )

    // Отдельной кнопки «Обратить внимание» больше нет — один треугольник.
    expect(wrapper.find('[data-test="geo-chat-attention"]').exists()).toBe(
      false,
    )

    await wrapper.find('[data-test="geo-chat-input"]').setValue('Появился завал')
    await wrapper.find('[data-test="geo-chat-send"]').trigger('click')
    await flushPromises()
    expect(addGeoMessage).toHaveBeenCalledWith('2', 'Появился завал')
  })

  it('флаг <!>: переключатель у поля, активное состояние и отправка', async () => {
    vi.mocked(listGeoMessages).mockResolvedValue([])
    vi.mocked(listGeoForks).mockResolvedValue([])
    vi.mocked(addGeoMessage).mockResolvedValue({
      id: 'm4',
      body: '<!> Завал',
      kind: 'user',
      createdAt: '2026-12-16T12:00:00.000Z',
      author: { id: 'me', displayName: 'Я', avatarUrl: null },
    })

    const wrapper = mountView()
    await flushPromises()
    wrapper.findComponent({ name: 'GeoMap' }).vm.$emit('select', LINE)
    await flushPromises()

    const flag = wrapper.find('[data-test="geo-chat-flag"]')
    expect(flag.exists()).toBe(true)
    // Неактивное состояние — серый треугольник без подписи.
    expect(flag.text()).toBe('')
    expect(flag.find('[data-test="geo-chat-flag-triangle"]').exists()).toBe(
      true,
    )
    expect(flag.find('[data-test="geo-chat-flag-active"]').exists()).toBe(
      false,
    )
    await flag.trigger('click')
    expect(
      wrapper.find('[data-test="geo-chat-flag-active"]').text(),
    ).toBe('Несоответствие')
    expect(
      wrapper
        .find('[data-test="geo-chat-flag"]')
        .classes()
        .join(' '),
    ).toContain('amber')

    await wrapper.find('[data-test="geo-chat-input"]').setValue('Завал')
    await wrapper.find('[data-test="geo-chat-send"]').trigger('click')
    await flushPromises()
    expect(addGeoMessage).toHaveBeenCalledWith('2', 'Завал', true)
    expect(wrapper.find('[data-test="geo-chat-flag-active"]').exists()).toBe(
      false,
    )

    const topographer = mountView(['topographers'])
    await flushPromises()
    topographer.findComponent({ name: 'GeoMap' }).vm.$emit('select', LINE)
    await flushPromises()
    expect(
      topographer.find('[data-test="geo-chat-flag"]').exists(),
    ).toBe(false)
  })

  it('автор удаляет свой непринятый объект сразу', async () => {
    const pending: GeoFeature = {
      ...LINE,
      id: '72',
      properties: {
        ...LINE.properties,
        id: '72',
        name: 'Свой непринятый',
        author: { id: 'me', displayName: 'Я', avatarUrl: null },
        review: {
          round: 1,
          dueAt: '2026-12-22T00:00:00.000Z',
          approvedAt: null,
          approvedBy: null,
          assignees: [],
        },
      },
    }
    vi.mocked(listGeoObjects).mockResolvedValue(collection([pending]))
    vi.mocked(deleteGeoObjectOwn).mockResolvedValue(undefined)

    const wrapper = mountView()
    await flushPromises()
    wrapper.findComponent({ name: 'GeoMap' }).vm.$emit('select', pending)
    await flushPromises()

    await wrapper.find('[data-test="geo-delete-own"]').trigger('click')
    await flushPromises()

    expect(deleteGeoObjectOwn).toHaveBeenCalledWith('72')
    expect(wrapper.find('[data-test="geo-card"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="geo-action-notice"]').text()).toContain(
      'Объект удалён',
    )
  })

  it('топограф правит описание, тип и фото шестерёнками карточки', async () => {
    const approved: GeoFeature = {
      ...LINE,
      id: '60',
      properties: {
        ...LINE.properties,
        id: '60',
        name: 'Старый трек',
        description: 'Старое описание',
        photos: ['/api/uploads/photos/geo/old.webp'],
        photoItems: [{ id: 'p-old', url: '/api/uploads/photos/geo/old.webp' }],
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
    vi.mocked(editGeoObject).mockResolvedValue({
      ...approved,
      properties: { ...approved.properties, description: 'Новое описание' },
    })

    // Автор после утверждения не редактирует.
    const author = mountView()
    await flushPromises()
    author.findComponent({ name: 'GeoMap' }).vm.$emit('select', approved)
    await flushPromises()
    expect(author.find('[data-test="geo-edit"]').exists()).toBe(false)
    expect(author.find('[data-test="geo-edit-description"]').exists()).toBe(
      false,
    )

    const topographer = mountView(['topographers'])
    await flushPromises()
    topographer.findComponent({ name: 'GeoMap' }).vm.$emit('select', approved)
    await flushPromises()
    // У топографа вместо общей кнопки «Редактировать» — шестерёнки полей.
    expect(topographer.find('[data-test="geo-edit"]').exists()).toBe(false)
    expect(topographer.find('[data-test="geo-edit-type"]').exists()).toBe(true)
    expect(
      topographer.find('[data-test="geo-edit-description"]').exists(),
    ).toBe(true)
    expect(topographer.find('[data-test="geo-edit-photo"]').exists()).toBe(
      true,
    )

    await topographer
      .find('[data-test="geo-edit-description"]')
      .trigger('click')
    await flushPromises()
    // Шестерёнка открывает редактор ниже карточки: фильтр и экспорт
    // свернуты, редактор подсвечен до наведения.
    expect(
      topographer.find('[data-test="geo-filter"] [data-test="geo-types"]').exists(),
    ).toBe(false)
    expect(topographer.find('[data-test="geo-export-body"]').exists()).toBe(
      false,
    )
    const fieldEditor = topographer.find('[data-test="geo-field-editor"]')
    expect(fieldEditor.exists()).toBe(true)
    expect(fieldEditor.classes()).toContain('geo-attention-blink')
    await fieldEditor.trigger('mouseenter')
    expect(fieldEditor.classes()).not.toContain('geo-attention-blink')
    await topographer
      .find('[data-test="geo-edit-description-input"]')
      .setValue('Новое описание')
    await topographer.find('[data-test="geo-edit-save"]').trigger('click')
    await flushPromises()
    expect(editGeoObject).toHaveBeenCalledWith('60', {
      description: 'Новое описание',
    })
    expect(topographer.find('[data-test="geo-card-description"]').text()).toContain(
      'Новое описание',
    )

    await topographer.find('[data-test="geo-edit-type"]').trigger('click')
    expect(
      topographer.find('[data-test="geo-edit-type-select"]').exists(),
    ).toBe(true)
    await topographer.find('[data-test="geo-edit-photo"]').trigger('click')
    expect(topographer.find('[data-test="geo-edit-photo-remove"]').exists()).toBe(
      true,
    )
    vi.mocked(editGeoObject).mockResolvedValue({
      ...approved,
      properties: { ...approved.properties, photos: [], photoItems: [] },
    })
    await topographer
      .find('[data-test="geo-edit-photo-remove"]')
      .trigger('click')
    await flushPromises()
    expect(editGeoObject).toHaveBeenLastCalledWith('60', {
      removePhoto: true,
    })
  })

  it('пометка удаления не убирает трек: он остаётся до подтверждения', async () => {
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

    expect(requestGeoDeletion).toHaveBeenCalledWith('71')
    expect(wrapper.find('[data-test="geo-card"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="geo-action-notice"]').text()).toContain(
      'остаётся опубликованным',
    )
  })

  it('KMZ: браузер разбирает файл, фото среди кандидатов, сохраняется выбранное', async () => {
    const segments = [
      [
        { lng: 60.1, lat: 10.1 },
        { lng: 60.2, lat: 10.2 },
      ],
    ]
    vi.mocked(isZipFile).mockResolvedValue(true)
    vi.mocked(parseKmzFile).mockResolvedValue({
      format: 'kmz',
      segments,
      points: [],
      photos: [
        {
          name: 'one.jpg',
          path: 'files/one.jpg',
          mime: 'image/jpeg',
          data: new Uint8Array([1]),
        },
        {
          name: 'two.jpg',
          path: 'files/two.jpg',
          mime: 'image/jpeg',
          data: new Uint8Array([2]),
        },
      ],
    })
    vi.mocked(createGeoObjectTrack).mockResolvedValue({
      ...LINE,
      id: '90',
      properties: { ...LINE.properties, id: '90', name: 'Из KMZ' },
    })

    const wrapper = mountView()
    await flushPromises()
    await wrapper.find('[data-test="geo-add"]').trigger('click')
    expect(wrapper.find('[data-test="geo-form-name"]').exists()).toBe(false)

    const file = new File(['PK'], 'test3.kmz', {
      type: 'application/vnd.google-earth.kmz',
    })
    const input = wrapper.find('[data-test="geo-form-file"]')
    Object.defineProperty(input.element, 'files', {
      value: [file],
      configurable: true,
    })
    await input.trigger('change')
    await flushPromises()

    expect(isZipFile).toHaveBeenCalledWith(file)
    expect(parseKmzFile).toHaveBeenCalledWith(file)
    expect(
      wrapper.findAll('[data-test^="geo-form-photo-candidate-"]'),
    ).toHaveLength(2)

    await wrapper.find('[data-test="geo-form-photo-check-1"]').setValue(true)
    await wrapper.find('[data-test="geo-form-submit"]').trigger('click')
    await flushPromises()

    expect(buildTrackKml).toHaveBeenCalledWith(segments)
    expect(createGeoObjectTrack).toHaveBeenCalledWith(
      expect.objectContaining({
        sourceFormat: 'kmz',
        file: expect.any(File),
        photos: [expect.any(File)],
      }),
    )
    const kmzPayload = vi.mocked(createGeoObjectTrack).mock.calls[0]?.[0]
    expect(kmzPayload?.file?.name).toBe('track.kml')
    expect(kmzPayload?.photos?.[0]?.name).toBe('two.jpg')
    expect(kmzPayload).not.toHaveProperty('kmzPhoto')
    expect(kmzPayload).not.toHaveProperty('name')
  })

  it('фото: несколько кандидатов, одно отмечено; смена источника чистит файловые, ручные остаются', async () => {
    vi.mocked(createGeoObjectTrack).mockResolvedValue({
      ...LINE,
      id: '91',
      properties: { ...LINE.properties, id: '91', name: 'С фото' },
    })

    const wrapper = mountView()
    await flushPromises()
    await wrapper.find('[data-test="geo-add"]').trigger('click')

    const photosInput = wrapper.find('[data-test="geo-form-photos"]')
    Object.defineProperty(photosInput.element, 'files', {
      value: [
        new File(['a'], 'a.jpg', { type: 'image/jpeg' }),
        new File(['b'], 'b.jpg', { type: 'image/jpeg' }),
      ],
      configurable: true,
    })
    await photosInput.trigger('change')
    await flushPromises()

    expect(
      wrapper.findAll('[data-test^="geo-form-photo-candidate-"]'),
    ).toHaveLength(2)
    expect(
      (wrapper.find('[data-test="geo-form-photo-check-0"]').element as HTMLInputElement)
        .checked,
    ).toBe(true)
    await wrapper.find('[data-test="geo-form-photo-check-1"]').setValue(true)
    expect(
      (wrapper.find('[data-test="geo-form-photo-check-0"]').element as HTMLInputElement)
        .checked,
    ).toBe(false)

    // Файл с одним фото: оно подставляется и становится выбранным.
    vi.mocked(isZipFile).mockResolvedValue(true)
    vi.mocked(parseKmzFile).mockResolvedValue({
      format: 'kmz',
      segments: [
        [
          { lng: 60.1, lat: 10.1 },
          { lng: 60.2, lat: 10.2 },
        ],
      ],
      points: [],
      photos: [
        {
          name: 'from-file.jpg',
          path: 'files/from-file.jpg',
          mime: 'image/jpeg',
          data: new Uint8Array([3]),
        },
      ],
    })
    const fileInput = wrapper.find('[data-test="geo-form-file"]')
    Object.defineProperty(fileInput.element, 'files', {
      value: [new File(['PK'], 'test.kmz', { type: 'application/vnd.google-earth.kmz' })],
      configurable: true,
    })
    await fileInput.trigger('change')
    await flushPromises()
    expect(
      wrapper.findAll('[data-test^="geo-form-photo-candidate-"]'),
    ).toHaveLength(3)
    expect(
      (wrapper.find('[data-test="geo-form-photo-check-2"]').element as HTMLInputElement)
        .checked,
    ).toBe(true)

    // Переключились на ссылку: фото из KMZ исчезло, ручные остались.
    await wrapper.find('[data-test="geo-form-source-link"]').setValue(true)
    await flushPromises()
    expect(
      wrapper.findAll('[data-test^="geo-form-photo-candidate-"]'),
    ).toHaveLength(2)
    expect(wrapper.text()).not.toContain('from-file.jpg')

    await wrapper.find('[data-test="geo-form-photo-check-1"]').setValue(true)
    await wrapper
      .find('[data-test="geo-form-link"]')
      .setValue('https://nakarte.me/#m=13/53/107&nktl=abc')
    await wrapper.find('[data-test="geo-form-submit"]').trigger('click')
    await flushPromises()

    const payload = vi.mocked(createGeoObjectTrack).mock.calls[0]?.[0]
    expect(payload?.nakarteUrl).toBe('https://nakarte.me/#m=13/53/107&nktl=abc')
    expect(payload?.file).toBeUndefined()
    expect(payload?.photos).toHaveLength(1)
    expect(payload?.photos?.[0]?.name).toBe('b.jpg')
  })

  it('Новый трек: вспышка при открытии не повторяется в полном экране', async () => {
    const wrapper = mountView([], true)
    await flushPromises()
    await wrapper.find('[data-test="geo-add"]').trigger('click')
    await flushPromises()

    expect(
      wrapper.find('[data-test="geo-object-section"]').classes(),
    ).toContain('geo-open-attention')

    wrapper.findComponent({ name: 'GeoMap' }).vm.$emit('toggle-fullscreen')
    await flushPromises()
    expect(
      wrapper.find('[data-test="geo-object-section"]').classes(),
    ).not.toContain('geo-open-attention')
  })

  it('Новый трек: миниатюры фото без подписей, секция «Фото» сворачивается', async () => {
    vi.mocked(isZipFile).mockResolvedValue(true)
    vi.mocked(parseKmzFile).mockResolvedValue({
      format: 'kmz',
      segments: [
        [
          { lng: 60.1, lat: 10.1 },
          { lng: 60.2, lat: 10.2 },
        ],
      ],
      points: [],
      photos: [
        {
          name: 'one.jpg',
          path: 'files/one.jpg',
          mime: 'image/jpeg',
          data: new Uint8Array([1]),
        },
        {
          name: 'two.jpg',
          path: 'files/two.jpg',
          mime: 'image/jpeg',
          data: new Uint8Array([2]),
        },
      ],
    })

    const wrapper = mountView()
    await flushPromises()
    await wrapper.find('[data-test="geo-add"]').trigger('click')
    const input = wrapper.find('[data-test="geo-form-file"]')
    Object.defineProperty(input.element, 'files', {
      value: [
        new File(['PK'], 'with-photos.kmz', {
          type: 'application/vnd.google-earth.kmz',
        }),
      ],
      configurable: true,
    })
    await input.trigger('change')
    await flushPromises()

    const candidates = wrapper.findAll(
      '[data-test^="geo-form-photo-candidate-"]',
    )
    expect(candidates).toHaveLength(2)
    expect(candidates[0]?.text()).not.toContain('Из KMZ')
    expect(candidates[0]?.text()).not.toContain('one.jpg')
    expect(candidates[0]?.find('img').attributes('alt')).toBe('one.jpg')

    const toggle = wrapper.find('[data-test="geo-form-photos-toggle"]')
    expect(toggle.attributes('aria-expanded')).toBe('true')
    await toggle.trigger('click')
    expect(
      wrapper.find('[data-test="geo-form-photo-candidates"]').exists(),
    ).toBe(false)
    expect(
      wrapper.find('[data-test="geo-form-photos-button"]').exists(),
    ).toBe(false)
    await toggle.trigger('click')
    expect(
      wrapper.find('[data-test="geo-form-photo-candidates"]').exists(),
    ).toBe(true)
  })

  it('Новый трек: секции точек, «Развилка» первой, публикация вместе с треком', async () => {
    vi.mocked(createGeoObjectTrack).mockResolvedValue({
      ...LINE,
      id: '92',
      properties: { ...LINE.properties, id: '92', name: 'Трек с точками' },
    })
    vi.mocked(createGeoObjectPoint).mockResolvedValue({
      ...POINT,
      id: '301',
      properties: { ...POINT.properties, id: '301' },
    })
    vi.mocked(createGeoObjectFork).mockResolvedValue({
      id: '501',
      trackId: '92',
      arms: 4,
      description: 'Развилка на тропу',
      photoUrl: null,
      createdAt: '2026-12-25T00:00:00.000Z',
    })
    vi.mocked(isZipFile).mockResolvedValue(true)
    const photo = {
      name: 'fork.jpg',
      path: 'files/fork.jpg',
      mime: 'image/jpeg',
      data: new Uint8Array([1]),
    }
    vi.mocked(parseKmzFile).mockResolvedValue({
      format: 'kmz',
      segments: [
        [
          { lng: 60.1, lat: 10.1 },
          { lng: 60.2, lat: 10.2 },
        ],
      ],
      points: [
        { lng: 60.11, lat: 10.11 },
        { lng: 60.12, lat: 10.12 },
      ],
      pointEntries: [
        {
          lng: 60.11,
          lat: 10.11,
          name: 'Точка 1',
          description: 'Старая изба у ручья',
          photos: [photo],
          audio: [],
          video: [],
        },
        {
          lng: 60.12,
          lat: 10.12,
          name: 'Узел',
          description: 'Развилка на тропу',
          photos: [photo],
          audio: [],
          video: [],
        },
      ],
      photos: [photo],
    })

    const wrapper = mountView()
    await flushPromises()
    await wrapper.find('[data-test="geo-add"]').trigger('click')
    const input = wrapper.find('[data-test="geo-form-file"]')
    Object.defineProperty(input.element, 'files', {
      value: [
        new File(['PK'], 'with-points.kmz', {
          type: 'application/vnd.google-earth.kmz',
        }),
      ],
      configurable: true,
    })
    await input.trigger('change')
    await flushPromises()

    expect(
      wrapper.find('[data-test="geo-track-points-section"]').exists(),
    ).toBe(true)
    // Точки вложены в общую секцию «На треке …», а не идут отдельными
    // соседними секциями формы.
    expect(
      wrapper
        .find(
          '[data-test="geo-track-points-section"] [data-test="geo-form-track-point-toggle-0"]',
        )
        .exists(),
    ).toBe(true)
    expect(
      wrapper.findAll('[data-test^="geo-form-track-point-toggle-"]'),
    ).toHaveLength(2)
    // Все секции точек изначально свёрнуты, даже первая.
    expect(
      wrapper
        .findAll('[data-test^="geo-form-track-point-toggle-"]')
        .every((button) => button.attributes('aria-expanded') === 'false'),
    ).toBe(true)
    await wrapper.find('[data-test="geo-form-track-point-toggle-0"]').trigger('click')
    await flushPromises()

    // Мини-карта точки видит окружающие объекты и линию добавляемого трека.
    const miniMap = wrapper
      .findAllComponents({ name: 'GeoMap' })
      .find((component) => component.props('mini'))
    expect(miniMap?.props('features')).toHaveLength(2)
    expect(miniMap?.props('draftLine')).toEqual([
      [
        { lng: 60.1, lat: 10.1 },
        { lng: 60.2, lat: 10.2 },
      ],
    ])

    const select0 = wrapper.find('[data-test="geo-form-track-point-type-0"]')
    const options = select0.findAll('option')
    expect(options[0]?.text()).toBe('Развилка')
    expect(options[1]?.text()).toBe('пропустить')
    const placeholder = options.find((option) => option.text() === 'не задан')
    expect(placeholder?.attributes('disabled')).toBeDefined()
    expect(placeholder?.attributes('hidden')).toBeDefined()
    expect((select0.element as HTMLSelectElement).value).toBe('')
    expect(
      (
        wrapper.find(
          '[data-test="geo-form-track-point-description-0"]',
        ).element as HTMLTextAreaElement
      ).value,
    ).toBe('Старая изба у ручья')

    await select0.setValue('hut')
    await wrapper.find('[data-test="geo-form-track-point-toggle-1"]').trigger('click')
    await flushPromises()
    await wrapper
      .find('[data-test="geo-form-track-point-type-1"]')
      .setValue('__fork')
    // Кнопки лучей 3/4/5/6 — круглые, без видимых подписей, подпись склоняется.
    expect(
      wrapper.findAll('[data-test^="geo-form-track-point-arms-1-"]'),
    ).toHaveLength(4)
    expect(
      wrapper.find('[data-test="geo-form-track-point-fork-1"]').text(),
    ).toContain('Форма развилки — 3 луча')
    await wrapper
      .find('[data-test="geo-form-track-point-arms-1-5"]')
      .setValue(true)
    expect(
      wrapper.find('[data-test="geo-form-track-point-fork-1"]').text(),
    ).toContain('Форма развилки — 5 лучей')
    expect(
      wrapper.find('[data-test="geo-form-track-point-photos-1"]').exists(),
    ).toBe(false)

    await wrapper.find('[data-test="geo-form-submit"]').trigger('click')
    await flushPromises()

    expect(createGeoObjectTrack).toHaveBeenCalledTimes(1)
    expect(createGeoObjectPoint).toHaveBeenCalledTimes(1)
    expect(createGeoObjectPoint).toHaveBeenCalledWith(
      expect.objectContaining({
        typeCode: 'hut',
        trackId: '92',
        description: 'Старая изба у ручья',
      }),
    )
    expect(createGeoObjectFork).toHaveBeenCalledTimes(1)
    expect(vi.mocked(createGeoObjectFork).mock.calls[0]?.[0]).toBe('92')
    expect(vi.mocked(createGeoObjectFork).mock.calls[0]?.[1]).toMatchObject({
      arms: 5,
      description: 'Развилка на тропу',
    })
    expect(vi.mocked(createGeoObjectFork).mock.calls[0]?.[1]).not.toHaveProperty(
      'typeCode',
    )
    expect(
      vi.mocked(createGeoObjectFork).mock.calls[0]?.[1]?.photos?.[0]?.name,
    ).toBe('fork.jpg')
    expect(wrapper.find('[data-test="geo-track-form"]').exists()).toBe(false)
  })

  it('Новый трек: пропущенные и «не задан» точки не отправляются', async () => {
    vi.mocked(createGeoObjectTrack).mockResolvedValue({
      ...LINE,
      id: '93',
      properties: { ...LINE.properties, id: '93', name: 'Трек без точек' },
    })
    vi.mocked(isZipFile).mockResolvedValue(true)
    vi.mocked(parseKmzFile).mockResolvedValue({
      format: 'kmz',
      segments: [
        [
          { lng: 60.1, lat: 10.1 },
          { lng: 60.2, lat: 10.2 },
        ],
      ],
      points: [
        { lng: 60.11, lat: 10.11 },
        { lng: 60.12, lat: 10.12 },
      ],
      pointEntries: [
        {
          lng: 60.11,
          lat: 10.11,
          name: 'Точка 1',
          description: '',
          photos: [],
          audio: [],
          video: [],
        },
        {
          lng: 60.12,
          lat: 10.12,
          name: 'Точка 2',
          description: '',
          photos: [],
          audio: [],
          video: [],
        },
      ],
      photos: [],
    })

    const wrapper = mountView()
    await flushPromises()
    await wrapper.find('[data-test="geo-add"]').trigger('click')
    const input = wrapper.find('[data-test="geo-form-file"]')
    Object.defineProperty(input.element, 'files', {
      value: [
        new File(['PK'], 'skip.kmz', {
          type: 'application/vnd.google-earth.kmz',
        }),
      ],
      configurable: true,
    })
    await input.trigger('change')
    await flushPromises()

    await wrapper.find('[data-test="geo-form-track-point-toggle-1"]').trigger('click')
    await flushPromises()
    await wrapper
      .find('[data-test="geo-form-track-point-type-1"]')
      .setValue('__skip')
    await wrapper.find('[data-test="geo-form-submit"]').trigger('click')
    await flushPromises()

    expect(createGeoObjectTrack).toHaveBeenCalledTimes(1)
    expect(createGeoObjectPoint).not.toHaveBeenCalled()
    expect(createGeoObjectFork).not.toHaveBeenCalled()
    expect(wrapper.find('[data-test="geo-track-form"]').exists()).toBe(false)
  })

  it('Новый трек: при частичном сбое трек не создаётся заново, оставшаяся секция ждёт', async () => {
    vi.mocked(createGeoObjectTrack).mockResolvedValue({
      ...LINE,
      id: '94',
      properties: { ...LINE.properties, id: '94', name: 'Трек с точками' },
    })
    vi.mocked(createGeoObjectPoint)
      .mockResolvedValueOnce({
        ...POINT,
        id: '311',
        properties: { ...POINT.properties, id: '311' },
      })
      .mockRejectedValueOnce(new Error('Сервер недоступен'))
    vi.mocked(isZipFile).mockResolvedValue(true)
    vi.mocked(parseKmzFile).mockResolvedValue({
      format: 'kmz',
      segments: [
        [
          { lng: 60.1, lat: 10.1 },
          { lng: 60.2, lat: 10.2 },
        ],
      ],
      points: [
        { lng: 60.11, lat: 10.11 },
        { lng: 60.12, lat: 10.12 },
      ],
      pointEntries: [
        {
          lng: 60.11,
          lat: 10.11,
          name: 'Точка 1',
          description: '',
          photos: [],
          audio: [],
          video: [],
        },
        {
          lng: 60.12,
          lat: 10.12,
          name: 'Точка 2',
          description: '',
          photos: [],
          audio: [],
          video: [],
        },
      ],
      photos: [],
    })

    const wrapper = mountView()
    await flushPromises()
    await wrapper.find('[data-test="geo-add"]').trigger('click')
    const input = wrapper.find('[data-test="geo-form-file"]')
    Object.defineProperty(input.element, 'files', {
      value: [
        new File(['PK'], 'partial.kmz', {
          type: 'application/vnd.google-earth.kmz',
        }),
      ],
      configurable: true,
    })
    await input.trigger('change')
    await flushPromises()
    await wrapper.find('[data-test="geo-form-track-point-toggle-0"]').trigger('click')
    await flushPromises()
    await wrapper.find('[data-test="geo-form-track-point-type-0"]').setValue('hut')
    await wrapper.find('[data-test="geo-form-track-point-toggle-1"]').trigger('click')
    await flushPromises()
    await wrapper.find('[data-test="geo-form-track-point-type-1"]').setValue('hut')
    await wrapper.find('[data-test="geo-form-submit"]').trigger('click')
    await flushPromises()

    expect(createGeoObjectTrack).toHaveBeenCalledTimes(1)
    expect(createGeoObjectPoint).toHaveBeenCalledTimes(2)
    expect(wrapper.find('[data-test="geo-track-form"]').exists()).toBe(true)
    expect(
      wrapper.find('[data-test="geo-form-track-published-hint"]').exists(),
    ).toBe(true)
    expect(wrapper.find('[data-test="geo-form-error"]').text()).toContain(
      'Трек опубликован',
    )
    expect(wrapper.find('[data-test="geo-form-error"]').text()).toContain(
      'Сервер недоступен',
    )
    expect(
      wrapper.findAll('[data-test^="geo-form-track-point-toggle-"]'),
    ).toHaveLength(1)

    vi.mocked(createGeoObjectPoint).mockResolvedValueOnce({
      ...POINT,
      id: '312',
      properties: { ...POINT.properties, id: '312' },
    })
    await wrapper.find('[data-test="geo-form-submit"]').trigger('click')
    await flushPromises()

    expect(createGeoObjectTrack).toHaveBeenCalledTimes(1)
    expect(createGeoObjectPoint).toHaveBeenCalledTimes(3)
    expect(wrapper.find('[data-test="geo-track-form"]').exists()).toBe(false)
  })

  it('Новый трек: дубль координат — жёсткий пропуск, но развилкой стать может', async () => {
    vi.mocked(isZipFile).mockResolvedValue(true)
    vi.mocked(parseKmzFile).mockResolvedValue({
      format: 'kmz',
      segments: [
        [
          { lng: 60.1, lat: 10.1 },
          { lng: 60.2, lat: 10.2 },
        ],
      ],
      points: [
        { lng: 60.11, lat: 10.11 },
        { lng: 60.12, lat: 10.12 },
      ],
      pointEntries: [
        {
          lng: 60.11,
          lat: 10.11,
          name: 'Точка 1',
          description: '',
          photos: [],
          audio: [],
          video: [],
        },
        {
          lng: 60.12,
          lat: 10.12,
          name: 'Точка 2',
          description: '',
          photos: [],
          audio: [],
          video: [],
        },
      ],
      photos: [],
    })
    vi.mocked(listGeoObjects).mockResolvedValue(
      collection([
        {
          ...POINT,
          geometry: { type: 'Point', coordinates: [60.11, 10.11] },
        },
      ]),
    )

    const wrapper = mountView()
    await flushPromises()
    await wrapper.find('[data-test="geo-add"]').trigger('click')
    const input = wrapper.find('[data-test="geo-form-file"]')
    Object.defineProperty(input.element, 'files', {
      value: [
        new File(['PK'], 'duplicate.kmz', {
          type: 'application/vnd.google-earth.kmz',
        }),
      ],
      configurable: true,
    })
    await input.trigger('change')
    await flushPromises()

    expect(
      wrapper.find('[data-test="geo-form-track-point-status-0"]').text(),
    ).toBe('Пропустить')
    expect(
      wrapper.find('[data-test="geo-form-track-point-duplicate-0"]').exists(),
    ).toBe(true)

    await wrapper.find('[data-test="geo-form-track-point-toggle-0"]').trigger('click')
    await flushPromises()
    const select0 = wrapper.find('[data-test="geo-form-track-point-type-0"]')
    expect(select0.find('option[value="hut"]').attributes('disabled')).toBeDefined()
    await select0.setValue('__fork')
    expect(
      wrapper.find('[data-test="geo-form-track-point-status-0"]').text(),
    ).toBe('Развилка')
    expect(
      wrapper.find('[data-test="geo-form-track-point-duplicate-0"]').exists(),
    ).toBe(false)
  })

  it('Новый трек: узел у конца существующего, решение обязательно, «соединить» двигает начало', async () => {
    const existing: GeoFeature = {
      ...LINE,
      id: '9391',
      geometry: {
        type: 'LineString',
        coordinates: [
          [0.0002, 0],
          [0.00008, 0],
        ],
      },
      properties: {
        ...LINE.properties,
        id: '9391',
        name: 'Дорога',
        type: TYPES[1]!,
      },
    }
    vi.mocked(listGeoObjects).mockImplementation(async (_bbox, codes) => {
      if (codes.length === 1 && codes[0] === 'trail') {
        return collection([existing])
      }
      return collection([])
    })
    vi.mocked(isZipFile).mockResolvedValue(true)
    vi.mocked(parseKmzFile).mockResolvedValue({
      format: 'kmz',
      segments: [
        [
          { lng: 0, lat: 0 },
          { lng: 0.001, lat: 0 },
        ],
      ],
      points: [],
      photos: [],
    })
    vi.mocked(createGeoObjectTrack).mockResolvedValue({
      ...LINE,
      id: '9500',
      properties: { ...LINE.properties, id: '9500', name: 'Новый трек' },
    })

    const wrapper = mountView()
    await flushPromises()
    await wrapper.find('[data-test="geo-add"]').trigger('click')
    const input = wrapper.find('[data-test="geo-form-file"]')
    Object.defineProperty(input.element, 'files', {
      value: [
        new File(['PK'], 'near-end.kmz', {
          type: 'application/vnd.google-earth.kmz',
        }),
      ],
      configurable: true,
    })
    await input.trigger('change')
    await flushPromises()
    await flushPromises()

    expect(wrapper.find('[data-test="geo-track-nodes-section"]').exists()).toBe(
      true,
    )
    expect(wrapper.find('[data-test="geo-form-track-node-0"]').exists()).toBe(
      true,
    )
    // Узел вложен в секцию «Узлы трека», а внутри него есть мини-карта.
    expect(
      wrapper
        .find(
          '[data-test="geo-track-nodes-section"] [data-test="geo-form-track-node-0"]',
        )
        .exists(),
    ).toBe(true)
    // Секция узла свёрнута, как и секция точки: сначала только заголовок.
    expect(
      wrapper.find('[data-test="geo-form-track-node-toggle-0"]').attributes(
        'aria-expanded',
      ),
    ).toBe('false')
    expect(
      wrapper.find('[data-test="geo-form-track-node-body-0"]').exists(),
    ).toBe(false)
    expect(
      wrapper.find('[data-test="geo-form-track-node-target-0"]').text(),
    ).toContain('конец трека «Дорога»')
    expect(
      wrapper.find('[data-test="geo-form-track-node-status-0"]').text(),
    ).toBe('Решение не принято')

    await wrapper
      .find('[data-test="geo-form-track-node-toggle-0"]')
      .trigger('click')
    const nodeMap = wrapper
      .findAllComponents({ name: 'GeoMap' })
      .find((component) => component.props('mini'))
    expect(nodeMap?.props('focusPoint')).toEqual({ lat: 0, lng: 0.00008 })
    expect(nodeMap?.props('focusPointMarker')).toBe(true)
    expect(nodeMap?.props('draftLine')?.[0]?.[0]).toEqual({ lng: 0, lat: 0 })

    // Без решения публикация не уходит.
    await wrapper.find('[data-test="geo-form-submit"]').trigger('click')
    await flushPromises()
    expect(createGeoObjectTrack).not.toHaveBeenCalled()
    expect(wrapper.find('[data-test="geo-form-error"]').text()).toContain(
      'по каждому узлу трека',
    )

    await wrapper.find('[data-test="geo-form-track-node-join-0"]').trigger('click')
    await wrapper.find('[data-test="geo-form-submit"]').trigger('click')
    await flushPromises()

    expect(createGeoObjectTrack).toHaveBeenCalledTimes(1)
    const segments = vi.mocked(buildTrackKml).mock.calls.at(-1)?.[0]
    expect(segments?.[0]?.[0]).toEqual({ lng: 0.00008, lat: 0 })
  })

  it('Новый трек: «не соединять» оставляет геометрию как есть', async () => {
    const existing: GeoFeature = {
      ...LINE,
      id: '9392',
      geometry: {
        type: 'LineString',
        coordinates: [
          [0.0002, 0],
          [0.00008, 0],
        ],
      },
      properties: {
        ...LINE.properties,
        id: '9392',
        name: 'Дорога',
        type: TYPES[1]!,
      },
    }
    vi.mocked(listGeoObjects).mockImplementation(async (_bbox, codes) => {
      if (codes.length === 1 && codes[0] === 'trail') {
        return collection([existing])
      }
      return collection([])
    })
    vi.mocked(isZipFile).mockResolvedValue(true)
    vi.mocked(parseKmzFile).mockResolvedValue({
      format: 'kmz',
      segments: [
        [
          { lng: 0, lat: 0 },
          { lng: 0.001, lat: 0 },
        ],
      ],
      points: [],
      photos: [],
    })
    vi.mocked(createGeoObjectTrack).mockResolvedValue({
      ...LINE,
      id: '9501',
      properties: { ...LINE.properties, id: '9501', name: 'Новый трек' },
    })

    const wrapper = mountView()
    await flushPromises()
    await wrapper.find('[data-test="geo-add"]').trigger('click')
    const input = wrapper.find('[data-test="geo-form-file"]')
    Object.defineProperty(input.element, 'files', {
      value: [
        new File(['PK'], 'near-end.kmz', {
          type: 'application/vnd.google-earth.kmz',
        }),
      ],
      configurable: true,
    })
    await input.trigger('change')
    await flushPromises()
    await flushPromises()

    await wrapper
      .find('[data-test="geo-form-track-node-toggle-0"]')
      .trigger('click')
    await wrapper.find('[data-test="geo-form-track-node-skip-0"]').trigger('click')
    expect(
      wrapper.find('[data-test="geo-form-track-node-status-0"]').text(),
    ).toBe('Не присоединён')
    expect(wrapper.find('[data-test="geo-form-track-node-0"]').text()).toContain(
      'Узел 1 — начало трека. Не присоединён',
    )
    await wrapper.find('[data-test="geo-form-submit"]').trigger('click')
    await flushPromises()

    expect(createGeoObjectTrack).toHaveBeenCalledTimes(1)
    const segments = vi.mocked(buildTrackKml).mock.calls.at(-1)?.[0]
    expect(segments?.[0]?.[0]).toEqual({ lng: 0, lat: 0 })
  })

  it('Новый трек: точка-развилка в круге существующей развилки не публикуется', async () => {
    const existing: GeoFeature = {
      ...LINE,
      id: '9393',
      geometry: {
        type: 'LineString',
        coordinates: [
          [60.0, 10.0],
          [60.3, 10.0],
        ],
      },
      properties: {
        ...LINE.properties,
        id: '9393',
        name: 'Дорога с развилкой',
        type: TYPES[1]!,
      },
    }
    // Новый трек отходит от развилки, а не идёт вдоль существующего.
    const forkPoint = { lng: 60.1, lat: 10.0 }
    const fork: GeoForkMarker = {
      id: 'f1',
      trackId: '9393',
      arms: 4,
      lng: forkPoint.lng,
      lat: forkPoint.lat,
      description: 'Старая развилка',
      photoUrl: null,
      createdAt: '2026-12-25T00:00:00.000Z',
    }
    vi.mocked(listGeoObjects).mockImplementation(async (_bbox, codes) =>
      codes.includes('trail') ? collection([existing]) : collection([]),
    )
    vi.mocked(listGeoForks).mockResolvedValue([fork])
    vi.mocked(isZipFile).mockResolvedValue(true)
    vi.mocked(parseKmzFile).mockResolvedValue({
      format: 'kmz',
      segments: [[forkPoint, { lng: 60.1, lat: 10.1 }]],
      points: [forkPoint],
      photos: [],
    })
    vi.mocked(createGeoObjectTrack).mockResolvedValue({
      ...LINE,
      id: '9600',
      properties: { ...LINE.properties, id: '9600', name: 'Новый трек' },
    })

    const wrapper = mountView()
    await flushPromises()
    await wrapper.find('[data-test="geo-add"]').trigger('click')
    const input = wrapper.find('[data-test="geo-form-file"]')
    Object.defineProperty(input.element, 'files', {
      value: [
        new File(['PK'], 'fork-near.kmz', {
          type: 'application/vnd.google-earth.kmz',
        }),
      ],
      configurable: true,
    })
    await input.trigger('change')
    await flushPromises()
    await flushPromises()

    // Узел трека в точке развилки — привязка к развилке существующего.
    expect(
      wrapper.find('[data-test="geo-form-track-node-target-0"]').text(),
    ).toContain('развилка трека «Дорога с развилкой»')
    await wrapper
      .find('[data-test="geo-form-track-point-toggle-0"]')
      .trigger('click')
    const select = wrapper.find('[data-test="geo-form-track-point-type-0"]')
    await select.setValue('__fork')
    await flushPromises()

    // Точка-развилка убрана из публикации: рядом уже есть развилка.
    expect((select.element as HTMLSelectElement).value).toBe('__skip')
    expect(
      wrapper.find('[data-test="geo-form-track-point-status-0"]').text(),
    ).toBe('Развилка уже есть')
    expect(
      wrapper
        .find('[data-test="geo-form-track-point-fork-duplicate-0"]')
        .text(),
    ).toContain('Дорога с развилкой')

    await wrapper
      .find('[data-test="geo-form-track-node-toggle-0"]')
      .trigger('click')
    await wrapper.find('[data-test="geo-form-track-node-join-0"]').trigger('click')
    await wrapper.find('[data-test="geo-form-submit"]').trigger('click')
    await flushPromises()

    expect(createGeoObjectTrack).toHaveBeenCalledTimes(1)
    expect(createGeoObjectFork).not.toHaveBeenCalled()
    expect(createGeoObjectPoint).not.toHaveBeenCalled()
    // Геометрия нового трека совмещена с существующей развилкой.
    const segments = vi.mocked(buildTrackKml).mock.calls.at(-1)?.[0]
    expect(segments?.[0]?.[0]).toEqual({ lng: 60.1, lat: 10.0 })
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

    const wrapper = mountView()
    await flushPromises()

    await wrapper.find('[data-test="geo-add"]').trigger('click')
    expect(wrapper.find('[data-test="geo-form-name"]').exists()).toBe(false)
    await wrapper.find('[data-test="geo-form-description"]').setValue('Описание')
    await wrapper.find('[data-test="geo-form-source-link"]').setValue(true)
    await wrapper
      .find('[data-test="geo-form-link"]')
      .setValue('https://nakarte.me/#m=13/53/107&nktl=abc')
    const nakarteSite = wrapper.find('[data-test="geo-form-nakarte-site"]')
    expect(nakarteSite.text()).toBe('сайт nakarte.me')
    expect(nakarteSite.attributes('href')).toBe('https://nakarte.me/')
    expect(nakarteSite.attributes('target')).toBe('_blank')
    await wrapper.find('[data-test="geo-form-submit"]').trigger('click')
    await flushPromises()

    expect(createGeoObjectTrack).toHaveBeenCalledWith(
      expect.objectContaining({
        typeCode: 'trail',
        description: 'Описание',
        nakarteUrl: 'https://nakarte.me/#m=13/53/107&nktl=abc',
      }),
    )
    const payload = vi.mocked(createGeoObjectTrack).mock.calls[0]?.[0]
    expect(payload).not.toHaveProperty('name')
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

    const wrapper = mountView()
    await flushPromises()
    wrapper.findComponent({ name: 'GeoMap' }).vm.$emit('select', editable)
    await wrapper.vm.$nextTick()

    await wrapper.find('[data-test="geo-edit"]').trigger('click')
    expect(wrapper.find('[data-test="geo-form-name"]').exists()).toBe(false)
    await wrapper.find('[data-test="geo-form-submit"]').trigger('click')
    await flushPromises()

    expect(updateGeoObjectTrack).toHaveBeenCalledWith(
      '20',
      expect.objectContaining({ typeCode: 'trail' }),
    )
    const editPayload = vi.mocked(updateGeoObjectTrack).mock.calls[0]?.[1]
    expect(editPayload).not.toHaveProperty('name')
    expect(wrapper.find('[data-test="geo-card-name"]').text()).toBe(
      'Трек после правки',
    )
  })

  it('автор правит свою точку до утверждения', async () => {
    const editable: GeoFeature = {
      ...POINT,
      id: '40',
      properties: {
        ...POINT.properties,
        id: '40',
        name: 'Изба до правки',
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
      properties: { ...editable.properties, description: 'Правка точки' },
    })

    const wrapper = mountView()
    await flushPromises()
    wrapper.findComponent({ name: 'GeoMap' }).vm.$emit('select', editable)
    await wrapper.vm.$nextTick()

    const edit = wrapper.find('[data-test="geo-edit"]')
    expect(edit.exists()).toBe(true)
    await edit.trigger('click')
    expect(wrapper.find('[data-test="geo-track-form"] h2').text()).toBe(
      'Правка точки',
    )
    await wrapper
      .find('[data-test="geo-form-description"]')
      .setValue('Правка точки')
    await wrapper.find('[data-test="geo-form-submit"]').trigger('click')
    await flushPromises()

    expect(updateGeoObjectTrack).toHaveBeenCalledWith(
      '40',
      expect.objectContaining({
        typeCode: 'hut',
        description: 'Правка точки',
      }),
    )
    const payload = vi.mocked(updateGeoObjectTrack).mock.calls[0]?.[1]
    // Новый файл не выбирали — геометрия не отправляется.
    expect(payload).not.toHaveProperty('file')
    expect(payload).not.toHaveProperty('nakarteUrl')
  })

  it('автор не правит утверждённую точку', async () => {
    const approved: GeoFeature = {
      ...POINT,
      id: '41',
      properties: {
        ...POINT.properties,
        id: '41',
        name: 'Изба утверждённая',
        author: { id: 'me', displayName: 'Я', avatarUrl: null },
        review: {
          round: 1,
          dueAt: '2026-12-22T00:00:00.000Z',
          approvedAt: '2026-12-19T10:00:00.000Z',
          approvedBy: { id: 'top1', displayName: 'Топограф', avatarUrl: null },
          assignees: [],
        },
      },
    }
    vi.mocked(listGeoObjects).mockResolvedValue(collection([approved]))

    const wrapper = mountView()
    await flushPromises()
    wrapper.findComponent({ name: 'GeoMap' }).vm.$emit('select', approved)
    await flushPromises()

    expect(wrapper.find('[data-test="geo-edit"]').exists()).toBe(false)
  })

  it('любой топограф утверждает и отклоняет объект на проверке', async () => {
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
          assignees: [
            { id: 'other', displayName: 'Другой топограф', avatarUrl: null },
          ],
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
    vi.mocked(rejectGeoObjectTrack).mockResolvedValue(undefined)

    const wrapper = mountView(['topographers'])
    await flushPromises()
    wrapper.findComponent({ name: 'GeoMap' }).vm.$emit('select', pending)
    await wrapper.vm.$nextTick()

    await wrapper.find('[data-test="geo-approve"]').trigger('click')
    await flushPromises()
    expect(approveGeoObjectTrack).toHaveBeenCalledWith('30')

    wrapper.findComponent({ name: 'GeoMap' }).vm.$emit('select', pending)
    await wrapper.vm.$nextTick()
    await wrapper.find('[data-test="geo-reject"]').trigger('click')
    expect(wrapper.find('[data-test="geo-reject-question"]').exists()).toBe(true)
    expect(rejectGeoObjectTrack).not.toHaveBeenCalled()
    await wrapper.find('[data-test="geo-reject-scoundrel"]').trigger('click')
    await flushPromises()
    expect(rejectGeoObjectTrack).toHaveBeenCalledWith('30', 'scoundrel')
    expect(wrapper.find('[data-test="geo-card"]').exists()).toBe(false)
  })

  it('предложение фото: кнопка в чате, фото видно только топографу, выбор и отказ', async () => {
    const proposalFeature: GeoFeature = {
      ...LINE,
      id: '40',
      properties: {
        ...LINE.properties,
        id: '40',
        name: 'Трек с предложением',
        photos: [],
        photoItems: [],
        review: {
          round: 1,
          dueAt: null,
          approvedAt: '2026-12-15T10:00:00.000Z',
          approvedBy: { id: 'top1', displayName: 'Иван', avatarUrl: null },
          assignees: [],
        },
      },
    }
    const proposalMessage = {
      id: '100',
      body: 'предложил новое фото',
      createdAt: '2026-12-18T10:00:00.000Z',
      author: { id: 'u2', displayName: 'Максим Ветров', avatarUrl: null },
      kind: 'user' as const,
      photoProposal: {
        id: '7',
        photoUrl: '/api/uploads/photos/proposal.webp',
        canDecide: true,
      },
    }
    vi.mocked(listGeoObjects).mockResolvedValue(
      collection([proposalFeature]),
    )
    vi.mocked(listGeoMessages).mockResolvedValue([
      {
        ...proposalMessage,
        photoProposal: {
          id: '7',
          photoUrl: null,
          canDecide: false,
        },
      },
    ])

    // Обычный пользователь видит сообщение и кнопку, но не видит фото и не решает.
    const regular = mountView()
    await flushPromises()
    regular.findComponent({ name: 'GeoMap' }).vm.$emit('select', proposalFeature)
    await flushPromises()
    expect(regular.find('[data-test="geo-photo-proposal"]').exists()).toBe(true)
    expect(regular.find('[data-test="geo-chat-proposal"]').exists()).toBe(false)
    expect(
      regular.find('[data-test="geo-chat-message"]').text(),
    ).toContain('предложил новое фото')

    // Загрузка одного фото отправляет предложение и добавляет сообщение.
    vi.mocked(proposeGeoPhoto).mockResolvedValue({
      ...proposalMessage,
      id: '101',
      photoProposal: { id: '8', photoUrl: null, canDecide: false },
    })
    const proposalInput = regular.find(
      '[data-test="geo-photo-proposal-input"]',
    )
    Object.defineProperty(proposalInput.element, 'files', {
      value: [new File(['x'], 'photo.jpg', { type: 'image/jpeg' })],
      configurable: true,
    })
    await proposalInput.trigger('change')
    await flushPromises()
    expect(proposeGeoPhoto).toHaveBeenCalledWith('40', expect.any(File))
    expect(
      regular.find('[data-test="geo-chat-message"]').text(),
    ).toContain('предложил новое фото')

    // Топограф видит фото и кнопки «Выбрать эту» / «Нет».
    vi.mocked(listGeoMessages).mockResolvedValue([proposalMessage])
    vi.mocked(acceptGeoPhotoProposal).mockResolvedValue({
      ...proposalFeature,
      properties: {
        ...proposalFeature.properties,
        photos: ['/api/uploads/photos/proposal.webp'],
        photoItems: [
          { id: 'p-new', url: '/api/uploads/photos/proposal.webp' },
        ],
      },
    })
    const topographer = mountView(['topographers'])
    await flushPromises()
    topographer
      .findComponent({ name: 'GeoMap' })
      .vm.$emit('select', proposalFeature)
    await flushPromises()
    expect(topographer.find('[data-test="geo-chat-proposal"]').exists()).toBe(
      true,
    )
    expect(
      topographer
        .find('[data-test="geo-chat-proposal-photo"]')
        .attributes('src'),
    ).toBe('/api/uploads/photos/proposal.webp')
    await topographer
      .find('[data-test="geo-proposal-accept"]')
      .trigger('click')
    await flushPromises()
    expect(acceptGeoPhotoProposal).toHaveBeenCalledWith('40', '7')

    vi.mocked(declineGeoPhotoProposal).mockResolvedValue(undefined)
    vi.mocked(listGeoMessages).mockResolvedValue([proposalMessage])
    const second = mountView(['topographers'])
    await flushPromises()
    second.findComponent({ name: 'GeoMap' }).vm.$emit('select', proposalFeature)
    await flushPromises()
    await second.find('[data-test="geo-proposal-decline"]').trigger('click')
    await flushPromises()
    expect(declineGeoPhotoProposal).toHaveBeenCalledWith('40', '7')
  })

  it('после 38 дизлайков чат, предложение фото и публикация закрыты', async () => {
    vi.mocked(getGeoStatus).mockResolvedValue({ banned: true, dislikes: 38 })
    const wrapper = mountView()
    await flushPromises()
    wrapper.findComponent({ name: 'GeoMap' }).vm.$emit('select', LINE)
    await flushPromises()

    expect(wrapper.find('[data-test="geo-banned-notice"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="geo-add"]').attributes('disabled')).toBeDefined()
    expect(wrapper.find('[data-test="geo-chat-input"]').attributes('disabled')).toBeDefined()
    expect(
      wrapper.find('[data-test="geo-photo-proposal"]').attributes('disabled'),
    ).toBeDefined()
    expect(wrapper.find('[data-test="geo-chat-closed"]').exists()).toBe(true)
  })

  it('восстанавливает состояние из sessionStorage: фильтры, сезон и объект', async () => {
    window.sessionStorage.setItem(
      'ph.tracks.state.v1',
      JSON.stringify({
        version: 1,
        view: {
          bbox: { minLon: 100, minLat: 50, maxLon: 105, maxLat: 55 },
          center: [52, 104],
          zoom: 9,
        },
        types: ['hut'],
        authors: ['u2'],
        skiSeason: 'previous',
        selectedObjectId: '1',
        fullscreen: false,
      }),
    )
    vi.mocked(listUsersByIds).mockResolvedValue([
      {
        id: 'u2',
        displayName: 'Максим Ветров',
        avatarUrl: '/api/uploads/avatars/u2.webp',
      },
    ])
    vi.mocked(getGeoObject).mockResolvedValue(POINT)

    const wrapper = mountView()
    await flushPromises()

    expect(listGeoObjects).toHaveBeenLastCalledWith(
      testData.bbox,
      ['hut'],
      ['u2'],
      'previous',
    )
    expect(getGeoObject).toHaveBeenCalledWith('1')
    expect(wrapper.find('[data-test="geo-card-name"]').text()).toBe(
      'Изба на Малом Море',
    )
    expect(
      wrapper.findComponent({ name: 'GeoMap' }).props('initialView'),
    ).toEqual({ center: [52, 104], zoom: 9 })
    expect(listUsersByIds).toHaveBeenCalledWith(['u2'])
    const chip = wrapper.find('[data-test="geo-filter-author-chip"]')
    expect(chip.text()).toContain('Максим Ветров')
    expect(chip.find('img').attributes('src')).toBe(
      '/api/uploads/avatars/u2.webp',
    )
  })

  it('исчезнувший объект из состояния карточку не открывает', async () => {
    window.sessionStorage.setItem(
      'ph.tracks.state.v1',
      JSON.stringify({
        version: 1,
        view: null,
        types: ['hut', 'trail'],
        authors: [],
        skiSeason: 'current',
        selectedObjectId: '999',
        fullscreen: false,
      }),
    )

    const wrapper = mountView()
    await flushPromises()

    expect(wrapper.find('[data-test="geo-card"]').exists()).toBe(false)
    const saved = JSON.parse(
      window.sessionStorage.getItem('ph.tracks.state.v1') ?? '{}',
    ) as { selectedObjectId?: string | null }
    expect(saved.selectedObjectId).toBeNull()
  })

  it('сезон «Лыжни»: по умолчанию эта зима, доступен только при отмеченной Лыжне', async () => {
    const withSki: GeoType[] = [
      ...TYPES,
      {
        code: 'ski_track',
        name: 'Лыжня',
        geometryKind: 'line',
        icon: 'snowflake',
        color: '#0284c7',
        sortOrder: 60,
      },
    ]
    vi.mocked(listGeoTypes).mockResolvedValue(withSki)
    window.sessionStorage.setItem(
      'ph.tracks.state.v1',
      JSON.stringify({
        version: 1,
        view: null,
        types: ['hut', 'trail', 'ski_track'],
        authors: [],
        skiSeason: 'current',
        selectedObjectId: null,
        fullscreen: false,
      }),
    )

    const wrapper = mountView()
    await flushPromises()

    const season = wrapper.find('[data-test="geo-filter-ski-season"]')
    expect(season.exists()).toBe(true)
    expect((season.element as HTMLSelectElement).value).toBe('current')
    expect((season.element as HTMLSelectElement).disabled).toBe(false)

    await season.setValue('previous')
    await flushPromises()
    expect(listGeoObjects).toHaveBeenLastCalledWith(
      testData.bbox,
      ['hut', 'trail', 'ski_track'],
      [],
      'previous',
    )

    const skiCheckbox = wrapper
      .findAll('[data-test="geo-type"]')
      .find((item) => item.attributes('value') === 'ski_track')
    await skiCheckbox?.setValue(false)
    await flushPromises()
    expect((season.element as HTMLSelectElement).disabled).toBe(true)
  })

  it('точки из KMZ: секции закрыты, красные и зелёные точки на карте, общая публикация', async () => {
    const pointEntries = [
      {
        lng: 60.3,
        lat: 10.3,
        name: 'Точка с фото',
        description: 'Фотография места',
        photos: [
          {
            name: 'a.jpg',
            path: 'files/a.jpg',
            mime: 'image/jpeg',
            data: new Uint8Array([1]),
          },
        ],
        audio: [],
        video: [],
      },
      {
        lng: 60.4,
        lat: 10.4,
        name: 'Точка с голосом',
        description: 'Голосовая заметка',
        photos: [],
        audio: [
          {
            name: 'voice.mp3',
            path: 'files/voice.mp3',
            mime: 'audio/mpeg',
            kind: 'audio' as const,
          },
        ],
        video: [],
      },
    ]
    vi.mocked(isZipFile).mockResolvedValue(true)
    vi.mocked(parseKmzFile).mockResolvedValue({
      format: 'kmz',
      segments: [],
      points: pointEntries.map(({ lng, lat }) => ({ lng, lat })),
      pointEntries,
      photos: [],
    })
    vi.mocked(createGeoObjectPoint).mockResolvedValue({
      ...POINT,
      id: '95',
      properties: {
        ...POINT.properties,
        id: '95',
        name: 'Новая точка',
        type: TYPES[0]!,
      },
    })

    const wrapper = mountView()
    await flushPromises()
    await wrapper.find('[data-test="geo-add-point"]').trigger('click')
    expect(wrapper.find('[data-test="geo-form-type"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="geo-form-description"]').exists()).toBe(false)

    const file = new File(['PK'], 'points.kmz', {
      type: 'application/vnd.google-earth.kmz',
    })
    const input = wrapper.find('[data-test="geo-form-file"]')
    Object.defineProperty(input.element, 'files', {
      value: [file],
      configurable: true,
    })
    await input.trigger('change')
    await flushPromises()

    const map = wrapper.findComponent({ name: 'GeoMap' })
    expect(wrapper.find('[data-test="geo-form-point-0"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="geo-form-point-1"]').exists()).toBe(true)
    // Все секции изначально свёрнуты, даже первая.
    expect(wrapper.find('[data-test="geo-form-point-body-0"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="geo-form-point-body-1"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="geo-form-point-0"]').classes()).toContain(
      'bg-amber-50',
    )
    expect(
      wrapper.find('[data-test="geo-form-point-status-0"]').text(),
    ).toBe('Тип не задан')
    await wrapper.find('[data-test="geo-form-point-toggle-0"]').trigger('click')
    await flushPromises()
    // Мини-карта в «Новой точке»: не только черновые шарики, но и объекты
    // по текущему фильтру; клик по соседнему объекту открывает его карточку.
    const miniMap = wrapper
      .findAllComponents({ name: 'GeoMap' })
      .find((component) => component.props('mini'))
    expect(miniMap?.props('features')).toHaveLength(2)
    miniMap?.vm.$emit('select', LINE)
    await flushPromises()
    expect(wrapper.find('[data-test="geo-card"]').exists()).toBe(true)
    await wrapper.find('[data-test="geo-card-close"]').trigger('click')
    await flushPromises()
    const typeSelect = wrapper.find('[data-test="geo-form-point-type-0"]')
    expect((typeSelect.element as HTMLSelectElement).value).toBe('')
    const typeOptions = typeSelect.findAll('option')
    expect(typeOptions[0]?.text()).toBe('пропустить')
    // «не задан» — только placeholder выбранного значения, не пункт списка.
    expect(typeOptions[1]?.text()).toBe('не задан')
    expect(typeOptions[1]?.attributes('hidden')).toBeDefined()
    expect(typeOptions[1]?.attributes('disabled')).toBeDefined()
    expect(
      (
        wrapper.find('[data-test="geo-form-point-description-0"]')
          .element as HTMLTextAreaElement
      ).value,
    ).toBe('Фотография места')
    expect(map.props('draftPoints')).toEqual([
      { lat: 10.3, lng: 60.3, filled: false },
      { lat: 10.4, lng: 60.4, filled: false },
    ])
    expect(map.props('draftActiveIndex')).toBe(0)

    // Фото открывается модалкой в полный размер.
    await wrapper
      .find('[data-test="geo-form-point-photo-open-0-0"]')
      .trigger('click')
    expect(wrapper.find('[data-test="photo-lightbox"]').exists()).toBe(true)
    await wrapper.find('[data-test="photo-lightbox-close"]').trigger('click')
    expect(wrapper.find('[data-test="photo-lightbox"]').exists()).toBe(false)

    // Клик по шарику на карте открывает соответствующую секцию.
    map.vm.$emit('draft-point-click', 1)
    await flushPromises()
    expect(wrapper.find('[data-test="geo-form-point-body-0"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="geo-form-point-body-1"]').exists()).toBe(true)
    expect(map.props('draftActiveIndex')).toBe(1)
    expect(readKmzAttachment).toHaveBeenCalledWith(file, 'files/voice.mp3')
    expect(
      wrapper.find('[data-test="geo-form-point-media-1"] audio').exists(),
    ).toBe(true)

    // Все точки с «не задан» молча пропускаются — публиковать нечего.
    await wrapper.find('[data-test="geo-form-submit"]').trigger('click')
    await flushPromises()
    expect(createGeoObjectPoint).not.toHaveBeenCalled()
    expect(wrapper.find('[data-test="geo-form-error"]').text()).toContain(
      'Все точки пропущены',
    )

    await wrapper.find('[data-test="geo-form-point-toggle-0"]').trigger('click')
    await wrapper
      .find('[data-test="geo-form-point-type-0"]')
      .setValue('hut')
    expect(wrapper.find('[data-test="geo-form-point-0"]').classes()).toContain(
      'bg-emerald-50',
    )
    expect(
      (map.props('draftPoints') as Array<{ filled?: boolean }>)[0]?.filled,
    ).toBe(true)
    expect(
      wrapper.find('[data-test="geo-form-point-status-0"]').text(),
    ).toBe('Изба')
    await wrapper.find('[data-test="geo-form-point-toggle-1"]').trigger('click')
    await wrapper
      .find('[data-test="geo-form-point-type-1"]')
      .setValue('hut')
    await wrapper.find('[data-test="geo-form-submit"]').trigger('click')
    await flushPromises()

    expect(createGeoObjectPoint).toHaveBeenCalledTimes(2)
    const first = vi.mocked(createGeoObjectPoint).mock.calls[0]?.[0]
    const second = vi.mocked(createGeoObjectPoint).mock.calls[1]?.[0]
    expect(buildPointKml).toHaveBeenCalledWith(
      expect.objectContaining({ lng: 60.3, lat: 10.3 }),
    )
    expect(buildPointKml).toHaveBeenCalledWith(
      expect.objectContaining({ lng: 60.4, lat: 10.4 }),
    )
    expect(first).toMatchObject({
      typeCode: 'hut',
      sourceFormat: 'kmz',
      description: 'Фотография места',
    })
    expect(first?.file?.name).toBe('point.kml')
    expect(first?.photos?.map((photo) => photo.name)).toEqual(['a.jpg'])
    expect(second).toMatchObject({
      typeCode: 'hut',
      sourceFormat: 'kmz',
      description: 'Голосовая заметка',
    })
    expect(second).not.toHaveProperty('photos')
    expect(createGeoObjectTrack).not.toHaveBeenCalled()
    expect(wrapper.find('[data-test="geo-form-new-point"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="geo-action-notice"]').text()).toContain(
      'Опубликовано точек: 2',
    )
    expect(map.props('draftPoints')).toEqual([])
  })

  it('точку можно пропустить: секция краснеет и сворачивается, на сервер она не уходит', async () => {
    const pointEntries = [
      {
        lng: 60.11,
        lat: 10.11,
        name: 'Первая',
        description: 'Описание первой',
        photos: [],
        audio: [],
        video: [],
      },
      {
        lng: 60.12,
        lat: 10.12,
        name: 'Вторая',
        description: 'Описание второй',
        photos: [],
        audio: [],
        video: [],
      },
    ]
    vi.mocked(isZipFile).mockResolvedValue(true)
    vi.mocked(parseKmzFile).mockResolvedValue({
      format: 'kmz',
      segments: [],
      points: pointEntries.map(({ lng, lat }) => ({ lng, lat })),
      pointEntries,
      photos: [],
    })
    vi.mocked(createGeoObjectPoint).mockResolvedValue({
      ...POINT,
      id: '94',
      properties: { ...POINT.properties, id: '94', name: 'Новая точка' },
    })

    const wrapper = mountView()
    await flushPromises()
    await wrapper.find('[data-test="geo-add-point"]').trigger('click')
    const input = wrapper.find('[data-test="geo-form-file"]')
    Object.defineProperty(input.element, 'files', {
      value: [
        new File(['PK'], 'skip.kmz', {
          type: 'application/vnd.google-earth.kmz',
        }),
      ],
      configurable: true,
    })
    await input.trigger('change')
    await flushPromises()

    await wrapper.find('[data-test="geo-form-point-toggle-0"]').trigger('click')
    await flushPromises()
    const select0 = wrapper.find('[data-test="geo-form-point-type-0"]')
    expect(
      select0.findAll('option').map((option) => option.text()),
    ).toContain('пропустить')
    await select0.setValue('__skip')
    await flushPromises()

    expect(wrapper.find('[data-test="geo-form-point-body-0"]').exists()).toBe(
      false,
    )
    expect(wrapper.find('[data-test="geo-form-point-0"]').classes()).toContain(
      'bg-red-50',
    )
    expect(
      wrapper.find('[data-test="geo-form-point-status-0"]').text(),
    ).toBe('Пропустить')
    expect(
      wrapper.findComponent({ name: 'GeoMap' }).props('draftActiveIndex'),
    ).toBeNull()

    // Вторая точка тоже пропущена — публиковать нечего.
    await wrapper.find('[data-test="geo-form-point-toggle-1"]').trigger('click')
    await flushPromises()
    await wrapper
      .find('[data-test="geo-form-point-type-1"]')
      .setValue('__skip')
    await flushPromises()
    await wrapper.find('[data-test="geo-form-submit"]').trigger('click')
    await flushPromises()
    expect(createGeoObjectPoint).not.toHaveBeenCalled()
    expect(wrapper.find('[data-test="geo-form-error"]').text()).toContain(
      'Все точки пропущены',
    )

    // Вернули тип второй точке — уходит только она.
    await wrapper.find('[data-test="geo-form-point-toggle-1"]').trigger('click')
    await flushPromises()
    await wrapper
      .find('[data-test="geo-form-point-type-1"]')
      .setValue('hut')
    await wrapper.find('[data-test="geo-form-submit"]').trigger('click')
    await flushPromises()

    expect(createGeoObjectPoint).toHaveBeenCalledTimes(1)
    expect(vi.mocked(createGeoObjectPoint).mock.calls[0]?.[0]).toMatchObject({
      typeCode: 'hut',
      description: 'Описание второй',
    })
  })

  it('точки с типом «не задан» при публикации молча пропускаются', async () => {
    const pointEntries = [
      {
        lng: 60.41,
        lat: 10.41,
        name: 'Без типа',
        description: 'Не публиковать',
        photos: [],
        audio: [],
        video: [],
      },
      {
        lng: 60.42,
        lat: 10.42,
        name: 'С типом',
        description: 'Опубликовать',
        photos: [],
        audio: [],
        video: [],
      },
    ]
    vi.mocked(isZipFile).mockResolvedValue(true)
    vi.mocked(parseKmzFile).mockResolvedValue({
      format: 'kmz',
      segments: [],
      points: pointEntries.map(({ lng, lat }) => ({ lng, lat })),
      pointEntries,
      photos: [],
    })
    vi.mocked(createGeoObjectPoint).mockResolvedValue({
      ...POINT,
      id: '93',
      properties: { ...POINT.properties, id: '93', name: 'Новая точка' },
    })

    const wrapper = mountView()
    await flushPromises()
    await wrapper.find('[data-test="geo-add-point"]').trigger('click')
    const input = wrapper.find('[data-test="geo-form-file"]')
    Object.defineProperty(input.element, 'files', {
      value: [
        new File(['PK'], 'untyped.kmz', {
          type: 'application/vnd.google-earth.kmz',
        }),
      ],
      configurable: true,
    })
    await input.trigger('change')
    await flushPromises()

    // Тип задан только второй точке, первая остаётся «не задан».
    await wrapper.find('[data-test="geo-form-point-toggle-1"]').trigger('click')
    await wrapper
      .find('[data-test="geo-form-point-type-1"]')
      .setValue('hut')
    await wrapper.find('[data-test="geo-form-submit"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-test="geo-form-error"]').exists()).toBe(false)
    expect(createGeoObjectPoint).toHaveBeenCalledTimes(1)
    expect(buildPointKml).toHaveBeenCalledWith(
      expect.objectContaining({ lng: 60.42, lat: 10.42 }),
    )
    expect(wrapper.find('[data-test="geo-action-notice"]').text()).toContain(
      'Опубликовано точек: 1',
    )
  })

  it('номера секций совпадают с шариками, а описание — без имени «Точка №»', async () => {
    const pointEntries = [
      {
        lng: 60.31,
        lat: 10.31,
        name: 'Точка 25',
        description: 'Первое описание',
        photos: [],
        audio: [],
        video: [],
      },
      {
        lng: 60.32,
        lat: 10.32,
        name: 'Точка 8',
        description: '',
        photos: [],
        audio: [],
        video: [],
      },
      {
        lng: 60.33,
        lat: 10.33,
        name: 'Дубинина',
        description: 'Развилка на козью тропу',
        photos: [],
        audio: [],
        video: [],
      },
    ]
    vi.mocked(isZipFile).mockResolvedValue(true)
    vi.mocked(parseKmzFile).mockResolvedValue({
      format: 'kmz',
      segments: [],
      points: pointEntries.map(({ lng, lat }) => ({ lng, lat })),
      pointEntries,
      photos: [],
    })

    const wrapper = mountView()
    await flushPromises()
    await wrapper.find('[data-test="geo-add-point"]').trigger('click')
    const input = wrapper.find('[data-test="geo-form-file"]')
    Object.defineProperty(input.element, 'files', {
      value: [
        new File(['PK'], 'numbers.kmz', {
          type: 'application/vnd.google-earth.kmz',
        }),
      ],
      configurable: true,
    })
    await input.trigger('change')
    await flushPromises()

    const titles = wrapper
      .findAll('[data-test^="geo-form-point-toggle-"]')
      .map((button) => button.find('span.truncate').text())
    expect(titles).toEqual(['Точка 1', 'Точка 2', 'Точка 3 — Дубинина'])
    await wrapper.find('[data-test="geo-form-point-toggle-0"]').trigger('click')
    await flushPromises()
    expect(
      (
        wrapper.find('[data-test="geo-form-point-description-0"]')
          .element as HTMLTextAreaElement
      ).value,
    ).toBe('Первое описание')

    // У точки без описания имя «Точка 8» в поле не подставляется.
    await wrapper.find('[data-test="geo-form-point-toggle-1"]').trigger('click')
    await flushPromises()
    expect(
      (
        wrapper.find('[data-test="geo-form-point-description-1"]')
          .element as HTMLTextAreaElement
      ).value,
    ).toBe('')
  })

  it('точка с теми же координатами, что уже на карте, — жёсткий пропуск', async () => {
    const pointEntries = [
      {
        lng: 60.21,
        lat: 10.21,
        name: 'Точка 1',
        description: 'Уже есть',
        photos: [],
        audio: [],
        video: [],
      },
      {
        lng: 60.22,
        lat: 10.22,
        name: 'Точка 2',
        description: 'Новая',
        photos: [],
        audio: [],
        video: [],
      },
    ]
    const existing: GeoFeature = {
      ...POINT,
      geometry: { type: 'Point', coordinates: [60.21, 10.21] },
    }
    vi.mocked(listGeoObjects).mockResolvedValue(collection([existing]))
    vi.mocked(isZipFile).mockResolvedValue(true)
    vi.mocked(parseKmzFile).mockResolvedValue({
      format: 'kmz',
      segments: [],
      points: pointEntries.map(({ lng, lat }) => ({ lng, lat })),
      pointEntries,
      photos: [],
    })
    vi.mocked(createGeoObjectPoint).mockResolvedValue({
      ...POINT,
      id: '99',
      properties: { ...POINT.properties, id: '99', name: 'Новая точка' },
    })

    const wrapper = mountView()
    await flushPromises()
    await wrapper.find('[data-test="geo-add-point"]').trigger('click')
    const input = wrapper.find('[data-test="geo-form-file"]')
    Object.defineProperty(input.element, 'files', {
      value: [
        new File(['PK'], 'duplicate.kmz', {
          type: 'application/vnd.google-earth.kmz',
        }),
      ],
      configurable: true,
    })
    await input.trigger('change')
    await flushPromises()

    // Проверка ближайших точек идёт с bbox образца и всеми точечными типами.
    expect(listGeoObjects).toHaveBeenCalledWith(
      expect.objectContaining({
        minLon: expect.closeTo(60.21, 5),
        maxLat: expect.closeTo(10.22, 5),
      }),
      ['hut'],
      [],
      'all',
    )

    expect(wrapper.find('[data-test="geo-form-point-0"]').classes()).toContain(
      'bg-red-50',
    )
    expect(
      wrapper.find('[data-test="geo-form-point-status-0"]').text(),
    ).toBe('Пропустить')
    expect(
      wrapper.find('[data-test="geo-form-point-duplicate-0"]').text(),
    ).toBe('Эта точка уже указана на карте')
    // Все секции изначально свёрнуты: открываем дубль вручную.
    expect(wrapper.find('[data-test="geo-form-point-body-1"]').exists()).toBe(
      false,
    )
    expect(wrapper.find('[data-test="geo-form-point-body-0"]').exists()).toBe(
      false,
    )
    await wrapper.find('[data-test="geo-form-point-toggle-0"]').trigger('click')
    await flushPromises()
    expect(
      wrapper.find('[data-test="geo-form-point-duplicate-body-0"]').text(),
    ).toBe('Эта точка уже указана на карте')
    expect(wrapper.find('[data-test="geo-form-point-type-0"]').exists()).toBe(
      false,
    )

    // Публикуется только новая вторая точка.
    await wrapper.find('[data-test="geo-form-point-toggle-1"]').trigger('click')
    await flushPromises()
    await wrapper
      .find('[data-test="geo-form-point-type-1"]')
      .setValue('hut')
    await wrapper.find('[data-test="geo-form-submit"]').trigger('click')
    await flushPromises()
    expect(createGeoObjectPoint).toHaveBeenCalledTimes(1)
    expect(buildPointKml).toHaveBeenCalledWith(
      expect.objectContaining({ lng: 60.22, lat: 10.22 }),
    )
  })

  it('Новая точка: сначала только выбор источника, фильтр сразу свёрнут', async () => {
    const wrapper = mountView()
    await flushPromises()
    expect(wrapper.find('[data-test="geo-types"]').exists()).toBe(true)

    await wrapper.find('[data-test="geo-add-point"]').trigger('click')
    await flushPromises()

    const section = wrapper.find('[data-test="geo-object-section"]')
    expect(section.classes()).toContain('geo-open-attention')
    await section.trigger('animationend')
    expect(section.classes()).not.toContain('geo-open-attention')

    expect(wrapper.find('[data-test="geo-form-new-point"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="geo-form-source"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="geo-form-points"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="geo-form-type"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="geo-form-description"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="geo-types"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="geo-form-submit"]').text()).toBe(
      'Опубликовать',
    )
  })

  it('полный экран при открытой форме новой точки сохраняет черновые точки', async () => {
    vi.mocked(isZipFile).mockResolvedValue(true)
    vi.mocked(parseKmzFile).mockResolvedValue({
      format: 'kmz',
      segments: [],
      points: [{ lng: 60.7, lat: 10.7 }],
      pointEntries: [
        {
          lng: 60.7,
          lat: 10.7,
          name: 'Черновая',
          description: '',
          photos: [],
          audio: [],
          video: [],
        },
      ],
      photos: [],
    })

    const wrapper = mountView([], true)
    await flushPromises()
    await wrapper.find('[data-test="geo-add-point"]').trigger('click')
    const input = wrapper.find('[data-test="geo-form-file"]')
    Object.defineProperty(input.element, 'files', {
      value: [new File(['PK'], 'one.kmz', {
        type: 'application/vnd.google-earth.kmz',
      })],
      configurable: true,
    })
    await input.trigger('change')
    await flushPromises()
    expect(wrapper.find('[data-test="geo-form-point-0"]').exists()).toBe(true)

    wrapper.findComponent({ name: 'GeoMap' }).vm.$emit('toggle-fullscreen')
    await flushPromises()

    expect(wrapper.find('[data-test="geo-form-point-0"]').exists()).toBe(true)
    expect(
      wrapper.find(
        '[data-test="geo-fullscreen-object-host"] [data-test="geo-form-point-0"]',
      ).exists(),
    ).toBe(true)
  })

  it('в форме точки не предлагается тип «Развилка»', async () => {
    const withFork: GeoType[] = [
      ...TYPES,
      {
        code: 'fork',
        name: 'Развилка',
        geometryKind: 'point',
        icon: 'route',
        color: '#000000',
        sortOrder: 200,
      },
    ]
    vi.mocked(listGeoTypes).mockResolvedValue(withFork)
    vi.mocked(isZipFile).mockResolvedValue(true)
    vi.mocked(parseKmzFile).mockResolvedValue({
      format: 'kmz',
      segments: [],
      points: [{ lng: 60.6, lat: 10.6 }],
      pointEntries: [
        {
          lng: 60.6,
          lat: 10.6,
          name: 'Точка',
          description: '',
          photos: [],
          audio: [],
          video: [],
        },
      ],
      photos: [],
    })

    const wrapper = mountView()
    await flushPromises()
    await wrapper.find('[data-test="geo-add-point"]').trigger('click')
    const input = wrapper.find('[data-test="geo-form-file"]')
    Object.defineProperty(input.element, 'files', {
      value: [new File(['PK'], 'fork.kmz', {
        type: 'application/vnd.google-earth.kmz',
      })],
      configurable: true,
    })
    await input.trigger('change')
    await flushPromises()

    await wrapper.find('[data-test="geo-form-point-toggle-0"]').trigger('click')
    await flushPromises()
    const select = wrapper.find('[data-test="geo-form-point-type-0"]')
    expect(
      select.findAll('option').map((option) => option.attributes('value')),
    ).not.toContain('fork')
    expect(select.text()).not.toContain('Развилка')
  })

  it('точка с фото: выбирается одно из двух и уходит на сервер, клик открывает полный размер', async () => {
    vi.mocked(isZipFile).mockResolvedValue(true)
    vi.mocked(parseKmzFile).mockResolvedValue({
      format: 'kmz',
      segments: [],
      points: [{ lng: 60.5, lat: 10.5 }],
      pointEntries: [
        {
          lng: 60.5,
          lat: 10.5,
          name: 'Изба',
          description: 'Тёплая печь',
          photos: [
            {
              name: 'one.jpg',
              path: 'files/one.jpg',
              mime: 'image/jpeg',
              data: new Uint8Array([1]),
            },
            {
              name: 'two.jpg',
              path: 'files/two.jpg',
              mime: 'image/jpeg',
              data: new Uint8Array([2]),
            },
          ],
          audio: [],
          video: [],
        },
      ],
      photos: [],
    })
    vi.mocked(createGeoObjectPoint).mockResolvedValue({
      ...POINT,
      id: '96',
      properties: { ...POINT.properties, id: '96', name: 'Новая точка' },
    })

    const wrapper = mountView()
    await flushPromises()
    await wrapper.find('[data-test="geo-add-point"]').trigger('click')
    const input = wrapper.find('[data-test="geo-form-file"]')
    Object.defineProperty(input.element, 'files', {
      value: [new File(['PK'], 'photo.kmz', {
        type: 'application/vnd.google-earth.kmz',
      })],
      configurable: true,
    })
    await input.trigger('change')
    await flushPromises()
    await wrapper.find('[data-test="geo-form-point-toggle-0"]').trigger('click')
    await flushPromises()

    expect(
      wrapper.findAll('[data-test^="geo-form-point-photo-candidate-0-"]'),
    ).toHaveLength(2)
    // Ни одно не выбрано автоматически при двух снимках.
    expect(
      (wrapper.find('[data-test="geo-form-point-photo-check-0-0"]')
        .element as HTMLInputElement).checked,
    ).toBe(false)
    await wrapper
      .find('[data-test="geo-form-point-photo-open-0-1"]')
      .trigger('click')
    expect(
      wrapper.find('[data-test="photo-lightbox-image"]').attributes('src'),
    ).toBe('blob:geo')
    // Модалка полноэкранная, снимок можно увеличить.
    await wrapper.find('[data-test="photo-lightbox-zoom-in"]').trigger('click')
    expect(
      wrapper.find('[data-test="photo-lightbox-image"]').attributes('data-scale'),
    ).toBe('1.5')
    await wrapper.find('[data-test="photo-lightbox-zoom-out"]').trigger('click')
    expect(
      wrapper.find('[data-test="photo-lightbox-image"]').attributes('data-scale'),
    ).toBe('1')
    await wrapper.find('[data-test="photo-lightbox-close"]').trigger('click')
    await wrapper
      .find('[data-test="geo-form-point-type-0"]')
      .setValue('hut')
    await wrapper
      .find('[data-test="geo-form-point-photo-check-0-1"]')
      .setValue(true)
    await wrapper.find('[data-test="geo-form-submit"]').trigger('click')
    await flushPromises()

    const payload = vi.mocked(createGeoObjectPoint).mock.calls[0]?.[0]
    expect(payload?.photos?.map((photo) => photo.name)).toEqual(['two.jpg'])
    expect(payload?.description).toBe('Тёплая печь')
  })

  it('к точке можно добавить своё фото; в базу уходит только отмеченное', async () => {
    vi.mocked(isZipFile).mockResolvedValue(true)
    vi.mocked(parseKmzFile).mockResolvedValue({
      format: 'kmz',
      segments: [],
      points: [{ lng: 60.8, lat: 10.8 }],
      pointEntries: [
        {
          lng: 60.8,
          lat: 10.8,
          name: 'Без фото',
          description: '',
          photos: [],
          audio: [],
          video: [],
        },
      ],
      photos: [],
    })
    vi.mocked(createGeoObjectPoint).mockResolvedValue({
      ...POINT,
      id: '98',
      properties: { ...POINT.properties, id: '98', name: 'Новая точка' },
    })

    const wrapper = mountView()
    await flushPromises()
    await wrapper.find('[data-test="geo-add-point"]').trigger('click')
    const fileInput = wrapper.find('[data-test="geo-form-file"]')
    Object.defineProperty(fileInput.element, 'files', {
      value: [new File(['PK'], 'empty.kmz', {
        type: 'application/vnd.google-earth.kmz',
      })],
      configurable: true,
    })
    await fileInput.trigger('change')
    await flushPromises()
    await wrapper.find('[data-test="geo-form-point-toggle-0"]').trigger('click')
    await flushPromises()
    await wrapper
      .find('[data-test="geo-form-point-type-0"]')
      .setValue('hut')

    const photosInput = wrapper.find('[data-test="geo-form-point-photos-0"]')
    Object.defineProperty(photosInput.element, 'files', {
      value: [new File(['one'], 'first.jpg', { type: 'image/jpeg' })],
      configurable: true,
    })
    await photosInput.trigger('change')
    await flushPromises()
    Object.defineProperty(photosInput.element, 'files', {
      value: [new File(['two'], 'second.jpg', { type: 'image/jpeg' })],
      configurable: true,
    })
    await photosInput.trigger('change')
    await flushPromises()

    expect(
      wrapper.findAll('[data-test^="geo-form-point-photo-candidate-0-"]'),
    ).toHaveLength(2)
    const firstCheck = wrapper.find(
      '[data-test="geo-form-point-photo-check-0-0"]',
    )
    const secondCheck = wrapper.find(
      '[data-test="geo-form-point-photo-check-0-1"]',
    )
    expect((firstCheck.element as HTMLInputElement).checked).toBe(false)
    expect((secondCheck.element as HTMLInputElement).checked).toBe(true)

    await secondCheck.setValue(false)
    await firstCheck.setValue(true)
    await wrapper.find('[data-test="geo-form-submit"]').trigger('click')
    await flushPromises()

    const payload = vi.mocked(createGeoObjectPoint).mock.calls[0]?.[0]
    expect(payload?.photos?.map((photo) => photo.name)).toEqual(['first.jpg'])
  })

  it('частичный сбой публикации: созданные точки убраны, оставшиеся ждут исправления', async () => {
    vi.mocked(isZipFile).mockResolvedValue(true)
    vi.mocked(parseKmzFile).mockResolvedValue({
      format: 'kmz',
      segments: [],
      points: [
        { lng: 60.9, lat: 10.9 },
        { lng: 61.0, lat: 11.0 },
      ],
      pointEntries: [
        {
          lng: 60.9,
          lat: 10.9,
          name: 'Первая',
          description: '',
          photos: [],
          audio: [],
          video: [],
        },
        {
          lng: 61.0,
          lat: 11.0,
          name: 'Вторая',
          description: '',
          photos: [],
          audio: [],
          video: [],
        },
      ],
      photos: [],
    })
    vi.mocked(createGeoObjectPoint)
      .mockResolvedValueOnce({
        ...POINT,
        id: '99',
        properties: { ...POINT.properties, id: '99', name: 'Первая' },
      })
      .mockRejectedValueOnce(new Error('Точка с такими координатами уже есть'))

    const wrapper = mountView()
    await flushPromises()
    await wrapper.find('[data-test="geo-add-point"]').trigger('click')
    const input = wrapper.find('[data-test="geo-form-file"]')
    Object.defineProperty(input.element, 'files', {
      value: [new File(['PK'], 'two.kmz', {
        type: 'application/vnd.google-earth.kmz',
      })],
      configurable: true,
    })
    await input.trigger('change')
    await flushPromises()
    await wrapper.find('[data-test="geo-form-point-toggle-0"]').trigger('click')
    await flushPromises()
    await wrapper
      .find('[data-test="geo-form-point-type-0"]')
      .setValue('hut')
    await wrapper.find('[data-test="geo-form-point-toggle-1"]').trigger('click')
    await wrapper
      .find('[data-test="geo-form-point-type-1"]')
      .setValue('hut')
    await wrapper.find('[data-test="geo-form-submit"]').trigger('click')
    await flushPromises()

    expect(createGeoObjectPoint).toHaveBeenCalledTimes(2)
    expect(wrapper.find('[data-test="geo-form-new-point"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="geo-form-point-0"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="geo-form-point-0"]').text()).toContain(
      'Вторая',
    )
    expect(wrapper.find('[data-test="geo-form-point-1"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="geo-form-error"]').text()).toContain(
      'Опубликовано точек: 1',
    )
    expect(wrapper.find('[data-test="geo-form-error"]').text()).toContain(
      'Точка с такими координатами уже есть',
    )
    expect(
      wrapper.findComponent({ name: 'GeoMap' }).props('draftPoints'),
    ).toEqual([{ lat: 11.0, lng: 61.0, filled: true }])
  })

  it('точка ссылкой nakarte: одна секция, тип задаётся вручную, создаётся через точку', async () => {
    vi.mocked(createGeoObjectPoint).mockResolvedValue({
      ...POINT,
      id: '97',
      properties: { ...POINT.properties, id: '97', name: 'Новая точка' },
    })

    const wrapper = mountView()
    await flushPromises()
    await wrapper.find('[data-test="geo-add-point"]').trigger('click')
    await wrapper.find('[data-test="geo-form-source-link"]').setValue(true)
    await flushPromises()
    // Пока ссылка не введена, точек ещё нет — только выбор источника.
    expect(wrapper.find('[data-test="geo-form-points"]').exists()).toBe(false)
    await wrapper
      .find('[data-test="geo-form-link"]')
      .setValue('https://nakarte.me/#m=14/51.5/103.6&nktp=51.7/103.7')
    await flushPromises()
    expect(wrapper.find('[data-test="geo-form-point-0"]').text()).toContain(
      'Точка по ссылке',
    )
    await wrapper.find('[data-test="geo-form-point-toggle-0"]').trigger('click')
    await flushPromises()
    expect(
      (
        wrapper.find('[data-test="geo-form-point-type-0"]')
          .element as HTMLSelectElement
      ).value,
    ).toBe('')
    await wrapper
      .find('[data-test="geo-form-point-type-0"]')
      .setValue('hut')
    await wrapper
      .find('[data-test="geo-form-point-description-0"]')
      .setValue('Точка у брода')
    await wrapper.find('[data-test="geo-form-submit"]').trigger('click')
    await flushPromises()

    expect(createGeoObjectPoint).toHaveBeenCalledWith(
      expect.objectContaining({
        typeCode: 'hut',
        description: 'Точка у брода',
        nakarteUrl: 'https://nakarte.me/#m=14/51.5/103.6&nktp=51.7/103.7',
      }),
    )
    expect(createGeoObjectTrack).not.toHaveBeenCalled()
  })

  it('автор закрывает загадку: кнопка, присутствие в чате и удаление', async () => {
    const riddleType: GeoType = {
      ...TYPES[0]!,
      code: 'riddle',
      name: 'Загадка',
      icon: 'question',
    }
    const riddle: GeoFeature = {
      ...POINT,
      id: '77',
      properties: {
        ...POINT.properties,
        id: '77',
        name: 'Загадка 202612181800',
        type: riddleType,
        author: { id: 'me', displayName: 'Я', avatarUrl: null },
        review: {
          round: 1,
          dueAt: null,
          approvedAt: null,
          approvedBy: null,
          assignees: [],
        },
      },
    }
    vi.mocked(listGeoObjects).mockResolvedValue(collection([riddle]))
    vi.mocked(closeGeoRiddle).mockResolvedValue(undefined)

    const wrapper = mountView()
    await flushPromises()
    wrapper.findComponent({ name: 'GeoMap' }).vm.$emit('select', riddle)
    await flushPromises()

    expect(markGeoChatPresence).toHaveBeenCalledWith('77')
    expect(wrapper.find('[data-test="geo-card-chat"]').text()).toContain(
      'Чат загадки',
    )
    const button = wrapper.find('[data-test="geo-riddle-solved"]')
    expect(button.exists()).toBe(true)
    expect(button.text()).toBe('Загадка разгадана')

    await button.trigger('click')
    await flushPromises()

    expect(closeGeoRiddle).toHaveBeenCalledWith('77')
    expect(wrapper.find('[data-test="geo-card"]').exists()).toBe(false)
    expect(clearGeoChatPresence).toHaveBeenCalledWith('77')

    wrapper.unmount()
  })

  it('ошибка загрузки типов показывается на странице', async () => {
    vi.mocked(listGeoTypes).mockRejectedValue(new Error('Сервер недоступен'))

    const wrapper = mountView()
    await flushPromises()

    expect(wrapper.find('[data-test="geo-error"]').text()).toContain(
      'Сервер недоступен',
    )
  })

  it('удаление объекта по SSE закрывает карточку и убирает его с карты', async () => {
    let pushEvent: ((event: GeoEvent) => void) | null = null
    vi.mocked(subscribeGeoEvents).mockImplementationOnce((_id, onEvent) => {
      pushEvent = onEvent
      return () => {}
    })

    const wrapper = mountView()
    await flushPromises()
    wrapper.findComponent({ name: 'GeoMap' }).vm.$emit('select', LINE)
    await flushPromises()
    expect(wrapper.find('[data-test="geo-card"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="geo-count"]').text()).toContain('2')

    expect(pushEvent).not.toBeNull()
    pushEvent!({
      kind: 'removed',
      geoObjectId: '2',
      actorId: 'top1',
      at: '2026-12-20T10:00:00.000Z',
    })
    await flushPromises()

    expect(wrapper.find('[data-test="geo-card"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="geo-count"]').text()).toContain('1')
  })

  it('поле чата очищается при переключении на другой объект', async () => {
    const wrapper = mountView()
    await flushPromises()
    wrapper.findComponent({ name: 'GeoMap' }).vm.$emit('select', LINE)
    await flushPromises()

    const input = wrapper.find('[data-test="geo-chat-input"]')
    await input.setValue('Черновик для первого трека')
    expect((input.element as HTMLInputElement).value).toBe(
      'Черновик для первого трека',
    )

    wrapper.findComponent({ name: 'GeoMap' }).vm.$emit('select', POINT)
    await flushPromises()

    const next = wrapper.find('[data-test="geo-chat-input"]')
    expect(next.exists()).toBe(true)
    expect((next.element as HTMLInputElement).value).toBe('')
  })

  it('«Новая точка» и «Новый трек» сворачивают «Фильтр» и «Скачать карту»', async () => {
    const wrapper = mountView()
    await flushPromises()
    expect(wrapper.find('[data-test="geo-types"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="geo-export-body"]').exists()).toBe(true)

    await wrapper.find('[data-test="geo-add-point"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-test="geo-types"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="geo-export-body"]').exists()).toBe(false)

    // Раскрываем секции обратно и проверяем то же для «Нового трека».
    await wrapper.find('[data-test="geo-filter-toggle"]').trigger('click')
    await wrapper.find('[data-test="geo-export-toggle"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-test="geo-types"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="geo-export-body"]').exists()).toBe(true)

    await wrapper.find('[data-test="geo-add"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-test="geo-types"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="geo-export-body"]').exists()).toBe(false)
  })

  it('большой файл: виден индикатор чтения с именем и размером', async () => {
    const pendingResolvers: Array<(value: ParsedLocalTrack) => void> = []
    vi.mocked(isZipFile).mockResolvedValue(true)
    vi.mocked(parseKmzFile).mockImplementation(
      () =>
        new Promise<ParsedLocalTrack>((resolve) => {
          pendingResolvers.push(resolve)
        }),
    )

    const wrapper = mountView()
    await flushPromises()
    await wrapper.find('[data-test="geo-add"]').trigger('click')
    const input = wrapper.find('[data-test="geo-form-file"]')
    const big = new File(['PK'], 'big-track.kmz', {
      type: 'application/vnd.google-earth.kmz',
    })
    Object.defineProperty(big, 'size', { value: 78 * 1024 * 1024 })
    Object.defineProperty(input.element, 'files', {
      value: [big],
      configurable: true,
    })
    await input.trigger('change')
    await flushPromises()

    const banner = wrapper.find('[data-test="geo-form-file-loading"]')
    expect(banner.exists()).toBe(true)
    expect(banner.attributes('role')).toBe('status')
    expect(banner.text()).toContain('big-track.kmz')
    expect(banner.text()).toContain('78.0 МБ')

    pendingResolvers[0]?.({ format: 'kmz', segments: [], points: [], photos: [] })
    await flushPromises()
    expect(wrapper.find('[data-test="geo-form-file-loading"]').exists()).toBe(
      false,
    )
  })

  it('развилки показываются на карте, клик открывает карточку развилки', async () => {
    const fork: GeoForkMarker = {
      id: '501',
      trackId: '2',
      arms: 4,
      lng: 105.2,
      lat: 51.9,
      description: 'Развилка на тропу',
      photoUrl: null,
      createdAt: '2026-12-26T00:00:00.000Z',
    }
    vi.mocked(listGeoForks).mockResolvedValue([fork])

    const wrapper = mountView()
    await flushPromises()
    const map = wrapper.findComponent({ name: 'GeoMap' })
    expect(map.props('forks')).toEqual([fork])

    map.vm.$emit('select-fork', fork)
    await flushPromises()
    expect(wrapper.find('[data-test="geo-fork-card"]').text()).toContain(
      'Развилка — 4 луча',
    )
    expect(
      wrapper.find('[data-test="geo-fork-card-description"]').text(),
    ).toBe('Развилка на тропу')
    await wrapper.find('[data-test="geo-fork-card-close"]').trigger('click')
    expect(wrapper.find('[data-test="geo-fork-card"]').exists()).toBe(false)
  })
})

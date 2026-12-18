import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { defineComponent, h } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ApiError } from '@/api/errors'
import TripTracksView from '@/views/trips/TripTracks.vue'

/**
 * Секция «Треки» в «Гостевой» (12.12.2026; уточнения 12.12.2026).
 *
 * Проверяем решения владельца, а не вёрстку:
 *
 * 1. секция сворачиваемая, без счётчика «0 одобрено»;
 * 2. статусы «на рассмотрении» и «принят», кнопка «Принимаем»;
 * 3. участник видит форму и свой трек до решения, гость — только принятые;
 * 4. объекты на треке — поле добавления и крестик, без текстового поля;
 * 5. объекты правит и автор трека, способ — только автор похода;
 * 6. карта и кнопка nakarte с подсказкой, как получить ссылку;
 * 7. живое обновление перечитывает секцию.
 */
const mocks = vi.hoisted(() => ({
  getTripTracks: vi.fn(),
  createTripTrack: vi.fn(),
  createTripTrackFromGpx: vi.fn(),
  updateTripTrack: vi.fn(),
  approveTripTrack: vi.fn(),
  deleteTripTrack: vi.fn(),
  listObjectsByIds: vi.fn(async () => [] as Array<Record<string, unknown>>),
  apiDownload: vi.fn(),
}))

vi.mock('@/api/tracks', () => ({
  getTripTracks: mocks.getTripTracks,
  createTripTrack: mocks.createTripTrack,
  createTripTrackFromGpx: mocks.createTripTrackFromGpx,
  updateTripTrack: mocks.updateTripTrack,
  approveTripTrack: mocks.approveTripTrack,
  deleteTripTrack: mocks.deleteTripTrack,
}))

vi.mock('@/api/client', () => ({
  apiDownload: mocks.apiDownload,
}))

vi.mock('@/api/objects', () => ({
  listObjectsByIds: mocks.listObjectsByIds,
}))

/** Поиск объекта подменяем: настоящему нужен справочник и сеть. */
const GeoObjectPickerStub = defineComponent({
  name: 'GeoObjectPicker',
  props: {
    placeholder: { type: String, default: '' },
  },
  emits: ['select'],
  setup() {
    return () => h('div', { 'data-test': 'geo-picker' })
  },
})

const mountOptions = {
  global: { stubs: { GeoObjectPicker: GeoObjectPickerStub } },
}

enableAutoUnmount(afterEach)

function track(overrides: Record<string, unknown> = {}) {
  return {
    id: '5',
    name: 'Пешая часть',
    nakarteUrl: 'https://nakarte.me/#m=12/51.5/103.6&nktl=walk_KEY',
    movementType: null,
    description: null,
    author: { userId: 'u-1', displayName: 'Михаил', avatarUrl: null },
    createdAt: '2026-12-12T08:00:00.000Z',
    approvedAt: null,
    approvedBy: null,
    canManage: false,
    canEdit: false,
    hasGpx: false,
    ...overrides,
  }
}

function section(overrides: Record<string, unknown> = {}) {
  return {
    tripId: '1674',
    // Прежние тесты проверяют итоговую фазу; планируемая — отдельными.
    phase: 'result',
    canAdd: true,
    canManage: false,
    showDownloadHint: false,
    mapUrl: null,
    tracks: [track()],
    ...overrides,
  }
}

function mountTracks(props: Record<string, unknown> = {}) {
  return mount(TripTracksView, {
    props: { tripId: '1674', ...props },
    ...mountOptions,
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  window.localStorage.clear()
  mocks.listObjectsByIds.mockResolvedValue([])
})

describe('TripTracks', () => {
  it('секция сворачиваемая: <details>, без счётчика и с подсказкой nakarte', async () => {
    mocks.getTripTracks.mockResolvedValue(section())

    const wrapper = mountTracks()
    await flushPromises()

    const root = wrapper.get('[data-test="tracks-section"]')
    expect(root.element.tagName).toBe('DETAILS')
    expect(root.get('summary').text()).toContain('Треки')
    // «0 одобрено» больше не рисуется вовсе.
    expect(wrapper.find('[data-test="tracks-count"]').exists()).toBe(false)

    // Ссылка — отдельный радиоспособ; кнопка открывает nakarte с раскрытой
    // панелью «Load, edit and save track»: список треков не свёрнут (`min=2/...`).
    await wrapper.get('[data-test="tracks-add-source-link"]').setValue(true)
    await flushPromises()
    const nakarte = wrapper.get('[data-test="tracks-nakarte"]')
    expect(nakarte.attributes('href')).toBe('https://nakarte.me/#min=2/1/1/1')
    expect(nakarte.attributes('target')).toBe('_blank')
    expect(wrapper.get('[data-test="tracks-hint"]').text()).toContain(
      'Copy link for visible track',
    )
  })

  it('участник видит форму и свой трек «на рассмотрении»', async () => {
    mocks.getTripTracks.mockResolvedValue(
      section({ tracks: [track({ canEdit: true })] }),
    )

    const wrapper = mountTracks()
    await flushPromises()

    expect(wrapper.find('[data-test="tracks-add"]').exists()).toBe(true)
    expect(wrapper.findAll('[data-test="track-item"]')).toHaveLength(1)
    expect(wrapper.get('[data-test="track-pending"]').text()).toBe(
      'на рассмотрении',
    )
    expect(wrapper.find('[data-test="track-approve"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="tracks-map"]').exists()).toBe(false)
    // Свой трек участник может дополнить объектами.
    expect(wrapper.find('[data-test="track-edit"]').exists()).toBe(true)
    expect(wrapper.get('[data-test="track-edit"]').text()).toBe('Объекты')
  })

  it('гость видит только принятые и карту, без формы и кнопок', async () => {
    mocks.getTripTracks.mockResolvedValue(
      section({
        canAdd: false,
        canManage: false,
        mapUrl: 'https://nakarte.me/#min=2/1/1/1&nktl=walk_KEY',
        tracks: [
          track({
            approvedAt: '2026-12-12T09:00:00.000Z',
            approvedBy: 'u-author',
          }),
        ],
      }),
    )

    const wrapper = mountTracks()
    await flushPromises()

    expect(wrapper.find('[data-test="tracks-add"]').exists()).toBe(false)
    // Гость видит только миникарту (12.12.2026): ни списка, ни статусов.
    expect(wrapper.find('[data-test="track-item"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="track-approved"]').exists()).toBe(false)

    const frame = wrapper.find('[data-test="tracks-map-frame"]')
    expect(frame.exists()).toBe(true)
    expect(frame.attributes('src')).toContain('nktl=walk_KEY')
    // Подписи «На карте: …» больше нет: имена слоёв задаёт nakarte.
    expect(wrapper.find('[data-test="tracks-map-names"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="track-delete"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="track-edit"]').exists()).toBe(false)
  })

  it('гость без принятых треков не видит и секции', async () => {
    mocks.getTripTracks.mockResolvedValue(
      section({ canAdd: false, canManage: false, mapUrl: null, tracks: [] }),
    )

    const wrapper = mountTracks()
    await flushPromises()

    expect(wrapper.find('[data-test="tracks-section"]').exists()).toBe(false)
  })

  it('планируемый поход без треков: гость и участник секции не видят', async () => {
    // Гость: ни добавить, ни скачать — секции с заголовком и «Треков пока нет» нет.
    mocks.getTripTracks.mockResolvedValue(
      section({
        phase: 'planned',
        canAdd: false,
        canManage: false,
        showDownloadHint: false,
        mapUrl: null,
        tracks: [],
      }),
    )
    const guest = mountTracks()
    await flushPromises()
    expect(guest.find('[data-test="tracks-section"]').exists()).toBe(false)

    // Участник: видит подпись «как скачать», но без единого трека секции нет.
    mocks.getTripTracks.mockResolvedValue(
      section({
        phase: 'planned',
        canAdd: false,
        canManage: false,
        showDownloadHint: true,
        mapUrl: null,
        tracks: [],
      }),
    )
    const participant = mountTracks()
    await flushPromises()
    expect(participant.find('[data-test="tracks-section"]').exists()).toBe(false)
    expect(participant.find('[data-test="tracks-download-hint"]').exists()).toBe(false)
  })

  it('планируемый поход без треков: организатор видит секцию с формой', async () => {
    mocks.getTripTracks.mockResolvedValue(
      section({
        phase: 'planned',
        canAdd: true,
        canManage: true,
        showDownloadHint: true,
        mapUrl: null,
        tracks: [],
      }),
    )

    const wrapper = mountTracks()
    await flushPromises()

    expect(wrapper.find('[data-test="tracks-section"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="tracks-add"]').exists()).toBe(true)
  })

  it('после появления первого планируемого трека секция раскрывается у всех', async () => {
    const hidden = section({
      phase: 'planned',
      canAdd: false,
      canManage: false,
      mapUrl: null,
      tracks: [],
    })
    mocks.getTripTracks.mockResolvedValue(hidden)

    const wrapper = mountTracks()
    await flushPromises()
    expect(wrapper.find('[data-test="tracks-section"]').exists()).toBe(false)

    mocks.getTripTracks.mockResolvedValue(
      section({
        phase: 'planned',
        canAdd: false,
        canManage: false,
        mapUrl: 'https://nakarte.me/#min=2/1/1/1&nktj=abc',
        tracks: [
          track({
            approvedAt: '2026-12-12T09:00:00.000Z',
            approvedBy: 'u-author',
          }),
        ],
      }),
    )
    await wrapper.setProps({ liveVersion: 1 })
    await flushPromises()

    expect(wrapper.find('[data-test="tracks-section"]').exists()).toBe(true)
    expect(wrapper.findAll('[data-test="track-item"]')).toHaveLength(1)
  })

  it('итоговый поход без треков у участника секция остаётся как раньше', async () => {
    mocks.getTripTracks.mockResolvedValue(
      section({ canAdd: true, canManage: false, mapUrl: null, tracks: [] }),
    )

    const wrapper = mountTracks()
    await flushPromises()

    expect(wrapper.find('[data-test="tracks-section"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="tracks-empty"]').exists()).toBe(true)
  })

  it('планируемый поход: гость видит список и скачивает GPX, но без подписи', async () => {
    mocks.getTripTracks.mockResolvedValue(
      section({
        phase: 'planned',
        canAdd: false,
        canManage: false,
        showDownloadHint: false,
        mapUrl: 'https://nakarte.me/#min=2/1/1/1&nktj=abc',
        tracks: [
          track({
            approvedAt: '2026-12-12T09:00:00.000Z',
            approvedBy: 'u-author',
            hasGpx: true,
          }),
        ],
      }),
    )

    const wrapper = mountTracks()
    await flushPromises()

    expect(wrapper.find('[data-test="tracks-add"]').exists()).toBe(false)
    expect(wrapper.findAll('[data-test="track-item"]')).toHaveLength(1)
    expect(wrapper.find('[data-test="track-gpx"]').exists()).toBe(true)
    // Гость скачивает трек, но подпись «как скачать» — участникам.
    expect(wrapper.find('[data-test="tracks-download-hint"]').exists()).toBe(false)
    // У планируемого трека нет статуса «принят»/«на рассмотрении».
    expect(wrapper.find('[data-test="track-approved"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="track-pending"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="track-delete"]').exists()).toBe(false)
  })

  it('планируемый поход: участник видит подпись, но формы у него нет', async () => {
    mocks.getTripTracks.mockResolvedValue(
      section({
        phase: 'planned',
        canAdd: false,
        canManage: false,
        showDownloadHint: true,
        mapUrl: 'https://nakarte.me/#min=2/1/1/1&nktj=abc',
        tracks: [
          track({
            approvedAt: '2026-12-12T09:00:00.000Z',
            approvedBy: 'u-author',
          }),
        ],
      }),
    )

    const wrapper = mountTracks()
    await flushPromises()

    expect(wrapper.find('[data-test="tracks-download-hint"]').exists()).toBe(true)
    expect(wrapper.get('[data-test="tracks-download-hint"]').text()).toContain(
      'Скачать GPX',
    )
    expect(wrapper.find('[data-test="tracks-add"]').exists()).toBe(false)
    expect(wrapper.findAll('[data-test="track-item"]')).toHaveLength(1)
    expect(wrapper.find('[data-test="track-approve"]').exists()).toBe(false)
  })

  it('планируемый поход: организатор публикует и удаляет, принимать нечего', async () => {
    mocks.getTripTracks.mockResolvedValue(
      section({
        phase: 'planned',
        canAdd: true,
        canManage: true,
        showDownloadHint: true,
        tracks: [
          track({
            approvedAt: '2026-12-12T09:00:00.000Z',
            approvedBy: 'u-author',
            canManage: true,
            canEdit: true,
          }),
        ],
      }),
    )

    const wrapper = mountTracks()
    await flushPromises()

    expect(wrapper.find('[data-test="tracks-add"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="track-delete"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="track-edit"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="track-approve"]').exists()).toBe(false)
  })

  it('«⋯» скрывает форму и список, карта остаётся', async () => {
    mocks.getTripTracks.mockResolvedValue(
      section({
        mapUrl: 'https://nakarte.me/#min=2/1/1/1&nktj=abc',
        tracks: [
          track({
            approvedAt: '2026-12-12T09:00:00.000Z',
            approvedBy: 'u-author',
          }),
        ],
      }),
    )

    const wrapper = mountTracks()
    await flushPromises()

    expect(wrapper.find('[data-test="tracks-add"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="tracks-list"]').exists()).toBe(true)

    await wrapper.get('[data-test="tracks-tools-toggle"]').trigger('click')

    expect(wrapper.find('[data-test="tracks-add"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="tracks-list"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="tracks-map"]').exists()).toBe(true)
  })

  it('форма: имя, радиокнопки источника, файл или ссылка, объекты и ОК', async () => {
    mocks.getTripTracks.mockResolvedValue(section({ tracks: [] }))

    const wrapper = mountTracks()
    await flushPromises()

    const form = wrapper.get('[data-test="tracks-add"]')
    const html = form.html()
    const nameAt = html.indexOf('tracks-add-name')
    const radiosAt = html.indexOf('tracks-add-source-options')
    const fileAt = html.indexOf('tracks-add-gpx')

    expect(nameAt).toBeGreaterThan(-1)
    expect(radiosAt).toBeGreaterThan(nameAt)
    expect(fileAt).toBeGreaterThan(radiosAt)
    // Двух кнопок с разделителем и скрытием секций больше нет.
    expect(form.text()).not.toContain('--- или ---')
    expect(wrapper.find('[data-test="tracks-add-divider"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="tracks-add-file"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="tracks-add-link"]').exists()).toBe(false)
    // Прежней подписи про имя слоя больше нет.
    expect(form.text()).not.toContain('станет именем слоя')

    // Поля живут в корне формы и видны сразу, до выбора способа.
    expect(wrapper.find('[data-test="tracks-add-details"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="tracks-add-submit"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="tracks-add-name-missing"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="tracks-source-missing"]').exists()).toBe(false)

    await wrapper.get('[data-test="tracks-add-source-link"]').setValue(true)
    await flushPromises()
    expect(wrapper.find('[data-test="tracks-add-file"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="tracks-add-link"]').exists()).toBe(true)

    await wrapper
      .get('[data-test="tracks-add-url"]')
      .setValue('https://nakarte.me/#nktl=walk_KEY')
    await flushPromises()

    expect(wrapper.get('[data-test="tracks-add-submit"]').text()).toBe('ОК')
    // Ссылка выбрана — способ «GPX файл» скрыт, а пустое имя подсвечено.
    expect(wrapper.find('[data-test="tracks-add-name-missing"]').exists()).toBe(true)
    expect(wrapper.get('[data-test="tracks-add-name"]').attributes('aria-invalid')).toBe(
      'true',
    )
    expect(wrapper.find('[data-test="tracks-add-source"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="tracks-add-required"]').exists()).toBe(false)

    // ОК неактивна без имени трека и активна, когда имя заполнено.
    expect(
      wrapper.get('[data-test="tracks-add-submit"]').attributes('disabled'),
    ).toBeDefined()

    await wrapper
      .get('[data-test="tracks-add-name"]')
      .setValue('Пешая часть')
    await flushPromises()

    expect(
      wrapper.get('[data-test="tracks-add-submit"]').attributes('disabled'),
    ).toBeUndefined()
    expect(wrapper.find('[data-test="tracks-add-name-missing"]').exists()).toBe(false)
  })

  it('«Добавить трек» — сворачиваемая секция с подписью', async () => {
    mocks.getTripTracks.mockResolvedValue(section({ tracks: [] }))

    const wrapper = mountTracks()
    await flushPromises()

    const add = wrapper.get('[data-test="tracks-add-section"]')
    expect(add.element.tagName).toBe('DETAILS')
    expect(add.get('summary').text()).toBe('Добавить трек')
    expect(add.find('[data-test="tracks-add"]').exists()).toBe(true)
  })

  it('у планируемого трека нет объектов ни в форме, ни в редакторе', async () => {
    mocks.getTripTracks.mockResolvedValue(
      section({
        phase: 'planned',
        tracks: [
          track({
            approvedAt: '2026-12-12T09:00:00.000Z',
            approvedBy: 'u-author',
            canManage: true,
            canEdit: true,
          }),
        ],
        canAdd: true,
        canManage: true,
      }),
    )

    const wrapper = mountTracks()
    await flushPromises()

    expect(wrapper.find('[data-test="tracks-add-details"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="tracks-add-movement"]').exists()).toBe(true)

    await wrapper.get('[data-test="track-edit"]').trigger('click')
    await flushPromises()

    expect(wrapper.get('[data-test="track-edit"]').text()).toBe('Способ')
    expect(wrapper.find('[data-test="track-editor-objects"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="track-editor-picker"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="track-editor-movement"]').exists()).toBe(true)
  })

  it('файл и ссылка — радиокнопки, взаимоисключающие способы', async () => {
    mocks.getTripTracks.mockResolvedValue(section({ tracks: [] }))

    const wrapper = mountTracks()
    await flushPromises()

    // По умолчанию выбран файл, блок ссылки скрыт.
    expect(wrapper.find('[data-test="tracks-add-file"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="tracks-add-link"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="tracks-add-divider"]').exists()).toBe(false)

    await wrapper.get('[data-test="tracks-add-source-link"]').setValue(true)
    await flushPromises()
    expect(wrapper.find('[data-test="tracks-add-file"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="tracks-add-link"]').exists()).toBe(true)

    // Ввели ссылку и переключились на файл — ссылка очищается.
    await wrapper
      .get('[data-test="tracks-add-url"]')
      .setValue('https://nakarte.me/#nktl=walk_KEY')
    await wrapper.get('[data-test="tracks-add-source-file"]').setValue(true)
    await flushPromises()
    expect(wrapper.find('[data-test="tracks-add-file"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="tracks-add-link"]').exists()).toBe(false)

    const input = wrapper.get('[data-test="tracks-gpx-input"]')
    const file = new File(['<gpx/>'], 'track.gpx', {
      type: 'application/gpx+xml',
    })
    Object.defineProperty(input.element, 'files', {
      value: [file],
      configurable: true,
    })
    await input.trigger('change')
    await flushPromises()
    expect(wrapper.find('[data-test="tracks-gpx-selected"]').exists()).toBe(true)

    await wrapper.get('[data-test="tracks-gpx-clear"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-test="tracks-add-file"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="tracks-add-link"]').exists()).toBe(false)
  })

  it('после начала заполнения подсвечивает пустые имя, источник, объекты и способ', async () => {
    mocks.getTripTracks.mockResolvedValue(
      section({ tracks: [], canManage: true }),
    )

    const wrapper = mountTracks()
    await flushPromises()

    // Пока ничего не введено, замечаний нет.
    expect(wrapper.find('[data-test="tracks-source-missing"]').exists()).toBe(false)
    expect(wrapper.get('[data-test="tracks-add-details"]').classes()).not.toContain(
      'border-amber-300',
    )

    await wrapper.get('[data-test="tracks-add-name"]').setValue('Пешая часть')
    await flushPromises()

    // Начали с имени — источник не выбран, он подсвечен.
    expect(wrapper.find('[data-test="tracks-source-missing"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="tracks-add-file"]').exists()).toBe(true)

    await wrapper.get('[data-test="tracks-add-source-link"]').setValue(true)
    await flushPromises()
    await wrapper
      .get('[data-test="tracks-add-url"]')
      .setValue('https://nakarte.me/#nktl=walk_KEY')
    await flushPromises()

    // Источник появился: пустые необязательные поля подсвечены мягко.
    expect(wrapper.find('[data-test="tracks-source-missing"]').exists()).toBe(false)
    expect(wrapper.get('[data-test="tracks-add-details"]').classes()).toContain(
      'border-amber-300',
    )
    expect(wrapper.get('[data-test="tracks-add-movement"]').classes()).toContain(
      'border-amber-300',
    )
  })

  it('выбранный GPX заводится под именем из поля, а не по имени файла', async () => {
    mocks.getTripTracks.mockResolvedValue(section({ tracks: [] }))
    mocks.createTripTrackFromGpx.mockResolvedValue(
      section({ tracks: [track({ name: 'Пешая часть' })] }),
    )

    const wrapper = mountTracks()
    await flushPromises()

    await wrapper
      .get('[data-test="tracks-add-name"]')
      .setValue('Пешая часть')
    const input = wrapper.get('[data-test="tracks-gpx-input"]')
    const file = new File(['<gpx/>'], 'track.gpx', {
      type: 'application/gpx+xml',
    })
    Object.defineProperty(input.element, 'files', {
      value: [file],
      configurable: true,
    })

    await input.trigger('change')
    await flushPromises()

    // Файл только выбран: трек заводит ОК, и имя берётся из поля.
    expect(mocks.createTripTrackFromGpx).not.toHaveBeenCalled()
    expect(wrapper.get('[data-test="tracks-gpx-selected"]').text()).toContain(
      'track.gpx',
    )

    await wrapper.get('[data-test="tracks-add"]').trigger('submit')
    await flushPromises()

    expect(mocks.createTripTrackFromGpx).toHaveBeenCalledWith(
      '1674',
      'Пешая часть',
      file,
    )
  })

  it('ОК дописывает объекты и способ перемещения новому треку', async () => {
    mocks.getTripTracks.mockResolvedValue(
      section({ tracks: [], canManage: true }),
    )
    mocks.createTripTrack.mockResolvedValue(
      section({
        canManage: true,
        tracks: [track({ id: '9', name: 'Сплав', canEdit: true, canManage: true })],
      }),
    )
    mocks.updateTripTrack.mockResolvedValue(
      section({
        canManage: true,
        tracks: [
          track({
            id: '9',
            name: 'Сплав',
            description: '[[object:77]]',
            movementType: 'raft',
            canEdit: true,
            canManage: true,
          }),
        ],
      }),
    )

    const wrapper = mountTracks()
    await flushPromises()

    await wrapper.get('[data-test="tracks-add-name"]').setValue('Сплав')
    await wrapper.get('[data-test="tracks-add-source-link"]').setValue(true)
    await flushPromises()
    await wrapper
      .get('[data-test="tracks-add-url"]')
      .setValue('https://nakarte.me/#nktl=raft_KEY')
    await flushPromises()

    wrapper.findComponent(GeoObjectPickerStub).vm.$emit('select', {
      id: '77',
      name: 'Витязь',
      type: 'порог',
      latitude: null,
      longitude: null,
      mapScale: null,
    })
    await flushPromises()

    await wrapper.get('[data-test="tracks-add-movement"]').setValue('raft')
    await wrapper.get('[data-test="tracks-add"]').trigger('submit')
    await flushPromises()

    expect(mocks.updateTripTrack).toHaveBeenCalledWith('1674', '9', {
      description: '[[object:77]]',
      movementType: 'raft',
    })
  })

  it('«Открыть nakarte.me» открывается на цели похода', async () => {
    mocks.listObjectsByIds.mockResolvedValue([
      {
        id: '77',
        name: 'Хамар-Дабан',
        type: 'район',
        latitude: 51.5,
        longitude: 103.6,
        mapScale: 12,
        coordSource: 'exact',
      },
    ])
    mocks.getTripTracks.mockResolvedValue(section())

    const wrapper = mountTracks({ goalObjectId: '77' })
    await flushPromises()

    await wrapper.get('[data-test="tracks-add-source-link"]').setValue(true)
    await flushPromises()
    expect(
      wrapper.get('[data-test="tracks-nakarte"]').attributes('href'),
    ).toBe('https://nakarte.me/#m=12/51.5/103.6&min=2/1/1/1')
  })

  it('у принятого трека с GPX — кнопка скачивания, файл берётся с нашего адреса', async () => {
    mocks.apiDownload.mockResolvedValue(
      new Blob(['<gpx/>'], { type: 'application/gpx+xml' }),
    )
    Object.defineProperty(URL, 'createObjectURL', {
      value: vi.fn(() => 'blob:track'),
      configurable: true,
    })
    Object.defineProperty(URL, 'revokeObjectURL', {
      value: vi.fn(),
      configurable: true,
    })
    // jsdom не умеет переходить по blob-ссылке: сам клик нам не нужен,
    // проверяем, что запрос ушёл на наш адрес.
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})

    mocks.getTripTracks.mockResolvedValue(
      section({
        mapUrl: 'https://nakarte.me/#min=2/1/1/1&nktj=abc',
        tracks: [
          track({
            approvedAt: '2026-12-12T09:00:00.000Z',
            approvedBy: 'u-author',
            hasGpx: true,
          }),
        ],
      }),
    )

    const wrapper = mountTracks()
    await flushPromises()

    await wrapper.get('[data-test="track-gpx"]').trigger('click')
    await flushPromises()

    expect(mocks.apiDownload).toHaveBeenCalledWith('/trips/1674/tracks/5/gpx')
  })

  it('смена карты пересоздаёт iframe — старые треки не накапливаются', async () => {
    const firstUrl = 'https://nakarte.me/#min=2/1/1/1&nktl=walk_KEY'
    const secondUrl = 'https://nakarte.me/#min=2/1/1/1&nktj=next'

    mocks.getTripTracks.mockResolvedValueOnce(section({ mapUrl: firstUrl }))
    mocks.getTripTracks.mockResolvedValueOnce(section({ mapUrl: secondUrl }))

    const wrapper = mountTracks()
    await flushPromises()

    const first = wrapper.get('[data-test="tracks-map-frame"]').element

    await wrapper.setProps({ liveVersion: 1 })
    await flushPromises()

    const second = wrapper.get('[data-test="tracks-map-frame"]').element

    // Новый узел, а не смена src: иначе nakarte не перезагрузится и
    // добавит треки к уже загруженным.
    expect(second).not.toBe(first)
    expect(second.getAttribute('src')).toBe(secondUrl)
  })

  it('после добавления форма очищается и можно добавить ещё', async () => {
    mocks.getTripTracks.mockResolvedValue(section({ tracks: [] }))
    mocks.createTripTrack.mockResolvedValue(section({ tracks: [track()] }))

    const wrapper = mountTracks()
    await flushPromises()

    const name = wrapper.find('[data-test="tracks-add-name"]')
    await name.setValue('Пешая часть')
    await wrapper.get('[data-test="tracks-add-source-link"]').setValue(true)
    await flushPromises()
    const url = wrapper.find('[data-test="tracks-add-url"]')
    await url.setValue('https://nakarte.me/#nktl=walk_KEY')
    await wrapper.find('[data-test="tracks-add"]').trigger('submit')
    await flushPromises()

    expect(mocks.createTripTrack).toHaveBeenCalledWith('1674', {
      name: 'Пешая часть',
      nakarteUrl: 'https://nakarte.me/#nktl=walk_KEY',
    })
    expect((name.element as HTMLInputElement).value).toBe('')
    // После сброса снова выбран файл, поле ссылки скрыто и пустое.
    expect(wrapper.find('[data-test="tracks-add-url"]').exists()).toBe(false)
    expect(wrapper.findAll('[data-test="track-item"]')).toHaveLength(1)
  })

  it('текст ошибки сервера про ссылку показывается как есть', async () => {
    mocks.getTripTracks.mockResolvedValue(section({ tracks: [] }))
    mocks.createTripTrack.mockRejectedValue(
      new ApiError(400, 'Ссылка должна вести на nakarte.me или tracks.nakarte.me'),
    )

    const wrapper = mountTracks()
    await flushPromises()

    await wrapper.find('[data-test="tracks-add-name"]').setValue('Сплав')
    await wrapper.get('[data-test="tracks-add-source-link"]').setValue(true)
    await flushPromises()
    await wrapper.find('[data-test="tracks-add-url"]').setValue('https://example.com/#nktl=x')
    await wrapper.find('[data-test="tracks-add"]').trigger('submit')
    await flushPromises()

    expect(wrapper.find('[data-test="tracks-add-error"]').text()).toBe(
      'Ссылка должна вести на nakarte.me или tracks.nakarte.me',
    )
  })

  it('автор принимает трек и указывает объекты без текстового поля', async () => {
    mocks.getTripTracks.mockResolvedValue(
      section({
        canManage: true,
        tracks: [track({ canManage: true, canEdit: true })],
      }),
    )
    mocks.approveTripTrack.mockResolvedValue(
      section({
        canManage: true,
        tracks: [
          track({
            canManage: true,
            canEdit: true,
            approvedAt: '2026-12-12T09:00:00.000Z',
            approvedBy: 'u-author',
          }),
        ],
      }),
    )
    mocks.updateTripTrack.mockResolvedValue(
      section({
        canManage: true,
        tracks: [
          track({
            canManage: true,
            canEdit: true,
            approvedAt: '2026-12-12T09:00:00.000Z',
            movementType: 'raft',
            description: '[[object:7]]',
          }),
        ],
      }),
    )

    const wrapper = mountTracks()
    await flushPromises()

    await wrapper.get('[data-test="track-approve"]').trigger('click')
    await flushPromises()

    expect(mocks.approveTripTrack).toHaveBeenCalledWith('1674', '5')
    expect(wrapper.find('[data-test="track-approved"]').exists()).toBe(true)

    await wrapper.get('[data-test="track-edit"]').trigger('click')
    await flushPromises()

    // Текстового поля в описании больше нет — только поиск объекта.
    expect(wrapper.find('[data-test="md-editor"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="geo-picker"]').exists()).toBe(true)
    expect(wrapper.get('[data-test="track-editor-picker"]').html()).toContain(
      'geo-picker',
    )
    expect(wrapper.get('[data-test="track-editor-empty"]').text()).toContain(
      'Объектов пока нет',
    )

    wrapper
      .get('[data-test="track-editor-picker"]')
      .findComponent(GeoObjectPickerStub)
      .vm.$emit('select', {
        id: '7',
        name: 'Витязь',
        url: null,
      })
    await flushPromises()

    expect(wrapper.get('[data-test="track-editor-object"]').text()).toContain(
      'Витязь',
    )

    await wrapper.get('[data-test="track-editor-movement"]').setValue('raft')
    await wrapper.get('[data-test="track-editor-save"]').trigger('click')
    await flushPromises()

    expect(mocks.updateTripTrack).toHaveBeenCalledWith('1674', '5', {
      description: '[[object:7]]',
      movementType: 'raft',
    })
    expect(wrapper.find('[data-test="track-editor"]').exists()).toBe(false)
    expect(wrapper.get('[data-test="track-movement"]').text()).toBe('сплав')
  })

  it('автор трека указывает объекты, но способ не отправляет', async () => {
    mocks.getTripTracks.mockResolvedValue(
      section({
        canManage: false,
        tracks: [track({ canEdit: true })],
      }),
    )
    mocks.updateTripTrack.mockResolvedValue(
      section({
        canManage: false,
        tracks: [track({ canEdit: true, description: '[[object:7]]' })],
      }),
    )

    const wrapper = mountTracks()
    await flushPromises()

    await wrapper.get('[data-test="track-edit"]').trigger('click')
    await flushPromises()

    // Список способа перемещения видит только автор похода.
    expect(wrapper.find('[data-test="track-editor-movement"]').exists()).toBe(
      false,
    )

    wrapper
      .get('[data-test="track-editor-picker"]')
      .findComponent(GeoObjectPickerStub)
      .vm.$emit('select', {
        id: '7',
        name: 'Витязь',
        url: null,
      })
    await flushPromises()
    await wrapper.get('[data-test="track-editor-save"]').trigger('click')
    await flushPromises()

    expect(mocks.updateTripTrack).toHaveBeenCalledWith('1674', '5', {
      description: '[[object:7]]',
    })
  })

  it('крестик убирает объект из черновика', async () => {
    mocks.getTripTracks.mockResolvedValue(
      section({
        canManage: true,
        tracks: [
          track({
            canManage: true,
            canEdit: true,
            description: '[[object:7]] [[object:8]]',
          }),
        ],
      }),
    )
    mocks.listObjectsByIds.mockResolvedValue([
      { id: '7', name: 'Витязь', url: null },
      { id: '8', name: 'Иркут', url: null },
    ])

    const wrapper = mountTracks()
    await flushPromises()

    await wrapper.get('[data-test="track-edit"]').trigger('click')
    await flushPromises()

    expect(wrapper.findAll('[data-test="track-editor-object"]')).toHaveLength(2)

    await wrapper
      .findAll('[data-test="track-editor-object-remove"]')[0]
      ?.trigger('click')
    await flushPromises()

    expect(wrapper.findAll('[data-test="track-editor-object"]')).toHaveLength(1)
    expect(wrapper.get('[data-test="track-editor-object"]').text()).toContain(
      'Иркут',
    )
  })

  it('пустой список объектов сохраняется как null', async () => {
    mocks.getTripTracks.mockResolvedValue(
      section({
        canManage: true,
        tracks: [track({ canManage: true, canEdit: true, movementType: 'walk' })],
      }),
    )
    mocks.updateTripTrack.mockResolvedValue(
      section({ canManage: true, tracks: [track({ canManage: true, canEdit: true })] }),
    )

    const wrapper = mountTracks()
    await flushPromises()

    await wrapper.get('[data-test="track-edit"]').trigger('click')
    await wrapper.get('[data-test="track-editor-movement"]').setValue('')
    await wrapper.get('[data-test="track-editor-save"]').trigger('click')
    await flushPromises()

    expect(mocks.updateTripTrack).toHaveBeenCalledWith('1674', '5', {
      description: null,
      movementType: null,
    })
  })

  it('удаление в два шага: первый клик спрашивает, второй удаляет', async () => {
    mocks.getTripTracks
      .mockResolvedValueOnce(
        section({ canManage: true, tracks: [track({ canManage: true })] }),
      )
      .mockResolvedValueOnce(section({ canManage: true, tracks: [] }))

    const wrapper = mountTracks()
    await flushPromises()

    const remove = wrapper.find('[data-test="track-delete"]')
    await remove.trigger('click')
    await flushPromises()

    expect(mocks.deleteTripTrack).not.toHaveBeenCalled()
    expect(remove.text()).toBe('Точно удалить?')

    await remove.trigger('click')
    await flushPromises()

    expect(mocks.deleteTripTrack).toHaveBeenCalledWith('1674', '5')
    expect(wrapper.findAll('[data-test="track-item"]')).toHaveLength(0)
  })

  it('живое обновление перечитывает секцию', async () => {
    mocks.getTripTracks.mockResolvedValue(section())

    const wrapper = mountTracks()
    await flushPromises()

    expect(mocks.getTripTracks).toHaveBeenCalledTimes(1)

    await wrapper.setProps({ liveVersion: 1 })
    await flushPromises()

    expect(mocks.getTripTracks).toHaveBeenCalledTimes(2)
  })

  it('объект в треке подписан именем из справочника, а не «объект 49»', async () => {
    mocks.listObjectsByIds.mockResolvedValue([
      { id: '7', name: 'Витязь', url: null },
    ])
    mocks.getTripTracks.mockResolvedValue(
      section({
        canManage: true,
        tracks: [
          track({
            canManage: true,
            canEdit: true,
            approvedAt: '2026-12-12T09:00:00.000Z',
            description: '[[object:7]]',
          }),
        ],
      }),
    )

    const wrapper = mountTracks()
    await flushPromises()

    expect(mocks.listObjectsByIds).toHaveBeenCalledWith(['7'])
    expect(wrapper.get('[data-test="track-description"]').text()).toContain('Витязь')

    // И в редакторе тот же объект подписан именем, а не номером.
    await wrapper.get('[data-test="track-edit"]').trigger('click')
    await flushPromises()

    expect(wrapper.get('[data-test="track-editor-object"]').text()).toContain(
      'Витязь',
    )
    expect(wrapper.get('[data-test="track-editor-object"]').text()).not.toContain(
      'объект 7',
    )
  })
})

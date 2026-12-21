import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent, h } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import RouteTracksSection from '@/components/routes/RouteTracksSection.vue'

const mocks = vi.hoisted(() => ({
  getRouteTracks: vi.fn(),
  createRouteTrack: vi.fn(),
  createRouteTrackFromGpx: vi.fn(),
  updateRouteTrack: vi.fn(),
  deleteRouteTrack: vi.fn(),
  downloadRouteTrackGpx: vi.fn(),
  listObjectsByIds: vi.fn(),
}))

vi.mock('@/api/routes', () => ({
  getRouteTracks: mocks.getRouteTracks,
  createRouteTrack: mocks.createRouteTrack,
  createRouteTrackFromGpx: mocks.createRouteTrackFromGpx,
  updateRouteTrack: mocks.updateRouteTrack,
  deleteRouteTrack: mocks.deleteRouteTrack,
  downloadRouteTrackGpx: mocks.downloadRouteTrackGpx,
}))

vi.mock('@/api/objects', () => ({
  listObjectsByIds: mocks.listObjectsByIds,
}))

const GeoObjectPickerStub = defineComponent({
  name: 'GeoObjectPicker',
  emits: ['select'],
  setup() {
    return () => h('div', { 'data-test': 'geo-picker' })
  },
})

const mountOptions = {
  global: { stubs: { GeoObjectPicker: GeoObjectPickerStub } },
}

function track(overrides: Record<string, unknown> = {}) {
  return {
    id: '5',
    name: 'Пешая часть',
    nakarteUrl: 'https://nakarte.me/#m=12/51.5/103.6&nktl=walk_KEY',
    movementType: 'walk',
    description: null,
    author: { id: 'u-1', displayName: 'Сергей', avatarUrl: null },
    createdAt: '2026-12-21T08:00:00.000Z',
    canManage: true,
    hasGpx: true,
    ...overrides,
  }
}

function section(overrides: Record<string, unknown> = {}) {
  return {
    routeId: '7',
    canAdd: true,
    canManage: true,
    mapUrl: 'https://nakarte.me/#nktl=walk_KEY',
    tracks: [track()],
    ...overrides,
  }
}

function mounted() {
  return mount(RouteTracksSection, {
    props: { routeId: '7' },
    ...mountOptions,
  })
}

describe('RouteTracksSection', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.listObjectsByIds.mockResolvedValue([])
  })

  it('показывает карту, трек, способ и скачивание GPX', async () => {
    mocks.getRouteTracks.mockResolvedValue(section())
    const wrapper = mounted()
    await flushPromises()

    expect(wrapper.get('[data-test="route-tracks-map-frame"]').attributes('src')).toBe(
      'https://nakarte.me/#nktl=walk_KEY',
    )
    expect(wrapper.get('[data-test="route-track-name"]').text()).toBe('Пешая часть')
    expect(wrapper.get('[data-test="route-track-name"]').attributes('href')).toContain(
      'nakarte.me',
    )
    expect(wrapper.get('[data-test="route-track-movement"]').text()).toBe('пешком')
    expect(wrapper.find('[data-test="route-track-gpx"]').exists()).toBe(true)
    expect(wrapper.get('[data-test="route-tracks-count"]').text()).toContain('1')
  })

  it('добавляет трек ссылкой nakarte и просит перечитать карточку', async () => {
    mocks.getRouteTracks.mockResolvedValue(section())
    mocks.createRouteTrack.mockResolvedValue(
      section({
        tracks: [
          track(),
          track({
            id: '6',
            name: 'Сплав',
            nakarteUrl: 'https://nakarte.me/#nktl=raft_KEY',
            movementType: 'raft',
            hasGpx: false,
          }),
        ],
      }),
    )
    const wrapper = mounted()
    await flushPromises()

    await wrapper.get('[data-test="route-track-add-name"]').setValue('Сплав')
    await wrapper.get('[data-test="route-track-add-source-link"]').setValue(true)
    await wrapper.get('[data-test="route-track-add-url"]').setValue(
      'https://nakarte.me/#nktl=raft_KEY',
    )
    await wrapper.get('[data-test="route-tracks-add"]').trigger('submit')
    await flushPromises()

    expect(mocks.createRouteTrack).toHaveBeenCalledWith(
      '7',
      expect.objectContaining({
        name: 'Сплав',
        nakarteUrl: 'https://nakarte.me/#nktl=raft_KEY',
      }),
    )
    expect(wrapper.findAll('[data-test="route-track"]')).toHaveLength(2)
    expect(wrapper.emitted('changed')).toHaveLength(1)
  })

  it('добавляет трек файлом GPX', async () => {
    mocks.getRouteTracks.mockResolvedValue(section({ tracks: [] }))
    mocks.createRouteTrackFromGpx.mockResolvedValue(
      section({ tracks: [track({ id: '9', name: 'Файл', hasGpx: true })] }),
    )
    const wrapper = mounted()
    await flushPromises()

    await wrapper.get('[data-test="route-track-add-name"]').setValue('Файл')
    const file = new File(['<gpx/>'], 'track.gpx', { type: 'application/gpx+xml' })
    const input = wrapper.get('[data-test="route-track-add-gpx-input"]')
    Object.defineProperty(input.element, 'files', {
      value: [file],
      configurable: true,
    })
    await input.trigger('change')
    await wrapper.get('[data-test="route-tracks-add"]').trigger('submit')
    await flushPromises()

    expect(mocks.createRouteTrackFromGpx).toHaveBeenCalledWith(
      '7',
      'Файл',
      file,
      undefined,
    )
    expect(wrapper.findAll('[data-test="route-track"]')).toHaveLength(1)
  })

  it('удаляет трек после второго нажатия', async () => {
    mocks.getRouteTracks
      .mockResolvedValueOnce(section())
      .mockResolvedValueOnce(section({ mapUrl: null, tracks: [] }))
    mocks.deleteRouteTrack.mockResolvedValue(undefined)
    const wrapper = mounted()
    await flushPromises()

    await wrapper.get('[data-test="route-track-delete"]').trigger('click')
    expect(mocks.deleteRouteTrack).not.toHaveBeenCalled()

    await wrapper.get('[data-test="route-track-delete"]').trigger('click')
    await flushPromises()

    expect(mocks.deleteRouteTrack).toHaveBeenCalledWith('7', '5')
    expect(wrapper.find('[data-test="route-tracks-empty"]').exists()).toBe(true)
    expect(wrapper.emitted('changed')).toHaveLength(1)
  })
})

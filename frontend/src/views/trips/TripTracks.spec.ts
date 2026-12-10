import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { defineComponent, h } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ApiError } from '@/api/errors'
import TripTracksView from '@/views/trips/TripTracks.vue'

/**
 * Секция «Треки» в «Гостевой» (12.12.2026).
 *
 * Проверяем решения заказчика, а не вёрстку:
 *
 * 1. участник видит форму «имя + ссылка» и свой трек до решения;
 * 2. гость видит только одобренные и карту из них, формы и кнопок нет;
 * 3. после добавления форма очищается — можно сразу добавить ещё;
 * 4. текст 400 от сервера показывается как есть;
 * 5. автор похода оставляет трек, правит описание и способ перемещения,
 *    удаляет в два шага;
 * 6. живое обновление перечитывает секцию.
 */
const mocks = vi.hoisted(() => ({
  getTripTracks: vi.fn(),
  createTripTrack: vi.fn(),
  updateTripTrack: vi.fn(),
  approveTripTrack: vi.fn(),
  deleteTripTrack: vi.fn(),
  listObjectsByIds: vi.fn(async () => [] as Array<Record<string, unknown>>),
}))

vi.mock('@/api/tracks', () => ({
  getTripTracks: mocks.getTripTracks,
  createTripTrack: mocks.createTripTrack,
  updateTripTrack: mocks.updateTripTrack,
  approveTripTrack: mocks.approveTripTrack,
  deleteTripTrack: mocks.deleteTripTrack,
}))

vi.mock('@/api/objects', () => ({
  listObjectsByIds: mocks.listObjectsByIds,
}))

/** Редактор подменяем: у настоящего contenteditable-механика на Range. */
const MarkdownEditorStub = defineComponent({
  name: 'MarkdownEditor',
  props: {
    modelValue: { type: String, default: '' },
  },
  emits: ['update:modelValue'],
  setup() {
    return () => h('div', { 'data-test': 'md-editor' })
  },
})

const mountOptions = {
  global: { stubs: { MarkdownEditor: MarkdownEditorStub } },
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
    ...overrides,
  }
}

function section(overrides: Record<string, unknown> = {}) {
  return {
    tripId: '1674',
    canAdd: true,
    canManage: false,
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
  mocks.listObjectsByIds.mockResolvedValue([])
})

describe('TripTracks', () => {
  it('участник видит форму и свой трек, который ждёт решения', async () => {
    mocks.getTripTracks.mockResolvedValue(section())

    const wrapper = mountTracks()
    await flushPromises()

    expect(wrapper.find('[data-test="tracks-add"]').exists()).toBe(true)
    expect(wrapper.findAll('[data-test="track-item"]')).toHaveLength(1)
    expect(wrapper.find('[data-test="track-pending"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="track-approve"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="tracks-map"]').exists()).toBe(false)
  })

  it('гость видит только одобренные и карту, без формы и кнопок', async () => {
    mocks.getTripTracks.mockResolvedValue(
      section({
        canAdd: false,
        canManage: false,
        mapUrl: 'https://nakarte.me/#m=12/51.5/103.6&nktl=walk_KEY',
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
    expect(wrapper.find('[data-test="track-approved"]').exists()).toBe(true)

    const frame = wrapper.find('[data-test="tracks-map-frame"]')
    expect(frame.exists()).toBe(true)
    expect(frame.attributes('src')).toContain('nktl=walk_KEY')
    expect(wrapper.find('[data-test="track-delete"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="track-edit"]').exists()).toBe(false)
  })

  it('после добавления форма очищается и можно добавить ещё', async () => {
    mocks.getTripTracks.mockResolvedValue(
      section({ tracks: [] }),
    )
    mocks.createTripTrack.mockResolvedValue(section({ tracks: [track()] }))

    const wrapper = mountTracks()
    await flushPromises()

    const name = wrapper.find('[data-test="tracks-add-name"]')
    const url = wrapper.find('[data-test="tracks-add-url"]')
    await name.setValue('Пешая часть')
    await url.setValue('https://nakarte.me/#nktl=walk_KEY')
    await wrapper.find('[data-test="tracks-add"]').trigger('submit')
    await flushPromises()

    expect(mocks.createTripTrack).toHaveBeenCalledWith('1674', {
      name: 'Пешая часть',
      nakarteUrl: 'https://nakarte.me/#nktl=walk_KEY',
    })
    expect((name.element as HTMLInputElement).value).toBe('')
    expect((url.element as HTMLInputElement).value).toBe('')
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
    await wrapper.find('[data-test="tracks-add-url"]').setValue('https://example.com/#nktl=x')
    await wrapper.find('[data-test="tracks-add"]').trigger('submit')
    await flushPromises()

    expect(wrapper.find('[data-test="tracks-add-error"]').text()).toBe(
      'Ссылка должна вести на nakarte.me или tracks.nakarte.me',
    )
  })

  it('автор похода оставляет трек и правит описание со способом', async () => {
    mocks.getTripTracks.mockResolvedValue(
      section({ canManage: true, tracks: [track({ canManage: true })] }),
    )
    mocks.approveTripTrack.mockResolvedValue(
      section({
        canManage: true,
        tracks: [
          track({
            canManage: true,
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
            movementType: 'raft',
            description: 'Сплав по Иркуту',
          }),
        ],
      }),
    )

    const wrapper = mountTracks()
    await flushPromises()

    await wrapper.find('[data-test="track-approve"]').trigger('click')
    await flushPromises()

    expect(mocks.approveTripTrack).toHaveBeenCalledWith('1674', '5')
    expect(wrapper.find('[data-test="track-approved"]').exists()).toBe(true)

    await wrapper.find('[data-test="track-edit"]').trigger('click')
    await flushPromises()

    wrapper
      .findComponent(MarkdownEditorStub)
      .vm.$emit('update:modelValue', 'Сплав по Иркуту')
    await wrapper.find('[data-test="track-editor-movement"]').setValue('raft')
    await wrapper.find('[data-test="track-editor-save"]').trigger('click')
    await flushPromises()

    expect(mocks.updateTripTrack).toHaveBeenCalledWith('1674', '5', {
      description: 'Сплав по Иркуту',
      movementType: 'raft',
    })
    expect(wrapper.find('[data-test="track-editor"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="track-movement"]').text()).toBe('сплав')
  })

  it('пустой способ перемещения сохраняется как null', async () => {
    mocks.getTripTracks.mockResolvedValue(
      section({
        canManage: true,
        tracks: [track({ canManage: true, movementType: 'walk' })],
      }),
    )
    mocks.updateTripTrack.mockResolvedValue(
      section({ canManage: true, tracks: [track({ canManage: true })] }),
    )

    const wrapper = mountTracks()
    await flushPromises()

    await wrapper.find('[data-test="track-edit"]').trigger('click')
    await wrapper.find('[data-test="track-editor-movement"]').setValue('')
    await wrapper.find('[data-test="track-editor-save"]').trigger('click')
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

  it('описание с объектом подписывает ссылку именем из справочника', async () => {
    mocks.listObjectsByIds.mockResolvedValue([
      { id: '7', name: 'Витязь', url: null },
    ])
    mocks.getTripTracks.mockResolvedValue(
      section({
        canManage: true,
        tracks: [
          track({
            canManage: true,
            approvedAt: '2026-12-12T09:00:00.000Z',
            description: 'Ночёвка у [[object:7]]',
          }),
        ],
      }),
    )

    const wrapper = mountTracks()
    await flushPromises()

    expect(mocks.listObjectsByIds).toHaveBeenCalledWith(['7'])
    expect(wrapper.find('[data-test="track-description"]').text()).toContain('Витязь')
  })
})

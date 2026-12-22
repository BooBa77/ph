import { flushPromises, mount, RouterLinkStub } from '@vue/test-utils'
import { defineComponent, h } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import RoutesView from '@/views/routes/RoutesView.vue'

const mocks = vi.hoisted(() => ({
  listRoutes: vi.fn(),
  listObjectsByIds: vi.fn(),
  subscribeRouteListEvents: vi.fn(() => () => undefined),
}))

vi.mock('@/api/routes', () => ({
  listRoutes: mocks.listRoutes,
}))

vi.mock('@/api/objects', () => ({
  listObjectsByIds: mocks.listObjectsByIds,
}))

vi.mock('@/api/events', () => ({
  subscribeRouteListEvents: mocks.subscribeRouteListEvents,
}))

const RouteFilterPanelStub = defineComponent({
  name: 'RouteFilterPanel',
  props: { modelValue: { type: Object, required: true } },
  emits: ['apply'],
  setup(_props, { emit }) {
    return () =>
      h(
        'button',
        {
          'data-test': 'filter-apply-stub',
          onClick: () =>
            emit('apply', {
              movementTypes: ['walk'],
              daysMin: 2,
              daysMax: 5,
              paces: ['average'],
              seasons: ['summer'],
              visitedBy: ['user-1'],
              sort: 'visits',
            }),
        },
        'apply',
      )
  },
})

function route(id: number) {
  return {
    id: String(id),
    objectId: String(5000 + id),
    name: `Маршрут ${id}`,
    description: '**Описание** с [[object:42]]',
    daysCount: 3,
    pace: 'average',
    season: 'summer',
    hasTents: true,
    movementTypes: ['walk'],
    author: { id: 'u-1', displayName: 'Сергей', avatarUrl: null },
    rating: 1,
    likes: 3,
    dislikes: 1,
    myVote: null,
    canVote: true,
    visitsCount: 2,
    visitorsCount: 1,
    tracksCount: 1,
    createdAt: '2026-12-21T08:00:00.000Z',
    updatedAt: '2026-12-21T08:00:00.000Z',
    canEdit: true,
    viewerVisited: false,
    viewerManual: false,
    canMarkVisited: true,
  }
}

function mounted() {
  return mount(RoutesView, {
    global: {
      stubs: {
        RouteFilterPanel: RouteFilterPanelStub,
        RouterLink: RouterLinkStub,
      },
    },
  })
}

describe('RoutesView', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.listRoutes.mockResolvedValue({ routes: [route(1)], total: 1 })
    mocks.listObjectsByIds.mockResolvedValue([
      { id: '42', name: 'Витязь', type: 'скальник', url: null, parentId: null, parentName: null },
    ])
  })

  it('загружает список и показывает карточку, счётчик и создание', async () => {
    const wrapper = mounted()
    await flushPromises()

    expect(mocks.listRoutes).toHaveBeenCalledWith(
      expect.objectContaining({ sort: 'rating', limit: 20, offset: 0 }),
    )
    expect(wrapper.findAll('[data-test="route-card"]')).toHaveLength(1)
    expect(wrapper.get('[data-test="route-card-name"]').text()).toBe('Маршрут 1')
    expect(wrapper.get('[data-test="routes-total"]').text()).toContain('1')
    expect(wrapper.findComponent(RouterLinkStub).props('to')).toEqual({
      name: 'route-create',
    })
    // Токен объекта в превью становится именем из справочника, а не «объект 42».
    expect(wrapper.get('[data-test="route-card-excerpt"]').text()).toContain('Витязь')
    expect(wrapper.get('[data-test="route-card-excerpt"]').text()).not.toContain('объект 42')
    expect(wrapper.get('[data-test="route-card-likes"]').text()).toContain('3')
    expect(mocks.subscribeRouteListEvents).toHaveBeenCalled()
  })

  it('смена сортировки перечитывает список с новым порядком', async () => {
    const wrapper = mounted()
    await flushPromises()

    await wrapper.get('[data-test="routes-sort"]').setValue('visits')
    await flushPromises()

    expect(mocks.listRoutes).toHaveBeenLastCalledWith(
      expect.objectContaining({ sort: 'visits', offset: 0 }),
    )
  })

  it('применённый фильтр уходит в запрос', async () => {
    const wrapper = mounted()
    await flushPromises()

    await wrapper.get('[data-test="filter-apply-stub"]').trigger('click')
    await flushPromises()

    expect(mocks.listRoutes).toHaveBeenLastCalledWith({
      movementTypes: ['walk'],
      daysMin: 2,
      daysMax: 5,
      paces: ['average'],
      seasons: ['summer'],
      visitedBy: ['user-1'],
      sort: 'visits',
      limit: 20,
      offset: 0,
    })
  })

  it('догружает следующую страницу и прибавляет её к списку', async () => {
    mocks.listRoutes
      .mockResolvedValueOnce({
        routes: Array.from({ length: 20 }, (_, index) => route(index + 1)),
        total: 25,
      })
      .mockResolvedValueOnce({
        routes: Array.from({ length: 5 }, (_, index) => route(index + 21)),
        total: 25,
      })
    const wrapper = mounted()
    await flushPromises()

    expect(wrapper.get('[data-test="routes-more"]').text()).toContain('5')

    await wrapper.get('[data-test="routes-more"]').trigger('click')
    await flushPromises()

    expect(mocks.listRoutes).toHaveBeenLastCalledWith(
      expect.objectContaining({ limit: 20, offset: 20 }),
    )
    expect(wrapper.findAll('[data-test="route-card"]')).toHaveLength(25)
  })

  it('пустой список и ошибка показываются понятно', async () => {
    mocks.listRoutes.mockResolvedValueOnce({ routes: [], total: 0 })
    const empty = mounted()
    await flushPromises()
    expect(empty.get('[data-test="routes-empty"]').text()).toContain('Маршрутов пока нет')

    mocks.listRoutes.mockRejectedValueOnce(new Error('сеть'))
    const failed = mounted()
    await flushPromises()
    expect(failed.get('[data-test="routes-error"]').text()).toContain('Не удалось')
    expect(failed.find('[data-test="routes-retry"]').exists()).toBe(true)
  })
})

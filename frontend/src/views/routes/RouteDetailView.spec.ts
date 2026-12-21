import { flushPromises, mount, RouterLinkStub } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import RouteDetailView from '@/views/routes/RouteDetailView.vue'

const mocks = vi.hoisted(() => ({
  getRoute: vi.fn(),
  deleteRoute: vi.fn(),
  listObjectsByIds: vi.fn(),
  replace: vi.fn(),
  params: { id: '7' } as Record<string, string>,
  query: {} as Record<string, string>,
}))

vi.mock('@/api/routes', () => ({
  getRoute: mocks.getRoute,
  deleteRoute: mocks.deleteRoute,
}))

vi.mock('@/api/objects', () => ({
  listObjectsByIds: mocks.listObjectsByIds,
}))

vi.mock('vue-router', () => ({
  useRoute: () => ({ params: mocks.params, query: mocks.query }),
  useRouter: () => ({ replace: mocks.replace }),
  RouterLink: { name: 'RouterLink', props: ['to'], render: () => null },
}))

function route(overrides: Record<string, unknown> = {}) {
  return {
    id: '7',
    name: 'Трёхдневка на Витязь',
    description: 'Идём к [[object:42]]',
    daysCount: 3,
    pace: 'average',
    season: 'summer',
    movementTypes: ['walk'],
    author: { id: 'u-1', displayName: 'Сергей', avatarUrl: null },
    rating: 2,
    myVote: null,
    visitsCount: 1,
    visitorsCount: 1,
    tracksCount: 1,
    createdAt: '2026-12-21T08:00:00.000Z',
    updatedAt: '2026-12-21T08:00:00.000Z',
    canEdit: true,
    viewerVisited: false,
    viewerManual: false,
    canMarkVisited: true,
    ...overrides,
  }
}

function mounted() {
  return mount(RouteDetailView, {
    global: {
      stubs: {
        RouterLink: RouterLinkStub,
        RouteRating: true,
        RouteVisits: true,
        RouteTracksSection: true,
      },
    },
  })
}

describe('RouteDetailView', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.params = { id: '7' }
    mocks.query = {}
    mocks.listObjectsByIds.mockResolvedValue([
      { id: '42', name: 'Витязь', url: 'https://nature.baikal.ru/obj' },
    ])
    mocks.getRoute.mockResolvedValue(route())
    mocks.deleteRoute.mockResolvedValue(undefined)
    mocks.replace.mockResolvedValue(undefined)
  })

  it('показывает маршрут, описание с объектом и действия автора', async () => {
    const wrapper = mounted()
    await flushPromises()

    expect(mocks.getRoute).toHaveBeenCalledWith('7')
    expect(wrapper.get('[data-test="route-detail-name"]').text()).toBe('Трёхдневка на Витязь')
    expect(wrapper.get('[data-test="route-detail-description"]').text()).toContain('Витязь')
    expect(wrapper.get('[data-test="route-detail-description"]').html()).toContain('nature.baikal.ru')
    expect(wrapper.find('[data-test="route-detail-edit"]').exists()).toBe(true)
  })

  it('удаляет маршрут только после подтверждения', async () => {
    const wrapper = mounted()
    await flushPromises()

    await wrapper.get('[data-test="route-detail-delete"]').trigger('click')
    expect(mocks.deleteRoute).not.toHaveBeenCalled()

    await wrapper.get('[data-test="route-detail-delete-confirm"]').trigger('click')
    await flushPromises()

    expect(mocks.deleteRoute).toHaveBeenCalledWith('7')
    expect(mocks.replace).toHaveBeenCalledWith({ name: 'routes' })
  })

  it('не показывает кнопки правки чужого маршрута и показывает уведомление о треке', async () => {
    mocks.getRoute.mockResolvedValue(route({ canEdit: false }))
    mocks.query = { trackError: 'Трек не добавлен' }
    const wrapper = mounted()
    await flushPromises()

    expect(wrapper.find('[data-test="route-detail-edit"]').exists()).toBe(false)
    expect(wrapper.get('[data-test="route-detail-track-notice"]').text()).toContain('Трек не добавлен')
  })
})

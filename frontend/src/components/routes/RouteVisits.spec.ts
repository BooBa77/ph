import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import RouteVisits from '@/components/routes/RouteVisits.vue'

const mocks = vi.hoisted(() => ({
  getRouteVisits: vi.fn(),
  markRouteVisited: vi.fn(),
  cancelRouteVisited: vi.fn(),
}))

vi.mock('@/api/routes', () => ({
  getRouteVisits: mocks.getRouteVisits,
  markRouteVisited: mocks.markRouteVisited,
  cancelRouteVisited: mocks.cancelRouteVisited,
}))

const VISITOR = {
  id: 'u-1',
  displayName: 'Сергей',
  avatarUrl: null,
  visitsCount: 1,
  source: 'manual' as const,
  canCancel: true,
}

function visits(overrides: Record<string, unknown> = {}) {
  return {
    items: [],
    visitsTotal: 0,
    visitorsTotal: 0,
    viewerVisited: false,
    viewerManual: false,
    canMarkVisited: true,
    ...overrides,
  }
}

function mounted() {
  return mount(RouteVisits, { props: { routeId: '7' } })
}

describe('RouteVisits', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('показывает кнопку «Я ходил этот маршрут» и после отметки — список', async () => {
    mocks.getRouteVisits
      .mockResolvedValueOnce(visits())
      .mockResolvedValueOnce(
        visits({
          items: [VISITOR],
          visitsTotal: 1,
          visitorsTotal: 1,
          viewerVisited: true,
          viewerManual: true,
          canMarkVisited: false,
        }),
      )
    mocks.markRouteVisited.mockResolvedValue({ ok: true })
    const wrapper = mounted()
    await flushPromises()

    await wrapper.get('[data-test="route-visit-mark"]').trigger('click')
    await flushPromises()

    expect(mocks.markRouteVisited).toHaveBeenCalledWith('7')
    expect(wrapper.emitted('changed')).toHaveLength(1)
    expect(wrapper.get('[data-test="route-visitor-name"]').text()).toBe('Сергей')
    expect(wrapper.find('[data-test="route-visit-mark"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="route-visit-cancel"]').exists()).toBe(true)
  })

  it('при проектном прохождении кнопки отметки нет', async () => {
    mocks.getRouteVisits.mockResolvedValue(
      visits({
        items: [
          {
            ...VISITOR,
            source: 'project',
            canCancel: false,
          },
        ],
        visitsTotal: 2,
        visitorsTotal: 1,
        viewerVisited: true,
        canMarkVisited: false,
      }),
    )

    const wrapper = mounted()
    await flushPromises()

    expect(wrapper.find('[data-test="route-visit-mark"]').exists()).toBe(false)
    expect(wrapper.get('[data-test="route-visit-project"]').text()).toContain('в походе')
    expect(wrapper.get('[data-test="route-visitor-source"]').text()).toContain('поход')
    expect(wrapper.get('[data-test="route-visits-totals"]').text()).toContain('2 прохождения')
  })

  it('свою ручную отметку можно снять', async () => {
    mocks.getRouteVisits
      .mockResolvedValueOnce(
        visits({
          items: [VISITOR],
          visitsTotal: 1,
          visitorsTotal: 1,
          viewerVisited: true,
          viewerManual: true,
          canMarkVisited: false,
        }),
      )
      .mockResolvedValueOnce(visits())
    mocks.cancelRouteVisited.mockResolvedValue({ ok: true })
    const wrapper = mounted()
    await flushPromises()

    await wrapper.get('[data-test="route-visit-cancel"]').trigger('click')
    await flushPromises()

    expect(mocks.cancelRouteVisited).toHaveBeenCalledWith('7')
    expect(wrapper.find('[data-test="route-visit-mark"]').exists()).toBe(true)
    expect(wrapper.emitted('changed')).toHaveLength(1)
  })
})

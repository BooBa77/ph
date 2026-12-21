import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import RouteRating from '@/components/routes/RouteRating.vue'

const mocks = vi.hoisted(() => ({
  setRouteVote: vi.fn(),
  clearRouteVote: vi.fn(),
}))

vi.mock('@/api/routes', () => ({
  setRouteVote: mocks.setRouteVote,
  clearRouteVote: mocks.clearRouteVote,
}))

function mounted(myVote: 1 | -1 | null = null, rating = 0) {
  return mount(RouteRating, {
    props: { routeId: '7', rating, myVote },
  })
}

describe('RouteRating', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('показывает рейтинг и ставит лайк', async () => {
    mocks.setRouteVote.mockResolvedValue({ rating: 1, myVote: 1 })
    const wrapper = mounted()

    expect(wrapper.get('[data-test="route-rating-value"]').text()).toBe('0')

    await wrapper.get('[data-test="route-vote-up"]').trigger('click')
    await flushPromises()

    expect(mocks.setRouteVote).toHaveBeenCalledWith('7', 1)
    expect(mocks.clearRouteVote).not.toHaveBeenCalled()
    expect(wrapper.emitted('updated')?.[0]).toEqual([{ rating: 1, myVote: 1 }])
  })

  it('повторный клик по своему голосу снимает его', async () => {
    mocks.clearRouteVote.mockResolvedValue({ rating: 0, myVote: null })
    const wrapper = mounted(1, 1)

    expect(wrapper.get('[data-test="route-vote-up"]').attributes('aria-pressed')).toBe('true')

    await wrapper.get('[data-test="route-vote-up"]').trigger('click')
    await flushPromises()

    expect(mocks.clearRouteVote).toHaveBeenCalledWith('7')
    expect(mocks.setRouteVote).not.toHaveBeenCalled()
    expect(wrapper.emitted('updated')?.[0]).toEqual([{ rating: 0, myVote: null }])
  })

  it('отправляет дизлайк', async () => {
    mocks.setRouteVote.mockResolvedValue({ rating: -1, myVote: -1 })
    const wrapper = mounted()

    await wrapper.get('[data-test="route-vote-down"]').trigger('click')
    await flushPromises()

    expect(mocks.setRouteVote).toHaveBeenCalledWith('7', -1)
  })

  it('ошибку сервера показывает рядом с рейтингом', async () => {
    mocks.setRouteVote.mockRejectedValue(new Error('сеть'))
    const wrapper = mounted()

    await wrapper.get('[data-test="route-vote-up"]').trigger('click')
    await flushPromises()

    expect(wrapper.get('[data-test="route-rating-error"]').text()).toContain('Не удалось')
    expect(wrapper.emitted('updated')).toBeUndefined()
  })
})

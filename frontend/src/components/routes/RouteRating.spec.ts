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

function mounted(
  myVote: 1 | -1 | null = null,
  options: {
    likes?: number
    dislikes?: number
    canVote?: boolean
  } = {},
) {
  return mount(RouteRating, {
    props: {
      routeId: '7',
      likes: options.likes ?? 0,
      dislikes: options.dislikes ?? 0,
      myVote,
      canVote: options.canVote ?? true,
    },
  })
}

describe('RouteRating', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('объясняет, что оценивается оформление, и показывает счётчики', () => {
    const wrapper = mounted(null, { likes: 3, dislikes: 1 })

    expect(wrapper.get('[data-test="route-rating-hint"]').text()).toContain(
      'треки, заполненные поля, описание',
    )
    expect(wrapper.get('[data-test="route-rating-likes"]').text()).toContain('3')
    expect(wrapper.get('[data-test="route-rating-dislikes"]').text()).toContain('1')
    expect(wrapper.find('[data-test="route-rating-author-note"]').exists()).toBe(false)
  })

  it('ставит лайк и отправляет обновлённые счётчики', async () => {
    mocks.setRouteVote.mockResolvedValue({
      rating: 1,
      likes: 1,
      dislikes: 0,
      myVote: 1,
      canVote: true,
    })
    const wrapper = mounted()

    await wrapper.get('[data-test="route-vote-up"]').trigger('click')
    await flushPromises()

    expect(mocks.setRouteVote).toHaveBeenCalledWith('7', 1)
    expect(mocks.clearRouteVote).not.toHaveBeenCalled()
    expect(wrapper.emitted('updated')?.[0]).toEqual([
      { rating: 1, likes: 1, dislikes: 0, myVote: 1, canVote: true },
    ])
  })

  it('выбранный голос виден залитой кнопкой и галочкой', () => {
    const wrapper = mounted(1, { likes: 1 })
    const up = wrapper.get('[data-test="route-vote-up"]')

    expect(up.attributes('aria-pressed')).toBe('true')
    expect(up.text()).toContain('✓')
    expect(up.classes()).toContain('bg-emerald-600')
  })

  it('повторный клик по своему голосу снимает его', async () => {
    mocks.clearRouteVote.mockResolvedValue({
      rating: 0,
      likes: 0,
      dislikes: 0,
      myVote: null,
      canVote: true,
    })
    const wrapper = mounted(1)

    await wrapper.get('[data-test="route-vote-up"]').trigger('click')
    await flushPromises()

    expect(mocks.clearRouteVote).toHaveBeenCalledWith('7')
    expect(mocks.setRouteVote).not.toHaveBeenCalled()
    expect(wrapper.emitted('updated')?.[0]).toEqual([
      { rating: 0, likes: 0, dislikes: 0, myVote: null, canVote: true },
    ])
  })

  it('отправляет дизлайк', async () => {
    mocks.setRouteVote.mockResolvedValue({
      rating: -1,
      likes: 0,
      dislikes: 1,
      myVote: -1,
      canVote: true,
    })
    const wrapper = mounted()

    await wrapper.get('[data-test="route-vote-down"]').trigger('click')
    await flushPromises()

    expect(mocks.setRouteVote).toHaveBeenCalledWith('7', -1)
  })

  it('автор не видит кнопок и читает объяснение', () => {
    const wrapper = mounted(null, { canVote: false })

    expect(wrapper.find('[data-test="route-vote-up"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="route-vote-down"]').exists()).toBe(false)
    expect(wrapper.get('[data-test="route-rating-author-note"]').text()).toContain(
      'ваш маршрут',
    )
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

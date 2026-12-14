import { createPinia, setActivePinia } from 'pinia'
import { flushPromises, mount } from '@vue/test-utils'
import { enableAutoUnmount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter, type Router } from 'vue-router'

import type { User } from '@/api/types'
import type { DishSearchItem, DishSearchResult } from '@/types/meals'
import { useAuthStore } from '@/stores/auth'
import UserMealsSearch from '@/views/profile/sections/UserMealsSearch.vue'

/**
 * Тесты поиска рецептов (14.12.2026).
 *
 * Проверяем фильтры и поведение карточки: по умолчанию четыре публикуемые
 * группы, у вегетарианца мясные блюда выключены, «Показать ещё» дозагружает
 * страницу, копия показывает тост и оставляет кнопку, дизлайк — переключатель
 * с числом. Сами правила («своих не показывать», «копий сколько угодно»)
 * живут на сервере; здесь — аргументы запросов и состояние экрана.
 */
vi.mock('@/api/meals', () => ({
  searchProducts: vi.fn(),
  searchDishes: vi.fn(),
  copyDish: vi.fn(),
  dislikeDish: vi.fn(),
  undislikeDish: vi.fn(),
}))

vi.mock('@/api/users', () => ({
  searchUsers: vi.fn(),
}))

import * as api from '@/api/meals'

const mocked = vi.mocked(api)

function makeUser(overrides: Partial<User> = {}): User {
  return {
    id: 'u1',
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
    ...overrides,
  }
}

function makeItem(overrides: Partial<DishSearchItem> = {}): DishSearchItem {
  return {
    id: 'd1',
    title: 'Суп с тушёнкой',
    note: 'варить 20 минут',
    groupId: 2,
    ingredients: [
      {
        id: 'i1',
        product: { id: 2, name: 'Тушёнка', unit: 'can', weightPerUnitGrams: 340, isMeat: true },
        amount: 2,
        grams: 680,
        isMeat: true,
      },
    ],
    totalGrams: 680,
    isPublished: true,
    publishedAt: '2026-12-01T08:00:00.000Z',
    rating: 3,
    isDownloaded: false,
    isDisliked: false,
    createdAt: '2026-12-01T08:00:00.000Z',
    author: { id: 'u-2', displayName: 'Анна', avatarUrl: null },
    ...overrides,
  }
}

function makeResult(overrides: Partial<DishSearchResult> = {}): DishSearchResult {
  return {
    dishes: [makeItem()],
    total: 1,
    limit: 20,
    offset: 0,
    ...overrides,
  }
}

function makeRouter(): Router {
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/profile/meals', name: 'profile-meals', component: { template: '<div />' } },
      {
        path: '/profile/meals/search',
        name: 'profile-meals-search',
        component: { template: '<div />' },
      },
      {
        path: '/people/:id/dishes',
        name: 'person-dishes',
        component: { template: '<div />' },
      },
    ],
  })
}

async function mountSearch(user: User = makeUser()): Promise<ReturnType<typeof mount>> {
  const router = makeRouter()
  await router.push('/profile/meals/search')
  await router.isReady()

  const pinia = createPinia()
  setActivePinia(pinia)
  useAuthStore().setAuth(user, 'token')

  const wrapper = mount(UserMealsSearch, {
    global: { plugins: [router, pinia] },
  })
  await flushPromises()

  return wrapper
}

describe('Поиск рецептов', () => {
  enableAutoUnmount(afterEach)

  beforeEach(() => {
    vi.clearAllMocks()

    mocked.searchDishes.mockResolvedValue(makeResult())
    mocked.copyDish.mockResolvedValue(makeItem({ id: 'copy-1' }))
    mocked.dislikeDish.mockResolvedValue({ rating: 2, isDisliked: true })
    mocked.undislikeDish.mockResolvedValue({ rating: 3, isDisliked: false })
  })

  it('по умолчанию ищет в четырёх публикуемых группах и предлагает мясное', async () => {
    await mountSearch()

    expect(mocked.searchDishes).toHaveBeenCalledWith({
      groups: ['porridge', 'soup', 'salad', 'drink'],
      meat: true,
      include: [],
      exclude: [],
      authors: [],
      q: '',
      sort: 'date',
      limit: 20,
      offset: 0,
    })
  })

  it('вегетарианцу мясные блюда по умолчанию не предлагаются', async () => {
    const wrapper = await mountSearch(makeUser({ isVegetarian: true }))

    expect(mocked.searchDishes).toHaveBeenCalledWith(
      expect.objectContaining({ meat: false }),
    )
    expect(wrapper.find('[data-test="meals-search-vegetarian"]').exists()).toBe(true)
    expect(
      (wrapper.get('[data-test="meals-search-meat"]').element as HTMLInputElement).checked,
    ).toBe(false)
  })

  it('показывает карточку с автором, составом, весом и описанием', async () => {
    const wrapper = await mountSearch()

    const card = wrapper.get('[data-test="dish-result"]')
    expect(card.get('[data-test="dish-result-title"]').text()).toBe('Суп с тушёнкой')
    expect(card.get('[data-test="dish-result-author"]').text()).toBe('Анна')
    expect(card.get('[data-test="dish-result-author"]').attributes('href')).toBe(
      '/people/u-2/dishes',
    )
    expect(card.get('[data-test="dish-result-ingredient"]').text()).toContain('Тушёнка')
    expect(card.get('[data-test="dish-result-ingredient"]').text()).toContain('680 г')
    expect(card.get('[data-test="dish-result-note"]').text()).toBe('варить 20 минут')
    expect(card.get('[data-test="dish-result-rating"]').text()).toContain('3')
  })

  it('снятая группа уходит из запроса', async () => {
    const wrapper = await mountSearch()

    await wrapper.get('[data-test="meals-search-group-porridge"]').setValue(false)
    await flushPromises()

    expect(mocked.searchDishes).toHaveBeenLastCalledWith(
      expect.objectContaining({ groups: ['soup', 'salad', 'drink'] }),
    )
  })

  it('последнюю группу снять нельзя: фильтр не должен стать пустым', async () => {
    const wrapper = await mountSearch()

    for (const code of ['soup', 'salad', 'drink']) {
      await wrapper.get(`[data-test="meals-search-group-${code}"]`).setValue(false)
      await flushPromises()
    }

    const last = wrapper.get('[data-test="meals-search-group-porridge"]')
    await last.setValue(false)
    await flushPromises()

    expect((last.element as HTMLInputElement).checked).toBe(true)
    expect(mocked.searchDishes).toHaveBeenLastCalledWith(
      expect.objectContaining({ groups: ['porridge'] }),
    )
  })

  it('сортировка по популярности уходит в запрос', async () => {
    const wrapper = await mountSearch()

    await wrapper.get('[data-test="meals-search-sort"]').setValue('popular')
    await flushPromises()

    expect(mocked.searchDishes).toHaveBeenLastCalledWith(
      expect.objectContaining({ sort: 'popular' }),
    )
  })

  it('название ищется подстрокой по Enter', async () => {
    const wrapper = await mountSearch()

    const input = wrapper.get('[data-test="meals-search-title"]')
    await input.setValue('тушён')
    await input.trigger('keydown.enter')
    await flushPromises()

    expect(mocked.searchDishes).toHaveBeenLastCalledWith(
      expect.objectContaining({ q: 'тушён' }),
    )
  })

  it('«Показать ещё» дозагружает следующую страницу', async () => {
    mocked.searchDishes.mockResolvedValueOnce(makeResult({ total: 2 }))
    mocked.searchDishes.mockResolvedValueOnce(
      makeResult({ dishes: [makeItem({ id: 'd2', title: 'Второй' })], total: 2, offset: 1 }),
    )

    const wrapper = await mountSearch()
    await wrapper.get('[data-test="meals-search-more"]').trigger('click')
    await flushPromises()

    expect(mocked.searchDishes).toHaveBeenLastCalledWith(
      expect.objectContaining({ offset: 1, limit: 20 }),
    )
    expect(wrapper.findAll('[data-test="dish-result"]')).toHaveLength(2)
  })

  it('«Взять рецепт себе» показывает «Скопировано», кнопка остаётся', async () => {
    const wrapper = await mountSearch()

    await wrapper.get('[data-test="dish-result-copy"]').trigger('click')
    await flushPromises()

    expect(mocked.copyDish).toHaveBeenCalledWith('d1')
    expect(wrapper.get('[data-test="meals-search-toast"]').text()).toBe('Скопировано')
    expect(wrapper.find('[data-test="dish-result-copy"]').exists()).toBe(true)
  })

  it('дизлайк переключается и обновляет число', async () => {
    const wrapper = await mountSearch()

    const dislike = wrapper.get('[data-test="dish-result-dislike"]')
    expect(dislike.text()).toContain('3')

    await dislike.trigger('click')
    await flushPromises()

    expect(mocked.dislikeDish).toHaveBeenCalledWith('d1')
    expect(wrapper.get('[data-test="dish-result-dislike"]').text()).toContain('2')
    expect(wrapper.get('[data-test="dish-result-dislike"]').attributes('aria-pressed')).toBe(
      'true',
    )
  })

  it('пустая выдача объясняется словами и советом расширить фильтры', async () => {
    mocked.searchDishes.mockResolvedValue(makeResult({ dishes: [], total: 0 }))

    const wrapper = await mountSearch()

    expect(wrapper.get('[data-test="meals-search-empty"]').text()).toContain('рецептов нет')
    expect(wrapper.find('[data-test="meals-search-more"]').exists()).toBe(false)
  })
})

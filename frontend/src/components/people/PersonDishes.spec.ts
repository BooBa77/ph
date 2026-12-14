import { flushPromises, mount } from '@vue/test-utils'
import { enableAutoUnmount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'

import { ApiError } from '@/api/errors'
import type { Dish, UserDishBook, UserDishGroup } from '@/types/meals'
import PersonDishes from '@/components/people/PersonDishes.vue'

/**
 * Тесты «Кулинарной книги» в чужом профиле (14.12.2026).
 *
 * Заказчик: у человека с опубликованными рецептами появляется раздел;
 * показываем только непустые системные группы и только опубликованное.
 * Карточка — та же, что в поиске, но без автора и дизлайка: автора называет
 * заголовок страницы. «Взять рецепт себе» работает и здесь.
 */
vi.mock('@/api/meals', () => ({
  listUserDishes: vi.fn(),
  copyDish: vi.fn(),
}))

import * as api from '@/api/meals'

const mocked = vi.mocked(api)

function makeDish(overrides: Partial<Dish> = {}): Dish {
  return {
    id: 'd1',
    title: 'Гречневая каша',
    note: 'варить 15 минут',
    groupId: 1,
    ingredients: [
      {
        id: 'i1',
        product: { id: 1, name: 'Гречка', unit: 'g', weightPerUnitGrams: 1, isMeat: false },
        amount: 200,
        grams: 200,
        isMeat: false,
      },
    ],
    totalGrams: 200,
    isPublished: true,
    publishedAt: '2026-12-10T08:00:00.000Z',
    rating: 5,
    isDownloaded: false,
    isDisliked: false,
    createdAt: '2026-12-10T08:00:00.000Z',
    ...overrides,
  }
}

function makeGroup(overrides: Partial<UserDishGroup> = {}): UserDishGroup {
  return {
    id: 1,
    name: 'Каши',
    templateCode: 'porridge',
    dishes: [makeDish()],
    ...overrides,
  }
}

function makeBook(groups: UserDishGroup[] = [makeGroup()]): UserDishBook {
  return { groups }
}

async function mountPersonDishes(book?: UserDishBook) {
  if (book) mocked.listUserDishes.mockResolvedValue(book)

  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      {
        path: '/people/:id/dishes',
        name: 'person-dishes',
        component: { template: '<div />' },
      },
    ],
  })
  await router.push('/people/u-1/dishes')
  await router.isReady()

  const wrapper = mount(PersonDishes, {
    props: { personId: 'u-1' },
    global: { plugins: [router] },
  })
  await flushPromises()

  return wrapper
}

describe('PersonDishes', () => {
  enableAutoUnmount(afterEach)

  beforeEach(() => {
    vi.clearAllMocks()
    mocked.listUserDishes.mockResolvedValue(makeBook())
    mocked.copyDish.mockResolvedValue(makeDish({ id: 'copy-1' }))
  })

  it('грузит книгу человека и показывает только непустые группы', async () => {
    const wrapper = await mountPersonDishes(
      makeBook([
        makeGroup({ id: 1, name: 'Каши', templateCode: 'porridge', dishes: [makeDish()] }),
        makeGroup({ id: 2, name: 'Супы', templateCode: 'soup', dishes: [] }),
        makeGroup({
          id: 4,
          name: 'Напитки',
          templateCode: 'drink',
          dishes: [makeDish({ id: 'd2', title: 'Компот' })],
        }),
      ]),
    )

    expect(mocked.listUserDishes).toHaveBeenCalledWith('u-1')

    const titles = wrapper
      .findAll('[data-test="person-dishes-group-title"]')
      .map((row) => row.text().replace(/\s+\d+$/, '').trim())
    expect(titles).toEqual(['Каши', 'Напитки'])
  })

  it('карточка показывает состав, вес, описание и рейтинг', async () => {
    const wrapper = await mountPersonDishes()

    const card = wrapper.get('[data-test="dish-result"]')
    expect(card.get('[data-test="dish-result-title"]').text()).toBe('Гречневая каша')
    expect(card.get('[data-test="dish-result-ingredient"]').text()).toContain('Гречка')
    expect(card.get('[data-test="dish-result-weight"]').text()).toBe('200 г')
    expect(card.get('[data-test="dish-result-note"]').text()).toBe('варить 15 минут')
    expect(card.get('[data-test="dish-result-rating"]').text()).toContain('5')
    // Автора и дизлайка в чужой книге нет: автор — заголовок страницы.
    expect(card.find('[data-test="dish-result-author"]').exists()).toBe(false)
    expect(card.find('[data-test="dish-result-dislike"]').exists()).toBe(false)
  })

  it('«Взять рецепт себе» копирует и показывает тост', async () => {
    const wrapper = await mountPersonDishes()

    await wrapper.get('[data-test="dish-result-copy"]').trigger('click')
    await flushPromises()

    expect(mocked.copyDish).toHaveBeenCalledWith('d1')
    expect(wrapper.get('[data-test="person-dishes-toast"]').text()).toBe('Скопировано')
  })

  it('пустая книга объясняется словами', async () => {
    const wrapper = await mountPersonDishes(makeBook([]))

    expect(wrapper.get('[data-test="person-dishes-empty"]').text()).toContain(
      'Опубликованных рецептов пока нет',
    )
  })

  it('ошибка загрузки не оставляет пустое место', async () => {
    mocked.listUserDishes.mockRejectedValue(new ApiError(500, 'Сервер недоступен', null))

    const wrapper = await mountPersonDishes()

    expect(wrapper.get('[data-test="person-dishes-error"]').text()).toContain(
      'Сервер недоступен',
    )
  })
})

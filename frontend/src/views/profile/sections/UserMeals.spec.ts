import { flushPromises, mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter, type Router } from 'vue-router'

import { ApiError } from '@/api/errors'
import type { Dish, DishBook, DishGroup, DishIngredient, Product } from '@/types/meals'
import UserMeals from '@/views/profile/sections/UserMeals.vue'

/**
 * Тесты «Кулинарной книги» (14.12.2026).
 *
 * Проверяем то, что изменилось с появлением групп: секции в фиксированном
 * порядке, «Добавить рецепт» в каждой группе, публикация только в
 * общеизвестной группе и перечитывание книги после переноса (сервер снимает
 * публикацию сам). Состав и вес — как раньше: из строк складывается вес,
 * а повторный продукт и мясной флаг уходят в запрос.
 *
 * API подменён: проверяем аргументы и состояние экрана, а не сеть.
 */
vi.mock('@/api/meals', () => ({
  searchProducts: vi.fn(),
  fetchDishBook: vi.fn(),
  listDishes: vi.fn(),
  createDish: vi.fn(),
  updateDish: vi.fn(),
  deleteDish: vi.fn(),
  fetchDishGroups: vi.fn(),
  createDishGroup: vi.fn(),
  updateDishGroup: vi.fn(),
  deleteDishGroup: vi.fn(),
  moveDishGroup: vi.fn(),
  addIngredient: vi.fn(),
  updateIngredient: vi.fn(),
  deleteIngredient: vi.fn(),
}))

import * as api from '@/api/meals'

const mocked = vi.mocked(api)

const KRUPA: Product = {
  id: 1,
  name: 'Гречка',
  unit: 'g',
  weightPerUnitGrams: 1,
  isMeat: false,
}
const TUSHONKA: Product = {
  id: 2,
  name: 'Тушёнка',
  unit: 'can',
  weightPerUnitGrams: 340,
  isMeat: true,
}

function makeGroup(overrides: Partial<DishGroup> = {}): DishGroup {
  return {
    id: 1,
    name: 'Каши',
    isSystem: true,
    templateCode: 'porridge',
    sortOrder: 0,
    dishCount: 0,
    ...overrides,
  }
}

function makeGroups(): DishGroup[] {
  return [
    makeGroup(),
    makeGroup({ id: 2, name: 'Супы', templateCode: 'soup', sortOrder: 1 }),
    makeGroup({ id: 3, name: 'Салаты', templateCode: 'salad', sortOrder: 2 }),
    makeGroup({ id: 4, name: 'Напитки', templateCode: 'drink', sortOrder: 3 }),
    makeGroup({
      id: 6,
      name: 'Десерты',
      isSystem: false,
      templateCode: null,
      sortOrder: 4,
    }),
    makeGroup({
      id: 5,
      name: 'Прочее',
      templateCode: 'other',
      sortOrder: 1_000_000,
    }),
  ]
}

function makeIngredient(overrides: Partial<DishIngredient> = {}): DishIngredient {
  return {
    id: 'ing-1',
    product: KRUPA,
    amount: 200,
    grams: 200,
    isMeat: false,
    ...overrides,
  }
}

function makeDish(overrides: Partial<Dish> = {}): Dish {
  return {
    id: 'dish-1',
    title: 'Каша с тушёнкой',
    note: null,
    groupId: 1,
    ingredients: [makeIngredient()],
    totalGrams: 200,
    isPublished: true,
    publishedAt: '2026-12-14T08:00:00.000Z',
    rating: 3,
    isDownloaded: false,
    isDisliked: false,
    createdAt: '2026-10-21T08:00:00.000Z',
    ...overrides,
  }
}

function makeBook(dishes: Dish[], groups: DishGroup[] = makeGroups()): DishBook {
  return {
    dishes,
    groups: groups.map((group) => ({
      ...group,
      dishCount: dishes.filter((dish) => dish.groupId === group.id).length,
    })),
    defaultGroupId: 5,
  }
}

async function mountSection(book: DishBook = makeBook([makeDish()])) {
  mocked.fetchDishBook.mockResolvedValue(book)

  const router = makeRouter()
  await router.push('/profile/meals')
  await router.isReady()

  const wrapper = mount(UserMeals, { global: { plugins: [router] } })
  await flushPromises()

  return { wrapper, router }
}

function makeRouter(): Router {
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      {
        path: '/profile/meals',
        name: 'profile-meals',
        component: { template: '<div />' },
      },
      {
        path: '/profile/meals/search',
        name: 'profile-meals-search',
        component: { template: '<div />' },
      },
    ],
  })
}

async function openGrouping(wrapper: VueWrapper) {
  await wrapper.get('[data-test="open-dish-grouping"]').trigger('click')
  await flushPromises()
}

describe('UserMeals', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    // Свёрнутость книги живёт в localStorage — между тестами её сбрасываем.
    window.localStorage.clear()

    mocked.createDish.mockResolvedValue(
      makeDish({
        id: 'dish-new',
        title: 'Овсянка',
        groupId: 2,
        ingredients: [],
        totalGrams: 0,
      }),
    )
    mocked.updateDish.mockResolvedValue(makeDish({ title: 'Новое имя' }))
    mocked.deleteDish.mockResolvedValue(undefined)
    mocked.searchProducts.mockResolvedValue([TUSHONKA])
    mocked.addIngredient.mockResolvedValue(
      makeIngredient({ id: 'ing-2', product: TUSHONKA, amount: 2, grams: 680 }),
    )
    mocked.updateIngredient.mockResolvedValue(makeIngredient({ amount: 400, grams: 400 }))
    mocked.deleteIngredient.mockResolvedValue(undefined)
    mocked.createDishGroup.mockResolvedValue({
      groups: [...makeGroups(), makeGroup({ id: 7, name: 'Десерты 2', isSystem: false, templateCode: null, sortOrder: 5 })],
      defaultGroupId: 5,
    })
    mocked.updateDishGroup.mockResolvedValue({ groups: makeGroups(), defaultGroupId: 5 })
    mocked.deleteDishGroup.mockResolvedValue(undefined)
    mocked.moveDishGroup.mockResolvedValue({ groups: makeGroups(), defaultGroupId: 5 })
    mocked.fetchDishGroups.mockResolvedValue({ groups: makeGroups(), defaultGroupId: 5 })
  })

  it('показывает секции в фиксированном порядке: системные, личные, «Прочее»', async () => {
    const { wrapper } = await mountSection()

    const titles = wrapper
      .findAll('[data-test="dish-section-title"]')
      .map((row) => row.text().replace(/\d+$/, '').trim())

    expect(titles).toEqual(['Каши', 'Супы', 'Салаты', 'Напитки', 'Десерты', 'Прочее'])
  })

  it('показывает рецепт в его группе, состав и вес', async () => {
    const { wrapper } = await mountSection()

    const porridge = wrapper.get('[data-test="dish-section-porridge"]')
    expect((porridge.get('[data-test="dish-title"]').element as HTMLInputElement).value).toBe(
      'Каша с тушёнкой',
    )
    expect(porridge.get('[data-test="ingredient-name"]').text()).toContain('Гречка')
    expect(porridge.get('[data-test="dish-weight"]').text()).toBe('200 г')
  })

  it('группа сворачивается и помнит это в localStorage', async () => {
    const { wrapper } = await mountSection()

    const section = wrapper.get('[data-test="dish-section-porridge"]')
    expect((section.element as HTMLDetailsElement).open).toBe(true)

    ;(section.element as HTMLDetailsElement).open = false
    await section.trigger('toggle')

    expect(
      JSON.parse(window.localStorage.getItem('ph.dishBook.open') ?? '{}'),
    ).toMatchObject({ 'group:1': false })
  })

  it('рецепт сворачивается: в шапке только название, состояние — в localStorage', async () => {
    const { wrapper } = await mountSection()

    const card = wrapper.get('[data-test="dish-card"]')
    expect((card.element as HTMLDetailsElement).open).toBe(true)
    expect((card.get('[data-test="dish-title"]').element as HTMLInputElement).value).toBe(
      'Каша с тушёнкой',
    )
    // Название одно на всю карточку: второго поля в теле нет.
    expect(card.findAll('[data-test="dish-title"]')).toHaveLength(1)

    ;(card.element as HTMLDetailsElement).open = false
    await card.trigger('toggle')

    expect(card.get('[data-test="dish-card-title"]').text()).toBe('Каша с тушёнкой')
    expect(
      JSON.parse(window.localStorage.getItem('ph.dishBook.open') ?? '{}'),
    ).toMatchObject({ 'dish:dish-1': false })
  })

  it('свёрнутость не сбрасывается при перечитывании книги', async () => {
    const { wrapper } = await mountSection()

    const card = wrapper.get('[data-test="dish-card"]')
    ;(card.element as HTMLDetailsElement).open = false
    await card.trigger('toggle')

    // Перенос в личную группу перечитывает книгу целиком (`load(true)`).
    mocked.updateDish.mockResolvedValue(
      makeDish({ groupId: 6, isPublished: false, publishedAt: null }),
    )
    mocked.fetchDishBook.mockResolvedValue(
      makeBook([makeDish({ groupId: 6, isPublished: false, publishedAt: null })]),
    )

    const select = wrapper.get('[data-test="dish-group"]')
    await select.setValue('6')
    await select.trigger('change')
    await flushPromises()

    const moved = wrapper.get('[data-test="dish-section-6"] [data-test="dish-card"]')
    expect((moved.element as HTMLDetailsElement).open).toBe(false)
  })

  it('«Добавить рецепт» в свёрнутой группе раскрывает её', async () => {
    const { wrapper } = await mountSection()

    const section = wrapper.get('[data-test="dish-section-porridge"]')
    ;(section.element as HTMLDetailsElement).open = false
    await section.trigger('toggle')

    await section.get('[data-test="add-dish"]').trigger('click')
    await flushPromises()

    expect((section.element as HTMLDetailsElement).open).toBe(true)
    expect(wrapper.find('[data-test="new-dish-title"]').exists()).toBe(true)
  })

  it('пустая книга приглашает завести рецепт, но секции остаются', async () => {
    const { wrapper } = await mountSection(makeBook([]))

    expect(wrapper.find('[data-test="meals-empty"]').exists()).toBe(true)
    expect(wrapper.findAll('[data-test="dish-section-title"]')).toHaveLength(6)
  })

  it('«Добавить рецепт» создаёт блюдо в своей группе', async () => {
    const { wrapper } = await mountSection(makeBook([]))

    await wrapper
      .get('[data-test="dish-section-soup"] [data-test="add-dish"]')
      .trigger('click')

    const form = wrapper.get('[data-test="dish-section-soup"]')
    await form.get('[data-test="new-dish-title"]').setValue('Овсянка')
    await form.get('form').trigger('submit')
    await flushPromises()

    expect(mocked.createDish).toHaveBeenCalledWith({ title: 'Овсянка', groupId: 2 })
    expect(
      (
        wrapper.get(
          '[data-test="dish-section-soup"] [data-test="dish-title"]',
        ).element as HTMLInputElement
      ).value,
    ).toBe('Овсянка')
  })

  it('переименование и заметка сохраняются на месте', async () => {
    const { wrapper } = await mountSection()

    const title = wrapper.get('[data-test="dish-title"]')
    await title.setValue('Каша по-новому')
    await title.trigger('change')
    await flushPromises()

    expect(mocked.updateDish).toHaveBeenCalledWith('dish-1', { title: 'Каша по-новому' })

    const note = wrapper.get('[data-test="dish-note"]')
    await note.setValue('солить в конце')
    await note.trigger('change')
    await flushPromises()

    expect(mocked.updateDish).toHaveBeenCalledWith('dish-1', { note: 'солить в конце' })
  })

  it('пустое название не сохраняется и возвращает прежнее', async () => {
    const { wrapper } = await mountSection()

    const title = wrapper.get('[data-test="dish-title"]')
    await title.setValue('   ')
    await title.trigger('change')
    await flushPromises()

    expect(mocked.updateDish).not.toHaveBeenCalled()
    expect((title.element as HTMLInputElement).value).toBe('Каша с тушёнкой')
  })

  it('публикация доступна в общеизвестной группе', async () => {
    const { wrapper } = await mountSection()

    const publish = wrapper.get('[data-test="dish-publish"]')
    expect((publish.element as HTMLInputElement).disabled).toBe(false)
    expect(wrapper.find('[data-test="dish-publish-hint"]').exists()).toBe(false)

    await publish.setValue(false)
    await flushPromises()

    expect(mocked.updateDish).toHaveBeenCalledWith('dish-1', { isPublished: false })
  })

  it('в личной группе чекбокс публикации выключен и есть точная подсказка', async () => {
    const dish = makeDish({ groupId: 6, isPublished: false, publishedAt: null })
    const { wrapper } = await mountSection(makeBook([dish]))

    const publish = wrapper.get('[data-test="dish-publish"]')
    expect((publish.element as HTMLInputElement).disabled).toBe(true)
    expect(wrapper.get('[data-test="dish-publish-hint"]').text()).toBe(
      'Для публикации рецепта отнесите его к общеизвестной группе (Каши, Супы, Салаты или Напитки)',
    )
  })

  it('перенос в личную группу перечитывает блюдо: сервер снимает публикацию', async () => {
    const { wrapper } = await mountSection()

    mocked.updateDish.mockResolvedValue(
      makeDish({ groupId: 6, isPublished: false, publishedAt: null }),
    )
    mocked.fetchDishBook.mockResolvedValue(
      makeBook([makeDish({ groupId: 6, isPublished: false, publishedAt: null })]),
    )

    const select = wrapper.get('[data-test="dish-group"]')
    await select.setValue('6')
    await select.trigger('change')
    await flushPromises()

    expect(mocked.updateDish).toHaveBeenCalledWith('dish-1', { groupId: 6 })
    // Книга перечитана, рецепт стоит в «Десертах», публикация снята.
    expect(mocked.fetchDishBook).toHaveBeenCalledTimes(2)
    const desserts = wrapper.get('[data-test="dish-section-6"]')
    expect((desserts.get('[data-test="dish-publish"]').element as HTMLInputElement).checked).toBe(
      false,
    )
    expect((desserts.get('[data-test="dish-publish"]').element as HTMLInputElement).disabled).toBe(
      true,
    )
  })

  it('продукт добавляется через подсказку справочника, вес пересчитывается', async () => {
    const { wrapper } = await mountSection()

    const picker = wrapper.get('[data-test="product-search"]')
    await picker.setValue('туш')
    await vi.waitFor(() => {
      expect(wrapper.find('[data-test="product-option"]').exists()).toBe(true)
    })
    await wrapper.get('[data-test="product-option"]').trigger('click')

    expect(wrapper.get('[data-test="chosen-product"]').text()).toContain('Тушёнка')

    await wrapper.get('[data-test="ingredient-amount-input"]').setValue('2')
    await wrapper.get('[data-test="dish-card"] form').trigger('submit')
    await flushPromises()

    expect(mocked.addIngredient).toHaveBeenCalledWith('dish-1', 2, 2)
    // 200 г крупы + 680 г тушёнки.
    expect(wrapper.get('[data-test="dish-weight"]').text()).toBe('880 г')
  })

  it('мясность берётся у продукта, а не у строки рецепта', async () => {
    const { wrapper } = await mountSection()
    mocked.addIngredient.mockResolvedValue(
      makeIngredient({ id: 'ing-2', product: TUSHONKA, amount: 2, grams: 680, isMeat: true }),
    )

    const picker = wrapper.get('[data-test="product-search"]')
    await picker.setValue('туш')
    await vi.waitFor(() => {
      expect(wrapper.find('[data-test="product-option"]').exists()).toBe(true)
    })
    await wrapper.get('[data-test="product-option"]').trigger('click')

    // Чекбокса «мясное» в форме больше нет: флаг приходит с продуктом.
    expect(wrapper.find('[data-test="ingredient-meat-input"]').exists()).toBe(false)
    expect(wrapper.get('[data-test="chosen-product"]').text()).toContain('мясное')

    await wrapper.get('[data-test="ingredient-amount-input"]').setValue('2')
    await wrapper.get('[data-test="dish-card"] form').trigger('submit')
    await flushPromises()

    expect(mocked.addIngredient).toHaveBeenCalledWith('dish-1', 2, 2)
    expect(wrapper.findAll('[data-test="ingredient-meat"]')).toHaveLength(1)
  })

  it('количество в составе правится на месте, вес пересчитывается', async () => {
    const { wrapper } = await mountSection()

    const amount = wrapper.get('[data-test="ingredient-amount"]')
    await amount.setValue('400')
    await amount.trigger('change')
    await flushPromises()

    expect(mocked.updateIngredient).toHaveBeenCalledWith('ing-1', 400)
    expect(wrapper.get('[data-test="dish-weight"]').text()).toBe('400 г')
  })

  it('мясной галочки у строки состава нет, мясность помечается по продукту', async () => {
    const dish = makeDish({
      ingredients: [
        makeIngredient({
          product: TUSHONKA,
          amount: 2,
          grams: 680,
          isMeat: true,
        }),
      ],
      totalGrams: 680,
    })
    const { wrapper } = await mountSection(makeBook([dish]))

    expect(wrapper.find('[data-test="ingredient-meat-input"]').exists()).toBe(false)
    expect(wrapper.get('[data-test="ingredient-meat"]').text()).toBe('мясное')
    // Для банки вес в граммах остаётся второй величиной.
    expect(wrapper.get('[data-test="ingredient-grams"]').text()).toBe('680 г')
  })

  it('для граммов вес строки не дублируется: 120 г один раз', async () => {
    const dish = makeDish({
      ingredients: [makeIngredient({ amount: 120, grams: 120 })],
      totalGrams: 120,
    })
    const { wrapper } = await mountSection(makeBook([dish]))

    expect(wrapper.find('[data-test="ingredient-grams"]').exists()).toBe(false)
    expect(wrapper.get('[data-test="ingredient-amount"]').element).toHaveProperty('value', '120')
  })

  it('мусор в количестве не отправляется, значение возвращается', async () => {
    const { wrapper } = await mountSection()

    const amount = wrapper.get('[data-test="ingredient-amount"]')
    await amount.setValue('0')
    await amount.trigger('change')
    await flushPromises()

    expect(mocked.updateIngredient).not.toHaveBeenCalled()
    expect((amount.element as HTMLInputElement).value).toBe('200')
  })

  it('продукт убирается из состава, вес пересчитывается', async () => {
    const { wrapper } = await mountSection()

    await wrapper.get('[data-test="ingredient-delete"]').trigger('click')
    await flushPromises()

    expect(mocked.deleteIngredient).toHaveBeenCalledWith('ing-1')
    expect(wrapper.get('[data-test="dish-weight"]').text()).toBe('0 г')
  })

  it('удаление рецепта требует подтверждения', async () => {
    const { wrapper } = await mountSection()

    await wrapper.get('[data-test="dish-delete"]').trigger('click')
    expect(wrapper.find('[data-test="dish-delete-confirm"]').exists()).toBe(true)

    await wrapper.get('[data-test="dish-delete-cancel"]').trigger('click')
    expect(mocked.deleteDish).not.toHaveBeenCalled()

    await wrapper.get('[data-test="dish-delete"]').trigger('click')
    await wrapper.get('[data-test="dish-delete-confirm"]').trigger('click')
    await flushPromises()

    expect(mocked.deleteDish).toHaveBeenCalledWith('dish-1')
    expect(wrapper.find('[data-test="dish-title"]').exists()).toBe(false)
  })

  it('модалка групп: системные не редактируются, личная создаётся', async () => {
    const { wrapper } = await mountSection()

    await openGrouping(wrapper)

    const dialog = wrapper.get('[data-test="dish-grouping-dialog"]')
    const systemInputs = dialog.findAll('[data-test="dish-grouping-name"]')
    expect((systemInputs[0]!.element as HTMLInputElement).disabled).toBe(true)
    expect(dialog.text()).toContain('системная')

    await dialog.get('[data-test="dish-grouping-new-name"]').setValue('Десерты 2')
    await dialog.get('form').trigger('submit')
    await flushPromises()

    expect(mocked.createDishGroup).toHaveBeenCalledWith('Десерты 2')
    // После ответа модалка берёт список сервера и книга перечитывается.
    expect(mocked.fetchDishBook).toHaveBeenCalledTimes(2)
  })

  it('ошибку сервера показывает словами бэкенда', async () => {
    const { wrapper } = await mountSection(makeBook([]))
    mocked.createDish.mockRejectedValue(new ApiError(400, 'У блюда должно быть название', null))

    await wrapper
      .get('[data-test="dish-section-porridge"] [data-test="add-dish"]')
      .trigger('click')
    await wrapper.get('[data-test="new-dish-title"]').setValue('Овсянка')
    await wrapper.get('[data-test="dish-section-porridge"] form').trigger('submit')
    await flushPromises()

    expect(wrapper.get('[data-test="meals-error"]').text()).toContain(
      'У блюда должно быть название',
    )
  })
})

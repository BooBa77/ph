import { flushPromises, mount } from '@vue/test-utils'
import { enableAutoUnmount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ApiError } from '@/api/errors'
import type { AdminProduct } from '@/types/meals'
import AdminProducts from '@/views/admin/AdminProducts.vue'

/**
 * Тесты админки продуктов (14.12.2026).
 *
 * Заказчик: список, поиск, создание, правка названия/веса/единицы, архив.
 * Удаления нет — на продукт ссылаются рецепты. Единицу продукта, который
 * уже стоит в рецептах, менять нельзя (`isUsed`): поле выключено и рядом
 * подсказка. Права проверяет бэкенд; здесь — аргументы запросов и состояние.
 */
vi.mock('@/api/products', () => ({
  listAdminProducts: vi.fn(),
  createAdminProduct: vi.fn(),
  updateAdminProduct: vi.fn(),
}))

import * as api from '@/api/products'

const mocked = vi.mocked(api)

function makeProduct(overrides: Partial<AdminProduct> = {}): AdminProduct {
  return {
    id: 1,
    name: 'Гречка',
    unit: 'g',
    weightPerUnitGrams: 1,
    isMeat: false,
    category: 'grain',
    isActive: true,
    isUsed: false,
    ...overrides,
  }
}

async function mountAdmin(products?: AdminProduct[]) {
  if (products) mocked.listAdminProducts.mockResolvedValue(products)

  const wrapper = mount(AdminProducts)
  await flushPromises()

  return wrapper
}

describe('AdminProducts', () => {
  enableAutoUnmount(afterEach)

  beforeEach(() => {
    vi.clearAllMocks()
    // Свёрнутость секций — в localStorage, между тестами сбрасываем.
    window.localStorage.clear()
    mocked.listAdminProducts.mockResolvedValue([makeProduct()])
    mocked.createAdminProduct.mockResolvedValue(makeProduct({ id: 2, name: 'Майонез' }))
    mocked.updateAdminProduct.mockImplementation(async (id, patch) =>
      makeProduct({ id, ...patch }),
    )
  })

  it('показывает название, единицу, вес и признаки архива', async () => {
    const wrapper = await mountAdmin([
      makeProduct(),
      makeProduct({ id: 2, name: 'Старый продукт', isActive: false, isUsed: true }),
    ])

    expect(mocked.listAdminProducts).toHaveBeenCalledWith('')
    const rows = wrapper.findAll('[data-test="product-row"]')
    expect(rows).toHaveLength(2)
    expect(rows[0]!.get('[data-test="product-unit"]').element).toHaveProperty('value', 'g')
    expect(rows[0]!.get('[data-test="product-weight"]').element).toHaveProperty(
      'value',
      '1',
    )
    expect(rows[1]!.find('[data-test="product-archived"]').exists()).toBe(true)
    expect(rows[1]!.find('[data-test="product-used"]').exists()).toBe(true)
  })

  it('у используемого продукта единица выключена и есть подсказка', async () => {
    const wrapper = await mountAdmin([makeProduct({ isUsed: true })])

    const unit = wrapper.get('[data-test="product-unit"]')
    expect((unit.element as HTMLSelectElement).disabled).toBe(true)
    expect(wrapper.get('[data-test="product-unit-hint"]').text()).toContain(
      'Единицу менять нельзя',
    )
    // Вес по-прежнему правится: блокируется именно единица.
    expect(
      (wrapper.get('[data-test="product-weight"]').element as HTMLInputElement).disabled,
    ).toBe(false)
  })

  it('название и вес правятся на месте', async () => {
    const wrapper = await mountAdmin()

    const name = wrapper.get('[data-test="product-name"]')
    await name.setValue('Гречка ядрица')
    await name.trigger('change')
    await flushPromises()
    expect(mocked.updateAdminProduct).toHaveBeenCalledWith(1, { name: 'Гречка ядрица' })

    const weight = wrapper.get('[data-test="product-weight"]')
    await weight.setValue('500')
    await weight.trigger('change')
    await flushPromises()
    expect(mocked.updateAdminProduct).toHaveBeenCalledWith(1, { weightPerUnitGrams: 500 })
  })

  it('единица правится у неиспользуемого продукта', async () => {
    const wrapper = await mountAdmin()

    const unit = wrapper.get('[data-test="product-unit"]')
    await unit.setValue('can')
    await flushPromises()

    expect(mocked.updateAdminProduct).toHaveBeenCalledWith(1, { unit: 'can' })
  })

  it('пустое название не сохраняется и возвращает прежнее', async () => {
    const wrapper = await mountAdmin()

    const name = wrapper.get('[data-test="product-name"]')
    await name.setValue('   ')
    await name.trigger('change')
    await flushPromises()

    expect(mocked.updateAdminProduct).not.toHaveBeenCalled()
    expect((name.element as HTMLInputElement).value).toBe('Гречка')
  })

  it('архив и возврат — одна кнопка с переключением', async () => {
    const wrapper = await mountAdmin()

    await wrapper.get('[data-test="product-archive"]').trigger('click')
    await flushPromises()
    expect(mocked.updateAdminProduct).toHaveBeenCalledWith(1, { isActive: false })

    mocked.updateAdminProduct.mockResolvedValue(makeProduct({ isActive: false }))
    mocked.listAdminProducts.mockResolvedValue([makeProduct({ isActive: false })])
    const archived = await mountAdmin([makeProduct({ isActive: false })])
    await archived.get('[data-test="product-restore"]').trigger('click')
    await flushPromises()
    expect(mocked.updateAdminProduct).toHaveBeenCalledWith(1, { isActive: true })
  })

  it('создаёт продукт с названием, категорией, единицей, весом и мясностью', async () => {
    const wrapper = await mountAdmin([])

    await wrapper.get('[data-test="new-product-name"]').setValue('Майонез')
    await wrapper.get('[data-test="new-product-category"]').setValue('dairy')
    await wrapper.get('[data-test="new-product-unit"]').setValue('pack')
    await wrapper.get('[data-test="new-product-weight"]').setValue('200')
    await wrapper.get('[data-test="new-product-meat"]').setValue(true)
    await wrapper.get('[data-test="new-product-form"]').trigger('submit')
    await flushPromises()

    expect(mocked.createAdminProduct).toHaveBeenCalledWith({
      name: 'Майонез',
      unit: 'pack',
      weightPerUnitGrams: 200,
      isMeat: true,
      category: 'dairy',
    })
    expect(wrapper.findAll('[data-test="product-row"]')).toHaveLength(1)
  })

  it('группирует продукты в сворачиваемые секции и помнит свёрнутость', async () => {
    const wrapper = await mountAdmin([
      makeProduct({ id: 1, name: 'Гречка', category: 'grain' }),
      makeProduct({ id: 2, name: 'Тушёнка', category: 'meat', isMeat: true }),
      makeProduct({ id: 3, name: 'Рис', category: 'grain' }),
    ])

    const sections = wrapper.findAll('details[data-test^="product-section-"]')
    expect(sections.map((section) => section.attributes('data-test'))).toEqual([
      'product-section-grain',
      'product-section-meat',
    ])

    const grain = wrapper.get('[data-test="product-section-grain"]')
    expect(grain.findAll('[data-test="product-row"]')).toHaveLength(2)
    expect((grain.get('[data-test="product-name"]').element as HTMLInputElement).value).toBe(
      'Гречка',
    )
    expect(grain.get('[data-test="product-section-title"]').text()).toContain('Крупы')

    ;(grain.element as HTMLDetailsElement).open = false
    await grain.trigger('toggle')

    expect(
      JSON.parse(window.localStorage.getItem('ph.adminProducts.open') ?? '{}'),
    ).toMatchObject({ 'category:grain': false })
  })

  it('категория продукта правится и переносит его в другую секцию', async () => {
    const wrapper = await mountAdmin([
      makeProduct({ id: 1, name: 'Гречка', category: 'grain' }),
      makeProduct({ id: 2, name: 'Тушёнка', category: 'meat', isMeat: true }),
    ])

    const grain = wrapper.get('[data-test="product-section-grain"]')
    await grain.get('[data-test="product-category"]').setValue('meat')
    await flushPromises()

    expect(mocked.updateAdminProduct).toHaveBeenCalledWith(1, { category: 'meat' })
  })

  it('мясность продукта правится на месте и работает у архивного', async () => {
    const wrapper = await mountAdmin([
      makeProduct({ isActive: false, isMeat: false }),
    ])

    const meat = wrapper.get('[data-test="product-meat"]')
    expect((meat.element as HTMLInputElement).checked).toBe(false)
    expect((meat.element as HTMLInputElement).disabled).toBe(false)

    await meat.setValue(true)
    await flushPromises()

    expect(mocked.updateAdminProduct).toHaveBeenCalledWith(1, { isMeat: true })
  })

  it('поиск по названию уходит на сервер', async () => {
    const wrapper = await mountAdmin()

    const search = wrapper.get('[data-test="product-search"]')
    await search.setValue('гречка')
    await search.trigger('keydown.enter')
    await flushPromises()

    expect(mocked.listAdminProducts).toHaveBeenLastCalledWith('гречка')
  })

  it('ошибку прав показывает словами бэкенда', async () => {
    mocked.listAdminProducts.mockRejectedValue(
      new ApiError(403, 'Раздел только для администратора', null),
    )

    const wrapper = await mountAdmin()

    expect(wrapper.get('[data-test="admin-products-error"]').text()).toContain(
      'Раздел только для администратора',
    )
  })
})

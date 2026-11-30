import { createPinia, setActivePinia } from 'pinia'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createMemoryHistory, createRouter, type Router } from 'vue-router'

import TripsView from '@/views/trips/TripsView.vue'
import { useAppStore } from '@/stores/app'
import { useMobileMenuStore } from '@/stores/mobileMenu'
import { useTripFilterStore } from '@/stores/tripFilter'
import type { TripFilter } from '@/types/trips'

/** Шаблон фильтра для списка на кнопке. */
const TEMPLATE: TripFilter = {
  id: 'f-1',
  name: 'Следующие выходные',
  values: {
    isCommercial: null,
    isOfficial: null,
    openParticipation: null,
    hasOvernight: null,
    activityTypeIds: [],
    goalObjectIds: [],
    statuses: [],
    dates: [{ kind: 'weekend' }],
    interestingUserIds: [],
    excludedUserIds: [],
  },
  notify: false,
  interestingUsers: [],
  excludedUsers: [],
  createdAt: '2026-11-28T10:00:00.000Z',
  updatedAt: '2026-11-28T10:00:00.000Z',
}

const OTHER: TripFilter = {
  ...TEMPLATE,
  id: 'f-2',
  name: 'Летние выходные',
  values: { ...TEMPLATE.values, dates: [{ kind: 'ongoing' }] },
}

/**
 * Тесты рамки раздела «Походы»: кнопка вкладок похода.
 *
 * Решение заказчика 26.10.2026: два меню — две кнопки. Гамбургер в шапке
 * всегда открывает разделы сайта, а вкладки похода — своя кнопка справа
 * от заголовка раздела. Кнопка живёт здесь, а не в шапке, поэтому и
 * проверяется здесь: появляется только когда страница похода положила
 * контекст (то есть на `/trips/:id`), и открывает именно вкладки.
 */
function makeRouter(): Router {
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      {
        path: '/trips',
        component: TripsView,
        children: [{ path: '', name: 'trips-mine', component: { template: '<div />' } }],
      },
      { path: '/trips/announces', name: 'trips-announces', component: TripsView },
      { path: '/', name: 'home', component: { template: '<div />' } },
    ],
  })
}

async function mountTrips(router: Router = makeRouter()) {
  await router.push('/trips')
  await router.isReady()

  const wrapper = mount(TripsView, { global: { plugins: [router] } })
  await flushPromises()
  return { wrapper, router }
}

/** «Анонсы» с заполненным стором: база для меню и диалога переключения. */
async function mountAnnounces(): Promise<{
  wrapper: VueWrapper
  router: Router
}> {
  const router = makeRouter()
  await router.push('/trips/announces')
  await router.isReady()

  const wrapper = mount(TripsView, { global: { plugins: [router] } })
  await flushPromises()
  return { wrapper, router }
}

const TRIP_CONTEXT = {
  title: 'Разделы похода',
  items: [{ key: 'guest', label: 'Гостевая', icon: 'guest', iconSet: 'trip' as const }],
}

describe('TripsView и кнопка вкладок похода', () => {
  enableAutoUnmount(afterEach)

  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('без контекста похода кнопки нет', async () => {
    const { wrapper } = await mountTrips()

    expect(wrapper.find('[data-test="trip-menu-button"]').exists()).toBe(false)
  })

  it('с контекстом показывает кнопку рядом с заголовком', async () => {
    useMobileMenuStore().setContext(TRIP_CONTEXT)
    const { wrapper } = await mountTrips()

    const button = wrapper.get('[data-test="trip-menu-button"]')
    expect(button.text()).toContain('Разделы похода')
    // На десктопе вкладки и так стоят строкой сверху.
    expect(button.classes()).toContain('md:hidden')
  })

  it('открывает вкладки похода, а не разделы сайта', async () => {
    useMobileMenuStore().setContext(TRIP_CONTEXT)
    const { wrapper } = await mountTrips()

    await wrapper.get('[data-test="trip-menu-button"]').trigger('click')

    expect(useMobileMenuStore().mode).toBe('trip')
  })

  it('после ухода со страницы похода кнопка исчезает', async () => {
    const menu = useMobileMenuStore()
    menu.setContext(TRIP_CONTEXT)
    const { wrapper } = await mountTrips()

    menu.clearContext()
    await flushPromises()

    expect(wrapper.find('[data-test="trip-menu-button"]').exists()).toBe(false)
  })

  it('в меню фильтров только сохранённые шаблоны, без служебных пунктов', async () => {
    const { wrapper } = await mountAnnounces()
    const store = useTripFilterStore()

    store.filters = [TEMPLATE]
    store.appliedValues = { ...TEMPLATE.values }
    store.appliedBaseId = TEMPLATE.id
    await flushPromises()

    await wrapper.get('[data-test="filter-menu-button"]').trigger('click')
    await flushPromises()

    const menu = wrapper.get('[data-test="filter-menu"]').text()
    expect(menu).toContain('Следующие выходные')
    expect(menu).not.toContain('Мои фильтры')
    expect(menu).not.toContain('Настроить текущий')
    expect(menu).not.toContain('Новый фильтр')
  })

  it('переключение с несохранённой правкой спрашивает, сохранить или сбросить', async () => {
    const { wrapper } = await mountAnnounces()
    const store = useTripFilterStore()

    store.filters = [TEMPLATE, OTHER]
    store.appliedValues = { ...TEMPLATE.values, statuses: ['decided'] }
    store.appliedBaseId = TEMPLATE.id
    await flushPromises()

    await wrapper.get('[data-test="filter-menu-button"]').trigger('click')
    await wrapper.get('[data-test="filter-menu-item-f-2"]').trigger('click')
    await flushPromises()

    const dialog = wrapper.get('[data-test="filter-switch-dialog"]')
    expect(dialog.text()).toContain('Следующие выходные')
    expect(dialog.text()).toContain('Сохранить и переключиться')
    expect(dialog.text()).toContain('Сбросить и переключиться')

    await wrapper.get('[data-test="filter-switch-cancel"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-test="filter-switch-dialog"]').exists()).toBe(false)
    expect(store.appliedBaseId).toBe(TEMPLATE.id)
  })

  /**
   * Порядок кнопок раздела и память подраздела (30.11.2026).
   *
   * Заказчик: «кнопки в разделе Походы разместить в порядке: Анонсы,
   * Мои Походы, Создать поход. При переходе по разделам, состояние
   * Походы/Анонсы должно сохраняться».
   */
  it('кнопки раздела идут в порядке: Анонсы, Мои походы, Создать поход', async () => {
    const { wrapper } = await mountAnnounces()

    // `get` берёт первую рамку: `RouterView` внутри неё рисует ещё одну.
    const labels = wrapper
      .get('nav[aria-label="Разделы походов"]')
      .findAll('a')
      .map((link) => link.text())

    expect(labels).toEqual(['Анонсы', 'Мои походы', 'Создать поход'])
  })

  it('запоминает открытый подраздел для пункта меню «Походы»', async () => {
    await mountAnnounces()
    expect(useAppStore().lastTripsPath).toBe('/trips/announces')

    await mountTrips()
    expect(useAppStore().lastTripsPath).toBe('/trips')
  })
})

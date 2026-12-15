import { createPinia, setActivePinia } from 'pinia'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter, type Router } from 'vue-router'

import MobileMenu from '@/components/layout/MobileMenu.vue'
import { useAuthStore } from '@/stores/auth'
import { useMobileMenuStore } from '@/stores/mobileMenu'
import { useOfflineStore } from '@/stores/offline'
import { useViewedPersonStore } from '@/stores/viewedPerson'
import type { User } from '@/api/types'

/**
 * Тесты мобильного меню-гамбургера.
 *
 * Меню одно на два случая (решение заказчика 26.10.2026): на странице похода
 * оно показывает вкладки похода, на остальных — разделы сайта. Что именно
 * показать, решает не адрес, а контекст, который положила страница, — это
 * здесь и проверяется. Плюс обычное поведение оверлея: закрытие крестиком,
 * подложкой, Escape и переходом.
 */
vi.mock('@/api/auth', () => ({
  logout: vi.fn().mockResolvedValue(undefined),
}))

import { logout } from '@/api/auth'

const mockedLogout = vi.mocked(logout)

function makeRouter(): Router {
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', name: 'home', component: { template: '<div />' } },
      { path: '/auth', name: 'auth', component: { template: '<div />' } },
      {
        path: '/profile/calendar',
        name: 'profile-calendar',
        component: { template: '<div />' },
      },
      {
        path: '/profile/personal',
        name: 'profile-personal',
        component: { template: '<div />' },
      },
      {
        // Чужой профиль: режим меню объявлен маршрутом (01.12.2026).
        // С 02.12.2026 разделов пять, у каждого свой адрес и ключ
        // `meta.personSection` для подсветки.
        path: '/people/:id/achievements',
        name: 'person-achievements',
        component: { template: '<div />' },
        meta: { sidebar: 'person', personSection: 'achievements' },
      },
      {
        path: '/people/:id/trips',
        name: 'person-trips',
        component: { template: '<div />' },
        meta: { sidebar: 'person', personSection: 'trips' },
      },
      {
        path: '/people/:id/shared-trips',
        name: 'person-shared-trips',
        component: { template: '<div />' },
        meta: { sidebar: 'person', personSection: 'shared-trips' },
      },
      {
        path: '/people/:id/trip-mates',
        name: 'person-trip-mates',
        component: { template: '<div />' },
        meta: { sidebar: 'person', personSection: 'trip-mates' },
      },
      {
        path: '/people/:id/objects',
        name: 'person-objects',
        component: { template: '<div />' },
        meta: { sidebar: 'person', personSection: 'objects' },
      },
      {
        // «Кулинарная книга» чужого профиля (14.12.2026).
        path: '/people/:id/dishes',
        name: 'person-dishes',
        component: { template: '<div />' },
        meta: { sidebar: 'person', personSection: 'dishes' },
      },
      {
        path: '/people/:id',
        name: 'person',
        component: { template: '<div />' },
        meta: { sidebar: 'person', personSection: 'profile' },
      },
      { path: '/trips', name: 'trips-mine', component: { template: '<div />' } },
      { path: '/tracks', name: 'tracks', component: { template: '<div />' } },
      { path: '/trips/:id', name: 'trip', component: { template: '<div />' } },
    ],
  })
}

function makeUser(): User {
  return {
    id: 'u1',
    displayName: 'Тест',
    location: null,
    avatarUrl: null,
    gender: 'm',
    isVegetarian: false,
    allergies: null,
    sportExperience: null,
    paymentDetails: null,
    paymentBank: null,
    isAdmin: false,
  }
}

async function mountMenu(router: Router = makeRouter(), path = '/') {
  await router.push(path)
  await router.isReady()

  const wrapper = mount(MobileMenu, {
    global: { plugins: [router] },
    attachTo: document.body,
  })
  await flushPromises()
  return { wrapper, router }
}

/** Открыть панель так же, как её открывает кнопка в шапке. */
async function openMenu(wrapper: Awaited<ReturnType<typeof mountMenu>>['wrapper']) {
  useMobileMenuStore().openSite()
  await flushPromises()
  return wrapper
}

/** Открыть вкладки похода — так же, как кнопка рядом с заголовком. */
async function openTripMenu(wrapper: Awaited<ReturnType<typeof mountMenu>>['wrapper']) {
  useMobileMenuStore().openTrip()
  await flushPromises()
  return wrapper
}

describe('MobileMenu', () => {
  enableAutoUnmount(afterEach)

  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
  })

  it('по умолчанию закрыто и ничего не рисует', async () => {
    const { wrapper } = await mountMenu()

    expect(wrapper.find('[data-test="mobile-menu"]').exists()).toBe(false)
  })

  it('без контекста показывает разделы сайта', async () => {
    const { wrapper } = await mountMenu()
    await openMenu(wrapper)

    expect(wrapper.get('[data-test="mobile-menu-title"]').text()).toBe('Разделы сайта')
    expect(wrapper.findAll('[data-test="mobile-menu-link"]')).toHaveLength(11)
    expect(wrapper.text()).toContain('Походы')
    expect(wrapper.text()).toContain('Треки и маршруты')
    expect(wrapper.text()).toContain('Объекты')
    expect(wrapper.text()).toContain('Настройки')
    expect(wrapper.text()).not.toContain('Главная')
  })

  it('«Треки и маршруты» в гамбургере стоят сразу после «Походов»', async () => {
    const { wrapper } = await mountMenu()
    await openMenu(wrapper)

    const labels = wrapper
      .findAll('[data-test="mobile-menu-link"]')
      .map((link) => link.text())
    expect(labels[0]).toBe('Профиль')
    expect(labels.indexOf('Треки и маршруты')).toBe(labels.indexOf('Походы') + 1)

    const tracks = wrapper
      .findAll('[data-test="mobile-menu-link"]')
      .find((link) => link.text() === 'Треки и маршруты')
    expect(tracks?.attributes('href')).toBe('/tracks')
  })

  it('админу добавляет в разделы сайта «Админку»', async () => {
    useAuthStore().setAuth({ ...makeUser(), isAdmin: true }, 'token')
    const { wrapper } = await mountMenu()
    await openMenu(wrapper)

    const links = wrapper.findAll('[data-test="mobile-menu-link"]')

    // Тот же список, что в колонке на десктопе: один пункт добавляется
    // по флагу профиля, а не отдельным списком в этом компоненте.
    expect(links).toHaveLength(12)
    expect(links.at(-1)?.text()).toBe('Админка')
    expect(links.at(-1)?.attributes('href')).toBe('/admin')
  })

  it('обычному пользователю «Админки» в разделах нет', async () => {
    useAuthStore().setAuth(makeUser(), 'token')
    const { wrapper } = await mountMenu()
    await openMenu(wrapper)

    expect(wrapper.findAll('[data-test="mobile-menu-link"]')).toHaveLength(11)
    expect(wrapper.text()).not.toContain('Админка')
  })

  it('в офлайне в гамбургере остаётся только «Походы»', async () => {
    useOfflineStore().isOnline = false
    const { wrapper } = await mountMenu()
    await openMenu(wrapper)

    const labels = wrapper
      .findAll('[data-test="mobile-menu-link"]')
      .map((link) => link.text())
    expect(labels).toEqual(['Походы'])
    expect(wrapper.text()).not.toContain('Треки и маршруты')
  })

  it('по кнопке похода показывает вкладки похода, а не разделы сайта', async () => {
    const { wrapper } = await mountMenu()
    useMobileMenuStore().setContext({
      title: 'Разделы похода',
      items: [
        { key: 'guest', label: 'Гостевая', icon: 'guest', iconSet: 'trip', active: true },
        { key: 'meals', label: 'Питание', icon: 'meals', iconSet: 'trip', available: true },
        { key: 'sport', label: 'Спорт', icon: 'sport', iconSet: 'trip', available: false },
      ],
    })
    await openTripMenu(wrapper)

    expect(wrapper.get('[data-test="mobile-menu-title"]').text()).toBe('Разделы похода')
    expect(wrapper.findAll('[data-test="mobile-menu-link"]')).toHaveLength(0)

    const tabs = wrapper.findAll('[data-test="mobile-menu-tab"]')
    expect(tabs.map((tab) => tab.text())).toEqual(['Гостевая', 'Питание', 'Спорт скоро'])
  })

  it('в меню сайта вкладок похода нет, даже если страница их положила', async () => {
    const { wrapper } = await mountMenu()
    useMobileMenuStore().setContext({
      title: 'Разделы похода',
      items: [{ key: 'guest', label: 'Гостевая', icon: 'guest', iconSet: 'trip' }],
    })
    await openMenu(wrapper)

    // Два меню не подменяют друг друга: шапка всегда открывает сайт.
    expect(wrapper.get('[data-test="mobile-menu-title"]').text()).toBe('Разделы сайта')
    expect(wrapper.findAll('[data-test="mobile-menu-tab"]')).toHaveLength(0)
    expect(wrapper.findAll('[data-test="mobile-menu-link"]')).toHaveLength(11)
  })

  it('подсвечивает активную вкладку похода', async () => {
    const { wrapper } = await mountMenu()
    useMobileMenuStore().setContext({
      title: 'Разделы похода',
      items: [
        { key: 'guest', label: 'Гостевая', icon: 'guest', iconSet: 'trip', active: false },
        { key: 'meals', label: 'Питание', icon: 'meals', iconSet: 'trip', active: true },
      ],
    })
    await openTripMenu(wrapper)

    const tabs = wrapper.findAll('[data-test="mobile-menu-tab"]')
    expect(tabs[1]?.attributes('aria-current')).toBe('page')
    expect(tabs[1]?.classes()).toContain('text-primary')
    expect(tabs[0]?.attributes('aria-current')).toBeUndefined()
  })

  it('недоступную вкладку нельзя нажать', async () => {
    const { wrapper } = await mountMenu()
    const onSelect = vi.fn()
    useMobileMenuStore().setContext({
      title: 'Разделы похода',
      items: [
        { key: 'sport', label: 'Спорт', icon: 'sport', iconSet: 'trip', available: false, onSelect },
      ],
    })
    await openTripMenu(wrapper)

    const tab = wrapper.get('[data-test="mobile-menu-tab"]')
    expect(tab.attributes('disabled')).toBeDefined()

    await tab.trigger('click')
    await flushPromises()

    expect(onSelect).not.toHaveBeenCalled()
    expect(useMobileMenuStore().isOpen).toBe(true)
  })

  it('нажатие вкладки переключает её и закрывает панель', async () => {
    const { wrapper } = await mountMenu()
    const onSelect = vi.fn()
    useMobileMenuStore().setContext({
      title: 'Разделы похода',
      items: [{ key: 'meals', label: 'Питание', icon: 'meals', iconSet: 'trip', onSelect }],
    })
    await openTripMenu(wrapper)

    await wrapper.get('[data-test="mobile-menu-tab"]').trigger('click')
    await flushPromises()

    expect(onSelect).toHaveBeenCalledTimes(1)
    expect(useMobileMenuStore().isOpen).toBe(false)
  })

  it('крестик закрывает панель', async () => {
    const { wrapper } = await mountMenu()
    await openMenu(wrapper)

    await wrapper.get('[aria-label="Закрыть меню"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-test="mobile-menu"]').exists()).toBe(false)
  })

  it('нажатие по подложке закрывает панель', async () => {
    const { wrapper } = await mountMenu()
    await openMenu(wrapper)

    await wrapper.get('[data-test="mobile-menu-backdrop"]').trigger('click')
    await flushPromises()

    expect(useMobileMenuStore().isOpen).toBe(false)
  })

  it('Escape закрывает панель', async () => {
    const { wrapper } = await mountMenu()
    await openMenu(wrapper)

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await flushPromises()

    expect(useMobileMenuStore().isOpen).toBe(false)
  })

  it('переход по ссылке закрывает панель', async () => {
    const { wrapper, router } = await mountMenu()
    await openMenu(wrapper)

    await router.push('/profile/calendar')
    await flushPromises()

    expect(useMobileMenuStore().isOpen).toBe(false)
  })

  /**
   * Чужой профиль (01.12.2026): гамбургер показывает те же публичные
   * разделы человека, что и колонка на десктопе, а не мои.
   */
  it('на странице чужого профиля показывает его меню, а не мои разделы', async () => {
    const router = makeRouter()
    useViewedPersonStore().setPerson({
      id: 'u-1',
      displayName: 'Анна',
      avatarUrl: null,
      location: 'Иркутск',
      createdAt: '2026-03-01T10:00:00.000Z',
      isSelf: false,
      hasSharedTrip: false,
    })

    const { wrapper } = await mountMenu(router, '/people/u-1')
    await openMenu(wrapper)

    expect(wrapper.get('[data-test="mobile-menu-title"]').text()).toBe('Профиль: Анна')

    const links = wrapper.findAll('[data-test="mobile-menu-link"]')
    expect(links.map((link) => link.text())).toEqual([
      'Профиль',
      'Достижения',
      'Походы',
      'Общие походы',
      'Одногруппники',
    ])
    expect(links.map((link) => link.attributes('href'))).toEqual([
      '/people/u-1',
      '/people/u-1/achievements',
      '/people/u-1/trips',
      '/people/u-1/shared-trips',
      '/people/u-1/trip-mates',
    ])
    expect(wrapper.text()).not.toContain('← Мой профиль')
    expect(wrapper.text()).not.toContain('Чек-листы')
  })

  /**
   * «Объекты» в гамбургере чужого профиля (06.12.2026): тот же пункт, что
   * в колонке, и то же правило — только у того, кто что-то создал.
   */
  it('добавляет «Объекты» в меню чужого профиля, если человек их создал', async () => {
    const router = makeRouter()
    useViewedPersonStore().setPerson({
      id: 'u-1',
      displayName: 'Анна',
      avatarUrl: null,
      location: 'Иркутск',
      createdAt: '2026-03-01T10:00:00.000Z',
      isSelf: false,
      hasSharedTrip: false,
      objectsCount: 1,
    })

    const { wrapper } = await mountMenu(router, '/people/u-1/objects')
    await openMenu(wrapper)

    const links = wrapper.findAll('[data-test="mobile-menu-link"]')
    expect(links.map((link) => link.text())).toContain('Объекты')
    expect(links.map((link) => link.attributes('href'))).toContain('/people/u-1/objects')
  })

  /**
   * «Кулинарная книга» в гамбургере (14.12.2026): тот же пункт, что
   * в колонке, и то же правило — только при опубликованных рецептах.
   */
  it('добавляет «Кулинарную книгу», если у человека есть опубликованные рецепты', async () => {
    const router = makeRouter()
    useViewedPersonStore().setPerson({
      id: 'u-1',
      displayName: 'Анна',
      avatarUrl: null,
      location: 'Иркутск',
      createdAt: '2026-03-01T10:00:00.000Z',
      isSelf: false,
      hasSharedTrip: false,
      publishedDishesCount: 3,
    })

    const { wrapper } = await mountMenu(router, '/people/u-1/dishes')
    await openMenu(wrapper)

    const links = wrapper.findAll('[data-test="mobile-menu-link"]')
    expect(links.map((link) => link.text())).toContain('Кулинарная книга')
    expect(links.map((link) => link.attributes('href'))).toContain('/people/u-1/dishes')
  })

  it('не даёт прокручивать страницу под открытой панелью', async () => {
    const { wrapper } = await mountMenu()
    await openMenu(wrapper)

    expect(document.body.style.overflow).toBe('hidden')

    useMobileMenuStore().close()
    await flushPromises()

    expect(document.body.style.overflow).toBe('')
  })

  it('спрашивает подтверждение перед выходом', async () => {
    const { wrapper } = await mountMenu()
    await openMenu(wrapper)

    const logoutButton = wrapper.findAll('button').find((item) => item.text() === 'Выйти')
    if (!logoutButton) throw new Error('Нет кнопки «Выйти»')

    await logoutButton.trigger('click')
    await flushPromises()

    expect(wrapper.text()).toContain('Выйти из аккаунта?')
    expect(mockedLogout).not.toHaveBeenCalled()
  })

  it('выходит по подтверждению и уводит на страницу входа', async () => {
    const { wrapper, router } = await mountMenu()
    useAuthStore().setAuth(makeUser(), 'token')
    await openMenu(wrapper)

    await wrapper
      .findAll('button')
      .find((item) => item.text() === 'Выйти')
      ?.trigger('click')
    await flushPromises()

    await wrapper
      .findAll('button')
      .find((item) => item.text() === 'Да')
      ?.trigger('click')
    await flushPromises()

    expect(mockedLogout).toHaveBeenCalled()
    expect(router.currentRoute.value.name).toBe('auth')
  })

  it('в меню похода выхода нет', async () => {
    const { wrapper } = await mountMenu()
    useMobileMenuStore().setContext({
      title: 'Разделы похода',
      items: [{ key: 'guest', label: 'Гостевая', icon: 'guest', iconSet: 'trip' }],
    })
    await openTripMenu(wrapper)

    expect(wrapper.findAll('button').some((item) => item.text() === 'Выйти')).toBe(false)
  })
})

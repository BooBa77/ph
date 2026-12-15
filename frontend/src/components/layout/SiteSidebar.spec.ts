import { createPinia, setActivePinia } from 'pinia'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter, type Router } from 'vue-router'

import SiteSidebar from '@/components/layout/SiteSidebar.vue'
import { useAppStore } from '@/stores/app'
import { useAuthStore } from '@/stores/auth'
import { useOfflineStore } from '@/stores/offline'
import { useViewedPersonStore } from '@/stores/viewedPerson'
import type { User } from '@/api/types'
import type { PublicUser } from '@/api/users'

/**
 * Тесты колонки меню на десктопе.
 *
 * Меню одно на всё приложение: разделы сайта и аккаунта в одном списке.
 * **Мобильной полосы ярлыков здесь больше нет** (26.10.2026): её заменил
 * гамбургер в шапке, и его поведение проверяет `MobileMenu.spec.ts`.
 * Осталось проверить состав разделов, ссылку на главную и выход.
 */
vi.mock('@/api/auth', () => ({
  logout: vi.fn().mockResolvedValue(undefined),
}))

import { logout } from '@/api/auth'

const mockedLogout = vi.mocked(logout)

/** Минимальный роутер: ссылкам нужно куда вести, а тесту — куда перейти. */
function makeRouter(): Router {
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', name: 'home', component: { template: '<div />' } },
      { path: '/auth', name: 'auth', component: { template: '<div />' } },
      { path: '/trips', name: 'trips-mine', component: { template: '<div />' } },
      { path: '/tracks', name: 'tracks', component: { template: '<div />' } },
      {
        path: '/trips/announces',
        name: 'trips-announces',
        component: { template: '<div />' },
      },
      {
        path: '/trips/:id',
        name: 'trip',
        component: { template: '<div />' },
      },
      {
        path: '/profile/personal',
        name: 'profile-personal',
        component: { template: '<div />' },
      },
      {
        // Админка — раздел с оглавлением и дочерними экранами: на вложенном
        // адресе пункт меню должен остаться подсвеченным.
        path: '/admin',
        component: { template: '<div><RouterView /></div>' },
        children: [
          { path: '', name: 'admin-home', component: { template: '<div />' } },
          { path: 'gear', name: 'admin-gear', component: { template: '<div />' } },
        ],
      },
      {
        // Чужой профиль: режим колонки объявлен маршрутом (01.12.2026).
        // С 02.12.2026 у профиля четыре публичных раздела, и каждый —
        // отдельный адрес: подсветка идёт по `meta.personSection`.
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
    ],
  })
}

/** Профиль для теста: остальное — как отдаёт бэкенд. */
function makeUser(isAdmin: boolean): User {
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
    isAdmin,
  }
}

/** Публичный профиль человека: как его отдаёт `GET /users/:id`. */
function makePerson(overrides: Partial<PublicUser> = {}): PublicUser {
  return {
    id: 'u-1',
    displayName: 'Анна',
    avatarUrl: null,
    location: 'Иркутск',
    createdAt: '2026-03-01T10:00:00.000Z',
    isSelf: false,
    hasSharedTrip: false,
    ...overrides,
  }
}

async function mountSidebar(router: Router = makeRouter(), path = '/') {
  await router.push(path)
  await router.isReady()

  const wrapper = mount(SiteSidebar, {
    global: { plugins: [router] },
  })
  await flushPromises()
  return { wrapper, router }
}

describe('SiteSidebar', () => {
  enableAutoUnmount(afterEach)

  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
  })

  it('показывает все разделы сайта', async () => {
    const { wrapper } = await mountSidebar()

    const labels = wrapper.findAll('a').map((link) => link.attributes('aria-label'))

    expect(labels).toEqual([
      'Профиль',
      'Походы',
      'Треки и маршруты',
      'Объекты',
      'Контакты',
      'Календарь',
      'Достижения',
      'Снаряжение',
      'Кулинарная книга',
      'Чек-листы',
      'Настройки',
    ])
  })

  it('«Профиль» — первым, а «Главной» в меню нет', async () => {
    const { wrapper } = await mountSidebar()

    // «Главная» убрана (15.12.2026): домой ведёт знак в шапке, а на
    // освободившееся первое место поднят «Профиль».
    expect(wrapper.findAll('a')[0]?.attributes('href')).toBe('/profile/personal')
    expect(wrapper.text()).not.toContain('Главная')
  })

  it('«Треки и маршруты» стоят сразу после «Походов»', async () => {
    const { wrapper } = await mountSidebar()

    const labels = wrapper.findAll('a').map((link) => link.attributes('aria-label'))
    expect(labels.indexOf('Треки и маршруты')).toBe(labels.indexOf('Походы') + 1)

    const link = wrapper.findAll('a').find(
      (item) => item.attributes('aria-label') === 'Треки и маршруты',
    )
    expect(link?.attributes('href')).toBe('/tracks')
  })

  it('в офлайне оставляет только «Походы» — новый пункт тоже скрыт', async () => {
    useOfflineStore().isOnline = false
    const { wrapper } = await mountSidebar()

    const labels = wrapper.findAll('a').map((link) => link.attributes('aria-label'))
    expect(labels).toEqual(['Походы'])
  })

  it('обычному пользователю админку не показывает', async () => {
    useAuthStore().setAuth(makeUser(false), 'token')
    const { wrapper } = await mountSidebar()

    const labels = wrapper.findAll('a').map((link) => link.attributes('aria-label'))

    expect(labels).toHaveLength(11)
    expect(labels).not.toContain('Админка')
  })

  it('админу добавляет «Админку» последним пунктом', async () => {
    useAuthStore().setAuth(makeUser(true), 'token')
    const { wrapper } = await mountSidebar()

    const links = wrapper.findAll('a')
    const labels = links.map((link) => link.attributes('aria-label'))

    // Пункт стоит после «Настроек»: это не раздел аккаунта, а служебный
    // вход, и место у него — на отшибе.
    expect(labels).toHaveLength(12)
    expect(labels.at(-1)).toBe('Админка')
    expect(links.at(-1)?.attributes('href')).toBe('/admin')
  })

  it('подсвечивает «Админку» и на вложенном экране', async () => {
    useAuthStore().setAuth(makeUser(true), 'token')

    const router = makeRouter()
    await router.push('/admin/gear')
    await router.isReady()

    const wrapper = mount(SiteSidebar, { global: { plugins: [router] } })
    await flushPromises()

    const link = wrapper.findAll('a').find((item) => item.attributes('aria-label') === 'Админка')

    // Подсветка корня на дочерних адресах — то, ради чего админка собрана
    // вложенными маршрутами, а не двумя отдельными.
    expect(link?.classes()).toContain('text-primary')
  })

  /**
   * Пункт «Походы» ведёт в последний открытый подраздел (30.11.2026).
   *
   * Заказчик: «При переходе по разделам, состояние Походы/Анонсы должно
   * сохраняться». Меню — единственный вход в раздел из других разделов,
   * и ссылка строится из запомненного подраздела.
   */
  it('ведёт «Походы» на «Мои походы» по умолчанию', async () => {
    const { wrapper } = await mountSidebar()

    const link = wrapper.findAll('a').find((item) => item.attributes('aria-label') === 'Походы')

    expect(link?.attributes('href')).toBe('/trips')
  })

  it('ведёт «Походы» в последний открытый подраздел', async () => {
    const router = makeRouter()
    useAppStore().setLastTripsPath('/trips/announces')

    await router.push('/')
    await router.isReady()

    const wrapper = mount(SiteSidebar, { global: { plugins: [router] } })
    await flushPromises()

    const link = wrapper.findAll('a').find((item) => item.attributes('aria-label') === 'Походы')

    expect(link?.attributes('href')).toBe('/trips/announces')
  })

  it('подсвечивает «Походы» и на странице похода', async () => {
    const router = makeRouter()
    await router.push('/trips/1674')
    await router.isReady()

    const wrapper = mount(SiteSidebar, { global: { plugins: [router] } })
    await flushPromises()

    const link = wrapper.findAll('a').find((item) => item.attributes('aria-label') === 'Походы')

    // Ссылка динамическая, и штатный active-class на `/trips/:id` не
    // срабатывает: подсветку раздела даёт отдельное условие.
    expect(link?.classes()).toContain('text-primary')
  })

  it('виден только от md и скрыт на мобиле', async () => {    const { wrapper } = await mountSidebar()

    // На мобиле меню открывается гамбургером: колонка не должна занимать
    // место в потоке узкого экрана.
    expect(wrapper.get('nav').classes()).toContain('hidden')
    expect(wrapper.get('nav').classes()).toContain('md:flex')
  })

  /**
   * Чужой профиль (01.12.2026): колонка показывает публичные разделы
   * человека, а не мои. Главное, что проверяем: она называет, чья она,
   * и не тащит мои личные разделы. Подписи и «← Мой профиль» в колонке
   * больше нет: возврат — аватар в шапке (заказчик, 01.12.2026).
   */
  it('на странице чужого профиля показывает его разделы, а не мои', async () => {
    const router = makeRouter()
    useViewedPersonStore().setPerson(makePerson())

    const { wrapper } = await mountSidebar(router, '/people/u-1')

    expect(wrapper.get('nav').attributes('aria-label')).toBe('Разделы профиля: Анна')
    expect(wrapper.get('[data-test="sidebar-person-name"]').text()).toBe('Анна')
    expect(wrapper.find('[data-test="sidebar-person-caption"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="sidebar-person-back"]').exists()).toBe(false)

    // Положительный список публичного: профиль, достижения и три походных
    // раздела.
    const links = wrapper
      .findAll('[data-test="sidebar-person"] a')
      .map((link) => link.attributes('aria-label'))
    expect(links).toEqual(['Профиль', 'Достижения', 'Походы', 'Общие походы', 'Одногруппники'])

    const profile = wrapper.get('[data-test="sidebar-person-profile"]')
    expect(profile.attributes('href')).toBe('/people/u-1')
    expect(profile.classes()).toContain('text-primary')

    expect(wrapper.get('[data-test="sidebar-person-achievements"]').attributes('href')).toBe(
      '/people/u-1/achievements',
    )
    expect(wrapper.get('[data-test="sidebar-person-trips"]').attributes('href')).toBe(
      '/people/u-1/trips',
    )
    expect(wrapper.get('[data-test="sidebar-person-shared-trips"]').attributes('href')).toBe(
      '/people/u-1/shared-trips',
    )
    expect(wrapper.get('[data-test="sidebar-person-trip-mates"]').attributes('href')).toBe(
      '/people/u-1/trip-mates',
    )

    expect(wrapper.text()).not.toContain('Чек-листы')
    expect(wrapper.text()).not.toContain('Настройки')
  })

  /**
   * «Объекты» чужого профиля (06.12.2026).
   *
   * Заказчик: пункт виден, только если человек что-то создал. Пустой раздел
   * в чужом профиле — обманка, поэтому решение принимает `objectsCount`
   * из `GET /users/:id`, а не сам раздел при открытии.
   */
  it('у человека с созданными объектами появляется пункт «Объекты»', async () => {
    const router = makeRouter()
    useViewedPersonStore().setPerson(makePerson({ objectsCount: 2 }))

    const { wrapper } = await mountSidebar(router, '/people/u-1/objects')

    const link = wrapper.get('[data-test="sidebar-person-objects"]')
    expect(link.attributes('href')).toBe('/people/u-1/objects')
    expect(link.attributes('aria-label')).toBe('Объекты')
    expect(link.classes()).toContain('text-primary')
  })

  it('человеку без созданных объектов пункт «Объекты» не показывается', async () => {
    const router = makeRouter()
    useViewedPersonStore().setPerson(makePerson())

    const { wrapper } = await mountSidebar(router, '/people/u-1')

    expect(wrapper.find('[data-test="sidebar-person-objects"]').exists()).toBe(false)
    expect(wrapper.text()).not.toContain('Объекты')
  })

  /**
   * «Кулинарная книга» чужого профиля (14.12.2026).
   *
   * Опубликованная книга — исключение из «личных разделов нет», но пункт
   * виден только при непустой книге: `publishedDishesCount` из
   * `GET /users/:id`.
   */
  it('у человека с опубликованными рецептами появляется «Кулинарная книга»', async () => {
    const router = makeRouter()
    useViewedPersonStore().setPerson(makePerson({ publishedDishesCount: 2 }))

    const { wrapper } = await mountSidebar(router, '/people/u-1/dishes')

    const link = wrapper.get('[data-test="sidebar-person-dishes"]')
    expect(link.attributes('href')).toBe('/people/u-1/dishes')
    expect(link.attributes('aria-label')).toBe('Кулинарная книга')
    expect(link.classes()).toContain('text-primary')
  })

  it('без опубликованных рецептов пункта «Кулинарная книга» нет', async () => {
    const router = makeRouter()
    useViewedPersonStore().setPerson(makePerson())

    const { wrapper } = await mountSidebar(router, '/people/u-1')

    expect(wrapper.find('[data-test="sidebar-person-dishes"]').exists()).toBe(false)
  })

  it('подсвечивает открытый раздел чужого профиля, а не «Профиль»', async () => {    const router = makeRouter()
    useViewedPersonStore().setPerson(makePerson())

    const { wrapper } = await mountSidebar(router, '/people/u-1/trips')

    expect(wrapper.get('[data-test="sidebar-person-trips"]').classes()).toContain('text-primary')
    expect(wrapper.get('[data-test="sidebar-person-profile"]').classes()).not.toContain(
      'text-primary',
    )
    expect(wrapper.get('[data-test="sidebar-person-shared-trips"]').classes()).not.toContain(
      'text-primary',
    )
  })

  it('спрашивает подтверждение перед выходом', async () => {
    const { wrapper } = await mountSidebar()

    const logoutButton = wrapper.findAll('button').find((item) => item.text() === 'Выйти')
    if (!logoutButton) throw new Error('Нет кнопки «Выйти»')

    await logoutButton.trigger('click')
    await flushPromises()

    expect(wrapper.text()).toContain('Выйти из аккаунта?')
    expect(mockedLogout).not.toHaveBeenCalled()
  })

  it('выходит по подтверждению и уводит на страницу входа', async () => {
    const { wrapper, router } = await mountSidebar()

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
})

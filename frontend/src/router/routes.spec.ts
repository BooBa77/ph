import { describe, expect, it } from 'vitest'

import router from '@/router'

/**
 * Тесты адресов админки.
 *
 * Проверяется форма маршрутов, а не экраны: раздел `/admin` — это родитель
 * с детьми, и от этого зависит подсветка пункта меню (ссылка ведёт в корень
 * раздела, а RouterLink считает её активной на дочерних адресах). Ошибка
 * в форме маршрутов ничем другим не ловится: `vue-tsc` пути не проверяет,
 * а экраны открываются руками.
 *
 * `resolve` не запускает guard и не грузит ленивые компоненты — тест
 * остаётся быстрым и не зависит от того, авторизован ли смотрящий.
 */
describe('маршруты админки', () => {
  it('оглавление раздела живёт на /admin', () => {
    expect(router.resolve('/admin').name).toBe('admin-home')
  })

  it('экраны — дети /admin, а не отдельные маршруты верхнего уровня', () => {
    // Ровно два записи в цепочке: корень раздела и экран. Если /admin/gear
    // снова станет маршрутом верхнего уровня, пункт меню потеряет подсветку.
    expect(router.resolve('/admin/gear').name).toBe('admin-gear')
    expect(router.resolve('/admin/gear').matched.map((record) => record.path)).toEqual([
      '/admin',
      '/admin/gear',
    ])

    expect(router.resolve('/admin/activities').name).toBe('admin-activities')
    expect(router.resolve('/admin/activities').matched.map((record) => record.path)).toEqual([
      '/admin',
      '/admin/activities',
    ])

    expect(router.resolve('/admin/community').name).toBe('admin-community')
    expect(router.resolve('/admin/community').matched.map((record) => record.path)).toEqual([
      '/admin',
      '/admin/community',
    ])

    // Справочник продуктов (14.12.2026) — тоже ребёнок /admin: пункт меню
    // должен подсвечиваться на /admin/products.
    expect(router.resolve('/admin/products').name).toBe('admin-products')
    expect(router.resolve('/admin/products').matched.map((record) => record.path)).toEqual([
      '/admin',
      '/admin/products',
    ])
  })

  it('авторизацию требует родитель, а не каждый ребёнок', () => {
    const requiresAuth = router
      .resolve('/admin/gear')
      .matched.some((record) => record.meta.requiresAuth === true)

    // Guard смотрит на всю цепочку `matched`, поэтому одного флага
    // на родителе хватает и оглавлению, и обоим экранам.
    expect(requiresAuth).toBe(true)
  })
})

/**
 * Адрес раздела «Объекты» (03.12.2026).
 *
 * Раздел верхнего уровня, а не ребёнок «Походов»: у него свой пункт меню,
 * и подсветка должна работать на самом `/objects`. Выбранный объект живёт
 * в query (`?object=`), поэтому сам маршрут один — без `/:id`, иначе
 * перезагрузка страницы теряла бы карточку.
 */
describe('маршрут объектов', () => {
  it('/objects — раздел верхнего уровня', () => {
    expect(router.resolve('/objects').name).toBe('objects')
    expect(router.resolve('/objects').matched).toHaveLength(1)
  })

  it('объект выбирается query-параметром, а не отдельным адресом', () => {
    const resolved = router.resolve('/objects?object=1774')

    expect(resolved.name).toBe('objects')
    expect(resolved.query.object).toBe('1774')
  })

  it('раздел закрыт авторизацией', () => {
    expect(router.resolve('/objects').meta.requiresAuth).toBe(true)
  })
})

/**
 * «Треки и маршруты» (15.12.2026): раздел верхнего уровня с собственным
 * пунктом меню. Адрес объявлен сразу, хотя экран пока заглушка, — иначе
 * кнопка в сайдбаре и гамбургере вела бы в никуда.
 */
describe('маршрут треков и маршрутов', () => {
  it('/tracks — раздел верхнего уровня и требует входа', () => {
    const resolved = router.resolve('/tracks')

    expect(resolved.name).toBe('tracks')
    expect(resolved.matched).toHaveLength(1)
    expect(resolved.meta.requiresAuth).toBe(true)
  })
})

/**
 * Кулинарная книга (14.12.2026): поиск рецептов — подраздел профиля,
 * книга человека — публичный раздел чужого профиля со своим адресом.
 */
describe('маршруты кулинарной книги', () => {
  it('/profile/meals/search — подраздел профиля', () => {
    const resolved = router.resolve('/profile/meals/search')

    expect(resolved.name).toBe('profile-meals-search')
    expect(resolved.matched.map((record) => record.path)).toEqual([
      '/profile',
      '/profile/meals/search',
    ])
    // `requiresAuth` наследуется от родителя в `resolved.meta` — это то,
    // что видит guard; отдельного флага у ребёнка нет.
    expect(resolved.matched.some((record) => record.meta.requiresAuth === true)).toBe(true)
  })

  it('/people/:id/dishes — раздел чужого профиля', () => {
    const resolved = router.resolve('/people/u-1/dishes')

    expect(resolved.name).toBe('person-dishes')
    expect(resolved.meta.personSection).toBe('dishes')
    expect(resolved.meta.sidebar).toBe('person')
  })
})

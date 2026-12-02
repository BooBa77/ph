import { mount } from '@vue/test-utils'
import { enableAutoUnmount } from '@vue/test-utils'
import { afterEach, describe, expect, it } from 'vitest'
import { createMemoryHistory, createRouter, type Router } from 'vue-router'

import type { PublicProfileTripMate } from '@/api/users'
import PersonTripMates from '@/components/people/PersonTripMates.vue'

/**
 * «Одногруппники» в чужом профиле (02.12.2026).
 *
 * Список — только чтение: ни «Исключить», ни «Вернуть» здесь нет, это
 * личные настройки владельца профиля и в публичный раздел не попадают.
 * Проверяем строку (имя, число походов словами, дата) и ссылку в профиль
 * человека: из «с кем ходил» естественно посмотреть «кто это».
 */
function makeMate(overrides: Partial<PublicProfileTripMate> = {}): PublicProfileTripMate {
  return {
    userId: 'u-2',
    displayName: 'Анна',
    avatarUrl: null,
    tripsCount: 3,
    lastTripAt: '2026-09-14T10:00:00.000Z',
    ...overrides,
  }
}

function makeRouter(): Router {
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: { template: '<div />' } },
      { path: '/people/:id', name: 'person', component: { template: '<div />' } },
    ],
  })
}

async function mountMates(mates: PublicProfileTripMate[], empty = 'Одногруппников пока нет') {
  const router = makeRouter()
  await router.push('/')
  await router.isReady()

  return mount(PersonTripMates, {
    props: { mates, empty },
    global: { plugins: [router] },
  })
}

describe('PersonTripMates', () => {
  enableAutoUnmount(afterEach)

  it('строка ведёт в профиль, называет человека и число походов', async () => {
    const wrapper = await mountMates([makeMate({ tripsCount: 3 })])

    const link = wrapper.get('[data-test="person-mate"]')

    expect(link.attributes('href')).toBe('/people/u-2')
    expect(wrapper.get('[data-test="person-mate-name"]').text()).toBe('Анна')
    expect(wrapper.get('[data-test="person-mate-trips"]').text()).toContain('3 похода')
    expect(wrapper.get('[data-test="person-mate-trips"]').text()).toContain('последний')
  })

  it('склоняет «поход»: 1 поход, 2 похода, 11 походов', async () => {
    const wrapper = await mountMates([
      makeMate({ userId: 'a', displayName: 'А', tripsCount: 1 }),
      makeMate({ userId: 'b', displayName: 'Б', tripsCount: 2 }),
      makeMate({ userId: 'c', displayName: 'В', tripsCount: 11 }),
    ])

    const rows = wrapper.findAll('[data-test="person-mate-trips"]').map((row) => row.text())

    expect(rows[0]).toContain('1 поход')
    expect(rows[1]).toContain('2 похода')
    expect(rows[2]).toContain('11 походов')
  })

  it('пустой список объясняется словами', async () => {
    const wrapper = await mountMates([], 'Одногруппников пока нет.')

    expect(wrapper.get('[data-test="person-mates-empty"]').text()).toBe('Одногруппников пока нет.')
    expect(wrapper.find('[data-test="person-mates"]').exists()).toBe(false)
  })
})

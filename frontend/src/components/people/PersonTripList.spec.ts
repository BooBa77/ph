import { mount } from '@vue/test-utils'
import { enableAutoUnmount } from '@vue/test-utils'
import { afterEach, describe, expect, it } from 'vitest'
import { createMemoryHistory, createRouter, type Router } from 'vue-router'

import type { PublicProfileTrip } from '@/api/users'
import PersonTripList from '@/components/people/PersonTripList.vue'

/**
 * Список походов в чужом профиле (02.12.2026).
 *
 * Проверяем то, ради чего список разделён на две группы: будущий поход не
 * должен стоять в одном ряду с прошедшим. И то, что в карточке нет лишнего:
 * цель, даты, готовность и «организатор» — без цен и залога, которых
 * сервер в публичный раздел просто не отдаёт.
 *
 * Даты в фикстурах фиксированные, а «сейчас» приходит из реальных часов,
 * поэтому прошедшее и будущее разнесены на годы — тест не зависит от дня
 * прогона.
 */
function makeTrip(overrides: Partial<PublicProfileTrip> = {}): PublicProfileTrip {
  return {
    id: '1674',
    goalObjectId: '716',
    goalName: 'Витязь',
    goalType: 'скальник',
    startsAt: '2020-07-10T01:00:00.000Z',
    endsAt: '2020-07-12T10:00:00.000Z',
    status: 'decided',
    completedAt: null,
    isOrganizer: false,
    isCommercial: false,
    ...overrides,
  }
}

function makeRouter(): Router {
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: { template: '<div />' } },
      { path: '/trips/:id', name: 'trip', component: { template: '<div />' } },
    ],
  })
}

async function mountList(trips: PublicProfileTrip[], empty = 'Походов нет') {
  const router = makeRouter()
  await router.push('/')
  await router.isReady()

  return mount(PersonTripList, {
    props: { trips, empty },
    global: { plugins: [router] },
  })
}

describe('PersonTripList', () => {
  enableAutoUnmount(afterEach)

  it('будущий поход идёт в «Впереди и сейчас», завершённый — в «Прошедшие»', async () => {
    const wrapper = await mountList([
      makeTrip({ id: '1', goalName: 'Будущий', startsAt: '2099-07-10T01:00:00.000Z', endsAt: '2099-07-12T10:00:00.000Z' }),
      makeTrip({ id: '2', goalName: 'Прошлый', completedAt: '2020-07-12T12:00:00.000Z' }),
    ])

    expect(wrapper.find('[data-test="person-trips-upcoming"]').text()).toContain('Будущий')
    expect(wrapper.find('[data-test="person-trips-past"]').text()).toContain('Прошлый')
    expect(wrapper.find('[data-test="person-trips-empty"]').exists()).toBe(false)
  })

  it('прошедший по датам поход тоже попадает в «Прошедшие»', async () => {
    const wrapper = await mountList([makeTrip({ goalName: 'Позапрошлый' })])

    expect(wrapper.find('[data-test="person-trips-upcoming"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="person-trips-past"]').text()).toContain('Позапрошлый')
  })

  it('пустой список объясняется словами', async () => {
    const wrapper = await mountList([], 'Общих походов пока нет.')

    expect(wrapper.get('[data-test="person-trips-empty"]').text()).toBe('Общих походов пока нет.')
    expect(wrapper.find('[data-test="person-trips-upcoming"]').exists()).toBe(false)
  })

  it('карточка ведёт в поход и подписывает завершённый поход, организатора и коммерцию', async () => {
    const wrapper = await mountList([
      makeTrip({
        goalName: 'Витязь',
        goalType: 'скальник',
        completedAt: '2020-07-12T12:00:00.000Z',
        isOrganizer: true,
        isCommercial: true,
      }),
    ])

    const link = wrapper.get('[data-test="person-trip"]')
    expect(link.attributes('href')).toBe('/trips/1674')

    const text = link.text()
    expect(text).toContain('Витязь')
    expect(text).toContain('скальник')
    expect(text).toContain('Завершённый')
    expect(text).toContain('организатор')
    expect(text).toContain('коммерческий')
  })

  it('в карточке нет цен и залога — их неоткуда взять', async () => {
    const wrapper = await mountList([makeTrip()])

    expect(wrapper.text()).not.toContain('₽')
    expect(wrapper.text()).not.toContain('Залог')
  })
})

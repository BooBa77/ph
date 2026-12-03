import { createPinia, setActivePinia } from 'pinia'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { User } from '@/api/types'
import { useAuthStore } from '@/stores/auth'
import ObjectSiteNews from '@/views/admin/ObjectSiteNews.vue'

/**
 * «Новые объекты сайта» (04.12.2026).
 *
 * Экран — сообщение админке от cron-сторожа. Проверяем контракт: админ
 * видит список и может закрыть его, остальным список не показывается,
 * а пустой ответ говорит «новых нет», а не рисует пустую рамку.
 */
const mocks = vi.hoisted(() => ({
  listObjectSiteNews: vi.fn(),
  acknowledgeObjectSiteNews: vi.fn(),
}))

vi.mock('@/api/objects', () => ({
  listObjectSiteNews: mocks.listObjectSiteNews,
  acknowledgeObjectSiteNews: mocks.acknowledgeObjectSiteNews,
}))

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

const ITEM = {
  id: '12',
  name: 'Пик Новый',
  type: 'вершина',
  region: 'munku',
  url: 'https://nature.baikal.ru/obj.shtml?obj=peak&id=new_peak',
  firstSeenAt: '2026-12-04T02:00:00.000Z',
  lastSeenAt: '2026-12-04T02:00:00.000Z',
}

function mountPage(): ReturnType<typeof mount> {
  return mount(ObjectSiteNews)
}

describe('ObjectSiteNews', () => {
  enableAutoUnmount(afterEach)

  beforeEach(() => {
    setActivePinia(createPinia())
    mocks.listObjectSiteNews.mockReset()
    mocks.listObjectSiteNews.mockResolvedValue({ items: [ITEM], total: 1 })
    mocks.acknowledgeObjectSiteNews.mockReset()
    mocks.acknowledgeObjectSiteNews.mockResolvedValue({ closed: 1 })
  })

  it('не админу список не загружает и говорит об отказе', async () => {
    useAuthStore().setAuth(makeUser(false), 'token')

    const wrapper = mountPage()
    await flushPromises()

    expect(mocks.listObjectSiteNews).not.toHaveBeenCalled()
    expect(wrapper.find('[data-test="site-news-forbidden"]').exists()).toBe(true)
  })

  it('админу показывает новые объекты и закрывает их', async () => {
    useAuthStore().setAuth(makeUser(true), 'token')

    const wrapper = mountPage()
    await flushPromises()

    expect(mocks.listObjectSiteNews).toHaveBeenCalledTimes(1)
    expect(wrapper.findAll('[data-test="site-news-item"]')).toHaveLength(1)
    expect(wrapper.get('[data-test="site-news-total"]').text()).toContain('1')
    expect(wrapper.text()).toContain('Пик Новый')
    expect(wrapper.get('[data-test="site-news-link"]').attributes('href')).toBe(ITEM.url)

    await wrapper.get('[data-test="site-news-close"]').trigger('click')
    await flushPromises()

    expect(mocks.acknowledgeObjectSiteNews).toHaveBeenCalledTimes(1)
    expect(wrapper.find('[data-test="site-news-empty"]').exists()).toBe(true)
  })

  it('пустой ответ говорит «новых нет»', async () => {
    useAuthStore().setAuth(makeUser(true), 'token')
    mocks.listObjectSiteNews.mockResolvedValue({ items: [], total: 0 })

    const wrapper = mountPage()
    await flushPromises()

    expect(wrapper.get('[data-test="site-news-empty"]').text()).toContain('Новых объектов нет')
  })

  it('усечённый список честно говорит, сколько показано', async () => {
    useAuthStore().setAuth(makeUser(true), 'token')
    mocks.listObjectSiteNews.mockResolvedValue({ items: [ITEM], total: 345 })

    const wrapper = mountPage()
    await flushPromises()

    expect(wrapper.get('[data-test="site-news-total"]').text()).toContain('345')
    expect(wrapper.get('[data-test="site-news-partial"]').text()).toContain(
      'Показаны первые 1 из 345',
    )
  })
})

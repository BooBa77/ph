import { flushPromises, mount } from '@vue/test-utils'
import { RouterLinkStub } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { ContactPerson, TripMate } from '@/api/contacts'
import TripMatesSection from '@/components/contacts/TripMatesSection.vue'

/**
 * «Одногруппники» (30.11.2026).
 *
 * Проверяем то, что видно и нажимается: список с числом совместных
 * походов, исключение в два клика, возврат исключённого и пустое
 * состояние. Само правило «оба `going` и поход завершён» живёт на
 * сервере и проверено в `backend/test/contacts.e2e-spec.ts` — здесь
 * его не дублируем.
 */
vi.mock('@/api/contacts', () => ({
  listTripMates: vi.fn(),
  excludeTripMate: vi.fn(),
  restoreTripMate: vi.fn(),
}))

import * as api from '@/api/contacts'

const mocked = vi.mocked(api)

function makeMate(overrides: Partial<TripMate> = {}): TripMate {
  return {
    userId: 'u-1',
    displayName: 'Анна',
    avatarUrl: null,
    tripsCount: 2,
    lastTripAt: '2026-11-22T07:40:00.000Z',
    ...overrides,
  }
}

function makePerson(overrides: Partial<ContactPerson> = {}): ContactPerson {
  return { userId: 'u-2', displayName: 'Борис', avatarUrl: null, ...overrides }
}

function mountSection(open = true) {
  return mount(TripMatesSection, {
    props: { open },
    global: { stubs: { RouterLink: RouterLinkStub } },
  })
}

describe('TripMatesSection — одногруппники', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocked.excludeTripMate.mockResolvedValue(undefined)
    mocked.restoreTripMate.mockResolvedValue(undefined)
  })

  it('показывает одногруппников и число совместных походов', async () => {
    mocked.listTripMates.mockResolvedValue({ mates: [makeMate()], excluded: [] })

    const wrapper = mountSection()
    await flushPromises()

    expect(wrapper.get('[data-test="trip-mates-count"]').text()).toBe('1')
    expect(wrapper.get('[data-test="trip-mate"]').text()).toContain('Анна')
    expect(wrapper.get('[data-test="trip-mate-meta"]').text()).toBe('2 похода вместе')
    expect(wrapper.find('[data-test="trip-mates-empty"]').exists()).toBe(false)

    // Ручного добавления нет — в секции только «Исключить».
    expect(wrapper.find('[data-test="trip-mates-exclude"]').exists()).toBe(true)
    expect(wrapper.text()).not.toContain('Добавить')

    // Длинного пояснения над списком больше нет (заказчик, 30.11.2026).
    expect(wrapper.find('[data-test="trip-mates-hint"]').exists()).toBe(false)
  })

  it('исключение — в два клика, и человек уходит из списка', async () => {
    mocked.listTripMates
      .mockResolvedValueOnce({ mates: [makeMate()], excluded: [] })
      .mockResolvedValueOnce({ mates: [], excluded: [makePerson()] })

    const wrapper = mountSection()
    await flushPromises()

    const button = wrapper.get('[data-test="trip-mates-exclude"]')
    await button.trigger('click')

    // Первый клик только спрашивает: «Точно?»
    expect(button.text()).toBe('Точно?')
    expect(mocked.excludeTripMate).not.toHaveBeenCalled()

    await button.trigger('click')
    await flushPromises()

    expect(mocked.excludeTripMate).toHaveBeenCalledWith('u-1')
    expect(wrapper.find('[data-test="trip-mate"]').exists()).toBe(false)
    expect(wrapper.get('[data-test="trip-mates-notice"]').text()).toContain('больше не')
    // Исключённый не исчез бесследно: он в блоке «Исключённые» с «Вернуть».
    expect(wrapper.get('[data-test="trip-mates-excluded"]').text()).toContain('Борис')
  })

  it('«Вернуть» снимает исключение и возвращает человека в список', async () => {
    mocked.listTripMates
      .mockResolvedValueOnce({ mates: [], excluded: [makePerson()] })
      .mockResolvedValueOnce({ mates: [makeMate()], excluded: [] })

    const wrapper = mountSection()
    await flushPromises()

    expect(wrapper.get('[data-test="trip-mates-excluded-item"]').text()).toContain('Борис')

    await wrapper.get('[data-test="trip-mates-restore"]').trigger('click')
    await flushPromises()

    expect(mocked.restoreTripMate).toHaveBeenCalledWith('u-2')
    expect(wrapper.get('[data-test="trip-mate"]').text()).toContain('Анна')
    expect(wrapper.find('[data-test="trip-mates-excluded"]').exists()).toBe(false)
    expect(wrapper.get('[data-test="trip-mates-notice"]').text()).toContain('снова')
  })

  it('пустой список объясняет, откуда берутся люди', async () => {
    mocked.listTripMates.mockResolvedValue({ mates: [], excluded: [] })

    const wrapper = mountSection()
    await flushPromises()

    expect(wrapper.get('[data-test="trip-mates-empty"]').text()).toContain(
      'появятся сами',
    )
  })

  it('ошибка загрузки не прячет секцию', async () => {
    mocked.listTripMates.mockRejectedValue(new Error('нет связи'))

    const wrapper = mountSection()
    await flushPromises()

    expect(wrapper.get('[data-test="trip-mates-error"]').text()).toContain(
      'Не удалось загрузить',
    )
  })

  it('свёрнутость приходит пропсом, клик просит родителя переключить', async () => {
    mocked.listTripMates.mockResolvedValue({ mates: [], excluded: [] })

    const wrapper = mountSection(false)
    await flushPromises()

    const section = wrapper.get('[data-test="contacts-trip-mates"]')
      .element as HTMLDetailsElement
    expect(section.open).toBe(false)

    await wrapper.get('[data-test="contacts-trip-mates"]').trigger('toggle')
    expect(wrapper.emitted('toggle')).toHaveLength(1)
  })
})

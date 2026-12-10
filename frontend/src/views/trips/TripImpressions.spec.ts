import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ApiError } from '@/api/errors'
import TripImpressions from '@/views/trips/TripImpressions.vue'

/**
 * Секция «Впечатления» (12.12.2026, `almanac.md` §7).
 *
 * Решения заказчика, которые здесь закреплены:
 *
 * 1. одно сообщение на участника — повтор «Отправить» дописывает то же;
 * 2. форма — «твои впечатления», чат без вставки картинок;
 * 3. гостю секции нет: он читает только собранный снимок альманаха;
 * 4. метка честная: «появится после пересборки» до неё и «в альманахе»
 *    после.
 */
const mocks = vi.hoisted(() => ({
  getTripImpressions: vi.fn(),
  saveTripImpression: vi.fn(),
}))

vi.mock('@/api/diary', () => ({
  getTripImpressions: mocks.getTripImpressions,
  saveTripImpression: mocks.saveTripImpression,
}))

function makeImpressions(overrides: Record<string, unknown> = {}) {
  return {
    tripId: '679',
    canWrite: true,
    canManage: false,
    snapshotBuiltAt: '2026-12-12T09:00:00.000Z',
    mine: null,
    ...overrides,
  }
}

function impression(body: string, inSnapshot = false) {
  return {
    id: 'i-1',
    body,
    createdAt: '2026-12-12T10:00:00.000Z',
    updatedAt: '2026-12-12T10:00:00.000Z',
    inSnapshot,
  }
}

async function mountSection(payload = makeImpressions()) {
  mocks.getTripImpressions.mockResolvedValue(payload)

  const wrapper = mount(TripImpressions, {
    props: { tripId: '679', liveVersion: 0 },
  })
  await flushPromises()

  return wrapper
}

/** `<details>` в jsdom не переключается кликом — ставим open сами. */
async function toggle(wrapper: ReturnType<typeof mount>): Promise<void> {
  const section = wrapper.get('[data-test="trip-impressions"]')
  ;(section.element as HTMLDetailsElement).open = true
  await section.trigger('toggle')
  await flushPromises()
}

enableAutoUnmount(afterEach)

describe('секция «Впечатления»', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    window.localStorage.clear()
  })

  it('гость секции не видит: его впечатления — только в снимке альманаха', async () => {
    const wrapper = await mountSection(makeImpressions({ canWrite: false }))

    expect(wrapper.find('[data-test="trip-impressions"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="impressions-input"]').exists()).toBe(false)
  })

  it('участник пишет «твои впечатления»: одно сообщение, без картинок', async () => {
    mocks.saveTripImpression.mockResolvedValue(
      makeImpressions({ mine: impression('Спасибо за поход!') }),
    )

    const wrapper = await mountSection()
    await toggle(wrapper)

    expect(wrapper.get('[data-test="impressions-input"]').text()).toBe('')
    // Подпись поля — как просил заказчик.
    expect(wrapper.text()).toContain('твои впечатления')
    // Форма без вставки картинок: ни file-input, ни кнопки фото.
    expect(wrapper.find('input[type="file"]').exists()).toBe(false)

    await wrapper.get('[data-test="impressions-input"]').setValue('Спасибо за поход!')
    await wrapper.get('[data-test="impressions-save"]').trigger('click')
    await flushPromises()

    expect(mocks.saveTripImpression).toHaveBeenCalledWith(
      '679',
      'Спасибо за поход!',
    )
    // Уже сохранённое — «Сохранить», а не «Отправить».
    expect(wrapper.get('[data-test="impressions-save"]').text()).toContain(
      'Сохранить',
    )
    expect(wrapper.get('[data-test="impressions-status"]').text()).toContain(
      'появится после пересборки',
    )
  })

  it('сохранённое впечатление заполняет поле и помечается «в альманахе»', async () => {
    const wrapper = await mountSection(
      makeImpressions({ mine: impression('Итоги и благодарности.', true) }),
    )
    await toggle(wrapper)

    expect(
      (wrapper.get('[data-test="impressions-input"]').element as HTMLTextAreaElement)
        .value,
    ).toBe('Итоги и благодарности.')
    expect(wrapper.get('[data-test="impressions-status"]').text()).toContain(
      'в альманахе',
    )
  })

  it('живое событие перечитывает секцию: чужая пересборка меняет метку', async () => {
    const wrapper = await mountSection(
      makeImpressions({ mine: impression('Итоги.', false) }),
    )
    expect(wrapper.text()).toContain('появится после пересборки')

    mocks.getTripImpressions.mockResolvedValue(
      makeImpressions({ mine: impression('Итоги.', true) }),
    )
    await wrapper.setProps({ liveVersion: 1 })
    await flushPromises()

    expect(wrapper.get('[data-test="impressions-status"]').text()).toContain(
      'в альманахе',
    )
  })

  it('ошибка сохранения объясняется словами', async () => {
    mocks.saveTripImpression.mockRejectedValue(
      new ApiError(400, 'Впечатление не может быть пустым'),
    )

    const wrapper = await mountSection()
    await toggle(wrapper)

    await wrapper.get('[data-test="impressions-input"]').setValue('Текст')
    await wrapper.get('[data-test="impressions-save"]').trigger('click')
    await flushPromises()

    expect(wrapper.get('[data-test="impressions-save-error"]').text()).toContain(
      'не может быть пустым',
    )
  })
})

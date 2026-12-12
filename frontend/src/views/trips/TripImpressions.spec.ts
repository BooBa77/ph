import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ApiError } from '@/api/errors'
import TripImpressions from '@/views/trips/TripImpressions.vue'

/**
 * «твои впечатления» — поле внутри Альманаха (12.12.2026).
 *
 * Решения заказчика, которые здесь закреплены:
 *
 * 1. отдельной секции «Впечатления» нет — это блок внутри альманаха,
 *    без своего `<details>` и состояния свёрнутости;
 * 2. одно сообщение на участника — повтор «Сохранить» дописывает то же;
 * 3. форма — «твои впечатления», чат без вставки картинок;
 * 4. гость поля не видит: чужие впечатления он читает в альманахе;
 * 5. после сохранения блок сообщает родителю (`saved`), чтобы тот
 *    перечитал альманах — впечатление публикуется без пересборки.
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

async function mountBlock(payload = makeImpressions()) {
  mocks.getTripImpressions.mockResolvedValue(payload)

  const wrapper = mount(TripImpressions, {
    props: { tripId: '679', liveVersion: 0 },
  })
  await flushPromises()

  return wrapper
}

enableAutoUnmount(afterEach)

describe('поле «твои впечатления» в Альманахе', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    window.localStorage.clear()
  })

  it('это блок, а не секция: без <details> и заголовка', async () => {
    const wrapper = await mountBlock()

    const block = wrapper.get('[data-test="trip-impressions"]')
    expect(block.element.tagName).toBe('DIV')
    expect(wrapper.find('details').exists()).toBe(false)
    expect(wrapper.text()).not.toContain('Впечатления')
  })

  it('гость поля не видит: его впечатления — только в альманахе', async () => {
    const wrapper = await mountBlock(makeImpressions({ canWrite: false }))

    expect(wrapper.find('[data-test="trip-impressions"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="impressions-input"]').exists()).toBe(false)
  })

  it('участник пишет «твои впечатления»: одно сообщение, без картинок', async () => {
    mocks.saveTripImpression.mockResolvedValue(
      makeImpressions({ mine: impression('Спасибо за поход!', true) }),
    )

    const wrapper = await mountBlock()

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
    // Публикуется сразу: метка «в альманахе», а не «после пересборки».
    expect(wrapper.get('[data-test="impressions-status"]').text()).toContain(
      'в альманахе',
    )
    // Родитель перечитает альманах по этому сигналу.
    expect(wrapper.emitted('saved')).toHaveLength(1)
    // Уже сохранённое — «Сохранить», а не «Отправить».
    expect(wrapper.get('[data-test="impressions-save"]').text()).toContain(
      'Сохранить',
    )
  })

  it('сохранённое впечатление заполняет поле и помечается «в альманахе»', async () => {
    const wrapper = await mountBlock(
      makeImpressions({ mine: impression('Итоги и благодарности.', true) }),
    )

    expect(
      (wrapper.get('[data-test="impressions-input"]').element as HTMLTextAreaElement)
        .value,
    ).toBe('Итоги и благодарности.')
    expect(wrapper.get('[data-test="impressions-status"]').text()).toContain(
      'в альманахе',
    )
  })

  it('живое событие перечитывает блок: чужая правка обновляет метку', async () => {
    const wrapper = await mountBlock(
      makeImpressions({ mine: impression('Итоги.', true) }),
    )
    expect(wrapper.get('[data-test="impressions-status"]').text()).toContain(
      'в альманахе',
    )

    mocks.getTripImpressions.mockResolvedValue(
      makeImpressions({ mine: impression('Итоги.', false) }),
    )
    await wrapper.setProps({ liveVersion: 1 })
    await flushPromises()

    expect(wrapper.get('[data-test="impressions-status"]').text()).toContain(
      'публикуется',
    )
  })

  it('ошибка сохранения объясняется словами', async () => {
    mocks.saveTripImpression.mockRejectedValue(
      new ApiError(400, 'Впечатление не может быть пустым'),
    )

    const wrapper = await mountBlock()

    await wrapper.get('[data-test="impressions-input"]').setValue('Текст')
    await wrapper.get('[data-test="impressions-save"]').trigger('click')
    await flushPromises()

    expect(wrapper.get('[data-test="impressions-save-error"]').text()).toContain(
      'не может быть пустым',
    )
  })
})

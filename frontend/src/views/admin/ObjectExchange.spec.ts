import { createPinia, setActivePinia } from 'pinia'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { User } from '@/api/types'
import { useAuthStore } from '@/stores/auth'
import ObjectExchange from '@/views/admin/ObjectExchange.vue'

/**
 * «Объекты: обмен XLSX» (04.12.2026).
 *
 * Экран-обмен: скачать книгу, выбрать файл, увидеть план и применить.
 * Проверяем контракт, который нельзя увидеть в коде: без «Проверить»
 * кнопка записи недоступна, а итоги плана и отчёт показываются админу.
 */
const mocks = vi.hoisted(() => ({
  exportObjectsXlsx: vi.fn(),
  previewObjectsImport: vi.fn(),
  applyObjectsImport: vi.fn(),
}))

vi.mock('@/api/objects', () => ({
  exportObjectsXlsx: mocks.exportObjectsXlsx,
  previewObjectsImport: mocks.previewObjectsImport,
  applyObjectsImport: mocks.applyObjectsImport,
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

const PREVIEW = {
  sheet: 'Объекты',
  totals: { rows: 12, create: 1, update: 1, unchanged: 10, skip: 0, error: 0 },
  items: [
    {
      rowNumber: 2,
      status: 'update' as const,
      name: 'Коротой',
      targetId: '10',
      changes: [{ field: 'Широта', from: '51.97', to: '51.976397' }],
      errors: [],
    },
    {
      rowNumber: 3,
      status: 'create' as const,
      name: 'Новая вершина',
      targetId: null,
      changes: [],
      errors: [],
    },
  ],
}

/** Положить файл в скрытый input: в jsdom `files` только для чтения. */
async function chooseFile(wrapper: ReturnType<typeof mount>): Promise<void> {
  const input = wrapper.find('[data-test="objects-file"]')
  const file = new File(['xlsx'], 'objects.xlsx', {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  })
  Object.defineProperty(input.element, 'files', {
    value: [file],
    configurable: true,
  })
  await input.trigger('change')
}

describe('ObjectExchange', () => {
  enableAutoUnmount(afterEach)

  beforeEach(() => {
    setActivePinia(createPinia())
    mocks.exportObjectsXlsx.mockReset()
    mocks.previewObjectsImport.mockReset()
    mocks.applyObjectsImport.mockReset()
  })

  it('не-админу не показывает обмен', () => {
    useAuthStore().setAuth(makeUser(false), 'token')
    const wrapper = mount(ObjectExchange)

    expect(wrapper.find('[data-test="objects-forbidden"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="objects-export"]').exists()).toBe(false)
  })

  it('после проверки показывает план и применяет файл', async () => {
    useAuthStore().setAuth(makeUser(true), 'token')
    mocks.previewObjectsImport.mockResolvedValue(PREVIEW)
    mocks.applyObjectsImport.mockResolvedValue({
      created: 1,
      updated: 1,
      unchanged: 10,
      skipped: 0,
      errors: 0,
    })

    const wrapper = mount(ObjectExchange)
    await chooseFile(wrapper)

    // До проверки кнопки записи нет вовсе: «применить» без плана — вслепую.
    expect(wrapper.find('[data-test="objects-apply"]').exists()).toBe(false)

    await wrapper.find('[data-test="objects-preview"]').trigger('click')
    await flushPromises()

    expect(mocks.previewObjectsImport).toHaveBeenCalledTimes(1)
    expect(wrapper.find('[data-test="objects-preview-result"]').exists()).toBe(true)
    expect(wrapper.text()).toContain('Применить (2)')

    const apply = wrapper.find('[data-test="objects-apply"]')
    expect(apply.attributes('disabled')).toBeUndefined()

    await apply.trigger('click')
    await flushPromises()

    expect(mocks.applyObjectsImport).toHaveBeenCalledTimes(1)
    expect(wrapper.find('[data-test="objects-report"]').text()).toContain('Создано: 1')
  })
})

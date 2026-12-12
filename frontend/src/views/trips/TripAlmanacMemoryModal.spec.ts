import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { defineComponent, h } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import TripAlmanacMemoryModal from '@/views/trips/TripAlmanacMemoryModal.vue'

/**
 * Модалка воспоминания (12.12.2026): кнопка «Изображение» как в Дневнике
 * и общий лимит 10 изображений на человека на поход.
 *
 * У нового воспоминания id ещё нет, поэтому файлы выбираются здесь и уходят
 * после «Отправить»; одиннадцатое фото не предлагается — кнопка гаснет,
 * счётчик и текст лимита видны.
 */
const MarkdownEditorStub = defineComponent({
  name: 'MarkdownEditor',
  props: {
    modelValue: { type: String, default: '' },
  },
  emits: ['update:modelValue'],
  setup() {
    return () => h('div', { 'data-test': 'md-editor' })
  },
})

const mountOptions = {
  global: {
    stubs: {
      MarkdownEditor: MarkdownEditorStub,
      // Иконка — SVG монолита; в тесте достаточно заглушки.
      SidebarIcon: true,
    },
  },
}

enableAutoUnmount(afterEach)

function setFiles(input: HTMLElement, files: File[]): void {
  Object.defineProperty(input, 'files', {
    value: files,
    configurable: true,
  })
}

describe('TripAlmanacMemoryModal: фото воспоминания', () => {
  beforeEach(() => {
    // jsdom не умеет ObjectURL: превью в тесте — предсказуемый blob-адрес.
    Object.defineProperty(URL, 'createObjectURL', {
      value: vi.fn(() => 'blob:photo'),
      configurable: true,
    })
    Object.defineProperty(URL, 'revokeObjectURL', {
      value: vi.fn(),
      configurable: true,
    })
  })

  it('рисует кнопку «Изображение» с multiple и image/*', () => {
    const wrapper = mount(TripAlmanacMemoryModal, {
      props: { photoCount: 0, photoLimit: 10 },
      ...mountOptions,
    })

    const input = wrapper.get('[data-test="almanac-memory-photo-input"]')
    expect(input.attributes('type')).toBe('file')
    expect(input.attributes('multiple')).toBeDefined()
    expect(input.attributes('accept')).toBe('image/*')
    expect(wrapper.find('[data-test="almanac-memory-photo"]').exists()).toBe(true)
    expect(
      wrapper.get('[data-test="almanac-memory-photo-count"]').text(),
    ).toContain('0 из 10')
  })

  it('на исчерпанном лимите кнопка гаснет, текст объясняет почему', async () => {
    const wrapper = mount(TripAlmanacMemoryModal, {
      props: { photoCount: 10, photoLimit: 10 },
      ...mountOptions,
    })

    const button = wrapper.get('[data-test="almanac-memory-photo"]')
    expect(button.attributes('disabled')).toBeDefined()
    expect(
      wrapper.get('[data-test="almanac-memory-photo-count"]').text(),
    ).toContain('Лимит на поход исчерпан')

    await button.trigger('click')
    // Клик по выключенной кнопке файловый диалог не открывает.
    expect(button.attributes('disabled')).toBeDefined()
  })

  it('выбранное фото показывает превью и уходит с «Отправить»', async () => {
    const wrapper = mount(TripAlmanacMemoryModal, {
      props: { photoCount: 2, photoLimit: 10 },
      ...mountOptions,
    })

    const file = new File(['image'], 'photo.jpg', { type: 'image/jpeg' })
    const input = wrapper.get('[data-test="almanac-memory-photo-input"]')
    setFiles(input.element as HTMLElement, [file])
    await input.trigger('change')

    expect(wrapper.findAll('[data-test="almanac-memory-photo-preview"]')).toHaveLength(1)
    expect(
      wrapper.get('[data-test="almanac-memory-photo-count"]').text(),
    ).toContain('3 из 10')

    // Текст без фото отправить нельзя, с текстом — можно.
    wrapper.findComponent(MarkdownEditorStub).vm.$emit('update:modelValue', 'Было здорово')
    await flushPromises()
    await wrapper.get('[data-test="almanac-memory-save"]').trigger('click')

    expect(wrapper.emitted('save')).toEqual([
      [
        {
          place: { placement: 'after' },
          body: 'Было здорово',
          files: [file],
        },
      ],
    ])
  })

  it('лишние файлы не берёт и объясняет лимит', async () => {
    const wrapper = mount(TripAlmanacMemoryModal, {
      props: { photoCount: 9, photoLimit: 10 },
      ...mountOptions,
    })

    const first = new File(['one'], 'one.jpg', { type: 'image/jpeg' })
    const second = new File(['two'], 'two.jpg', { type: 'image/jpeg' })
    const input = wrapper.get('[data-test="almanac-memory-photo-input"]')
    setFiles(input.element as HTMLElement, [first, second])
    await input.trigger('change')

    expect(wrapper.findAll('[data-test="almanac-memory-photo-preview"]')).toHaveLength(1)
    expect(
      wrapper.get('[data-test="almanac-memory-photo-error"]').text(),
    ).toContain('Добавлены только 1')

    // Одно фото убрали — кнопка снова доступна, лимит не израсходован.
    await wrapper.get('[data-test="almanac-memory-photo-remove"]').trigger('click')

    expect(wrapper.findAll('[data-test="almanac-memory-photo-preview"]')).toHaveLength(0)
    expect(
      wrapper.get('[data-test="almanac-memory-photo"]').attributes('disabled'),
    ).toBeUndefined()
  })

  it('место вставки выбирается в модалке; «после» — итоги и благодарности', () => {
    const wrapper = mount(TripAlmanacMemoryModal, {
      props: { entries: [], dayCount: 3, photoCount: 0, photoLimit: 10 },
      ...mountOptions,
    })

    const place = wrapper.get('[data-test="almanac-memory-place"]')
    // По умолчанию — «после похода».
    expect((place.element as HTMLSelectElement).value).toBe('after')
    expect(place.text()).toContain('После похода — итоги и благодарности')
    expect(place.text()).toContain('День 1')

    // Для «после» — свой плейсхолдер.
    expect(wrapper.findComponent(MarkdownEditorStub).attributes('placeholder')).toBe(
      'Итоги, благодарности…',
    )
  })

  it('занятый слот открывается для дописывания', async () => {
    const wrapper = mount(TripAlmanacMemoryModal, {
      props: {
        entries: [
          {
            id: 'm-2',
            kind: 'memory',
            body: 'Второй день: дошли до озера.',
            createdAt: '2026-12-12T10:00:00.000Z',
            updatedAt: '2026-12-12T10:00:00.000Z',
            placement: 'day',
            dayIndex: 2,
            author: { userId: 'u-1', displayName: 'Анна', avatarUrl: null },
            photos: [],
            canEdit: true,
            canDelete: false,
          },
        ],
        dayCount: 3,
        photoCount: 0,
        photoLimit: 10,
      },
      ...mountOptions,
    })

    await wrapper.get('[data-test="almanac-memory-place"]').setValue('day:2')

    // Текст слота подставлен, кнопка — «Сохранить», а не «Отправить».
    expect(wrapper.findComponent(MarkdownEditorStub).props('modelValue')).toBe(
      'Второй день: дошли до озера.',
    )
    expect(wrapper.get('[data-test="almanac-memory-save"]').text()).toBe(
      'Сохранить',
    )

    await wrapper.get('[data-test="almanac-memory-save"]').trigger('click')

    expect(wrapper.emitted('save')?.[0]?.[0]).toEqual({
      place: { placement: 'day', dayIndex: 2 },
      body: 'Второй день: дошли до озера.',
      files: [],
    })
  })
})

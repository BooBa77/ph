import { createPinia, setActivePinia } from 'pinia'
import { flushPromises, mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import ConversationSection from '@/components/messages/ConversationSection.vue'
import { useConversationsStore } from '@/stores/conversations'
import type { Conversation } from '@/types/conversations'
import type { TripMessage } from '@/types/trips'

const {
  listConversations,
  listConversationMessages,
  sendConversationMessage,
  markConversationRead,
  setConversationHidden,
  subscribeConversationEvents,
  listObjectsByIds,
  listUsersByIds,
} = vi.hoisted(() => ({
  listConversations: vi.fn(),
  listConversationMessages: vi.fn(),
  sendConversationMessage: vi.fn(),
  markConversationRead: vi.fn(),
  setConversationHidden: vi.fn(),
  subscribeConversationEvents: vi.fn(),
  listObjectsByIds: vi.fn(),
  listUsersByIds: vi.fn(),
}))

vi.mock('vue-router', () => ({
  RouterLink: {
    name: 'RouterLink',
    props: ['to'],
    template: '<a><slot /></a>',
  },
}))
vi.mock('@/api/conversations', () => ({
  getConversation: vi.fn(),
  listConversations,
  listConversationMessages,
  sendConversationMessage,
  markConversationRead,
  setConversationHidden,
}))
vi.mock('@/api/events', () => ({ subscribeConversationEvents }))
vi.mock('@/api/objects', () => ({ listObjectsByIds }))
vi.mock('@/api/users', () => ({ listUsersByIds }))
vi.mock('@/stores/auth', () => ({
  useAuthStore: () => ({ user: { id: 'me' } }),
}))

function message(id: string, overrides: Partial<TripMessage> = {}): TripMessage {
  return {
    id,
    senderId: 'peer',
    senderName: 'Борис',
    senderAvatarUrl: null,
    body: `сообщение ${id}`,
    isSystem: false,
    createdAt: '2026-12-02T09:00:00.000Z',
    action: null,
    ...overrides,
  }
}

function conversation(overrides: Partial<Conversation> = {}): Conversation {
  return {
    id: '7',
    kind: 'direct',
    tripId: null,
    title: 'Борис',
    tripTitle: null,
    peer: { id: 'peer', displayName: 'Борис', avatarUrl: null },
    lastMessage: message('10'),
    lastMessagePreview: 'Борис: привет',
    unreadCount: 0,
    muted: false,
    hidden: false,
    peerLastReadAt: null,
    othersLastReadAt: null,
    myLastReadAt: null,
    ...overrides,
  }
}

let wrapper: VueWrapper | null = null

function mountSection(
  rows: Conversation[],
  options: { open?: boolean; expandedId?: string | null } = {},
) {
  const pinia = createPinia()
  setActivePinia(pinia)

  /**
   * Строки кладём в стор: скрытие и прочтение правят строку **там**, иначе
   * переданная в проп копия не изменится, как это случилось бы в колонке.
   */
  const store = useConversationsStore()
  store.rows = rows

  wrapper = mount(ConversationSection, {
    props: {
      rows: store.rows,
      open: options.open ?? true,
      expandedId: options.expandedId ?? null,
      testPrefix: 'rail',
    },
    global: { plugins: [pinia] },
  })

  return wrapper
}

beforeEach(() => {
  vi.clearAllMocks()
  setActivePinia(createPinia())
  subscribeConversationEvents.mockReturnValue(() => undefined)
  markConversationRead.mockResolvedValue(undefined)
  setConversationHidden.mockResolvedValue(undefined)
  listConversations.mockResolvedValue({ conversations: [] })
  listConversationMessages.mockResolvedValue({
    messages: [message('1'), message('2'), message('3')],
    hasMore: false,
  })
  listObjectsByIds.mockResolvedValue([])
  listUsersByIds.mockResolvedValue([])
  sendConversationMessage.mockResolvedValue(message('4'))
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
})

describe('ConversationSection — раздел «Сообщения»', () => {
  it('показывает все p2p, включая прочитанные, и считает непрочитанные чаты', () => {
    const section = mountSection([
      conversation({ id: '1', unreadCount: 3 }),
      conversation({ id: '2', unreadCount: 0 }),
      conversation({ id: '3', unreadCount: 1 }),
    ])

    expect(section.findAll('[data-test^="rail-chat-toggle-"]')).toHaveLength(3)
    // Счётчик секции — два непрочитанных чата, а не четыре сообщения.
    expect(section.get('[data-test="rail-count-messages"]').text()).toBe('2')
    // У строки — число сообщений.
    expect(section.get('[data-test="rail-chat-unread-1"]').text()).toBe('3')
    expect(section.find('[data-test="rail-chat-unread-2"]').exists()).toBe(false)
  })

  it('свёрнутая секция прячет строки, счётчик остаётся', () => {
    const section = mountSection([conversation({ id: '1', unreadCount: 1 })], {
      open: false,
    })

    expect(section.find('[data-test="rail-chat-1"]').exists()).toBe(false)
    expect(section.get('[data-test="rail-count-messages"]').text()).toBe('1')
  })

  it('раскрытая строка грузит последние три сообщения и читает чат', async () => {
    const section = mountSection([conversation({ id: '7', unreadCount: 2 })], {
      expandedId: '7',
    })
    await flushPromises()

    expect(listConversationMessages).toHaveBeenCalledWith('7', { limit: 3 })
    expect(section.findAll('[data-test="rail-chat-body-7"] li')).toHaveLength(3)
    // Раскрыл и видно — прочитал: отметка ушла, счётчик обнулился.
    expect(markConversationRead).toHaveBeenCalledWith('7')
  })

  it('крестик есть только у прочитанного и скрывает чат', async () => {
    const section = mountSection([
      conversation({ id: '1', unreadCount: 0 }),
      conversation({ id: '2', unreadCount: 2 }),
    ])

    expect(section.find('[data-test="rail-chat-hide-1"]').exists()).toBe(true)
    expect(section.find('[data-test="rail-chat-hide-2"]').exists()).toBe(false)

    await section.get('[data-test="rail-chat-hide-1"]').trigger('click')
    await flushPromises()

    expect(setConversationHidden).toHaveBeenCalledWith('1', true)
    // Скрытый прочитанный исчезает из списка.
    expect(section.find('[data-test="rail-chat-1"]').exists()).toBe(false)
  })

  it('у раскрытой строки крестика нет — сворачивание не скрывает чат', async () => {
    const section = mountSection([conversation({ id: '1', unreadCount: 0 })], {
      expandedId: '1',
    })
    await flushPromises()

    expect(section.find('[data-test="rail-chat-hide-1"]').exists()).toBe(false)
    section.unmount()

    // Свёрнутая строка того же чата крестик показывает — скрывать можно
    // только после сворачивания.
    const collapsed = mountSection([conversation({ id: '1', unreadCount: 0 })])
    expect(collapsed.find('[data-test="rail-chat-hide-1"]').exists()).toBe(true)
    expect(setConversationHidden).not.toHaveBeenCalled()
  })

  it('скрытый чат с непрочитанным остаётся видимым', () => {
    const section = mountSection([
      conversation({ id: '1', hidden: true, unreadCount: 2 }),
    ])

    expect(section.find('[data-test="rail-chat-1"]').exists()).toBe(true)
    expect(section.get('[data-test="rail-count-messages"]').text()).toBe('1')
  })

  it('быстрый ответ отправляет сообщение и оставляет чат прочитанным', async () => {
    const section = mountSection([conversation({ id: '7', unreadCount: 1 })], {
      expandedId: '7',
    })
    await flushPromises()

    const input = section.get('[data-test="rail-chat-reply-input-7"]')
    await input.setValue('на связи')

    await section.get('[data-test="rail-chat-body-7"] form').trigger('submit')
    await flushPromises()

    expect(sendConversationMessage).toHaveBeenCalledWith('7', 'на связи')
    // Ответил — прочитал: счётчик непрочитанных не вернулся.
    expect(markConversationRead).toHaveBeenCalledWith('7')
    expect(section.find('[data-test="rail-count-messages"]').exists()).toBe(false)
  })

  it('пустой список не рисует раздел', () => {
    const section = mountSection([])

    expect(section.find('[data-test="rail-section-messages"]').exists()).toBe(false)
  })
})

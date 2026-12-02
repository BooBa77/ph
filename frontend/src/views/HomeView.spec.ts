import { createPinia, setActivePinia } from 'pinia'
import { mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import HomeView from '@/views/HomeView.vue'
import { useAuthStore } from '@/stores/auth'
import { useConversationsStore } from '@/stores/conversations'
import type { Conversation } from '@/types/conversations'

/**
 * Главная и секция «Сообщения» (02.12.2026).
 *
 * Заказчик: на телефоне конверт в углу мешает, когда всё прочитано.
 * Поэтому прочитанные диалоги живут секцией на Главной — она доступна
 * всегда, даже без непрочитанных. На десктопе секция скрыта классом
 * `xl:hidden`: там тот же список стоит правой колонкой.
 *
 * Сам `ConversationSection` подменён заглушкой: его строку, раскрытие
 * и счётчики проверяют `ConversationSection.spec.ts` и `MobileMessages`.
 * Здесь важно, что секция есть, получает все диалоги и не зависит от
 * непрочитанного.
 */
const SectionStub = {
  name: 'ConversationSection',
  props: {
    rows: { type: Array, default: () => [] },
    open: { type: Boolean, default: false },
    expandedId: { type: String, default: null },
    testPrefix: { type: String, default: '' },
  },
  emits: ['toggle', 'expand'],
  template: '<div data-test="home-messages-section" />',
}

function conversation(overrides: Partial<Conversation> = {}): Conversation {
  return {
    id: '7',
    kind: 'direct',
    tripId: null,
    title: 'Борис',
    tripTitle: null,
    peer: { id: 'peer', displayName: 'Борис', avatarUrl: null },
    lastMessage: null,
    lastMessagePreview: null,
    unreadCount: 0,
    muted: false,
    hidden: false,
    peerLastReadAt: null,
    othersLastReadAt: null,
    myLastReadAt: null,
    ...overrides,
  }
}

function mountHome() {
  const pinia = createPinia()
  setActivePinia(pinia)

  const auth = useAuthStore()
  auth.user = {
    id: 'me',
    displayName: 'Я',
    location: null,
    avatarUrl: null,
    gender: 'm',
    isVegetarian: false,
    allergies: null,
    sportExperience: null,
    paymentDetails: null,
    paymentBank: null,
    isAdmin: false,
  }

  const feed = useConversationsStore()
  feed.rows = [conversation()]

  return {
    feed,
    wrapper: mount(HomeView, {
      global: {
        plugins: [pinia],
        stubs: { ConversationSection: SectionStub },
      },
    }),
  }
}

describe('HomeView — секция «Сообщения»', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    window.localStorage.clear()
  })

  it('показывает секцию «Сообщения» и все диалоги, даже прочитанные', () => {
    const { wrapper } = mountHome()

    const section = wrapper.get('[data-test="home-messages"]')
    expect(section.classes()).toContain('xl:hidden')

    const list = wrapper.getComponent({ name: 'ConversationSection' })
    expect(list.props('rows')).toHaveLength(1)
    expect(list.props('rows')[0].unreadCount).toBe(0)
    expect(list.props('open')).toBe(true)
    expect(list.props('testPrefix')).toBe('home-messages')
  })

  it('секция остаётся при нуле непрочитанных', () => {
    const { wrapper } = mountHome()

    expect(wrapper.find('[data-test="home-messages-section"]').exists()).toBe(true)
  })

  it('секция сворачивается и помнит это в общем ключе', async () => {
    const { wrapper } = mountHome()
    const list = wrapper.getComponent({ name: 'ConversationSection' })

    expect(list.props('open')).toBe(true)

    list.vm.$emit('toggle')
    await wrapper.vm.$nextTick()

    expect(list.props('open')).toBe(false)
    expect(window.localStorage.getItem('ph.notifications.section.messages.open')).toBe('0')
  })

  it('без входа секции нет', () => {
    const pinia = createPinia()
    setActivePinia(pinia)

    const wrapper = mount(HomeView, {
      global: {
        plugins: [pinia],
        stubs: { ConversationSection: SectionStub },
      },
    })

    expect(wrapper.find('[data-test="home-messages"]').exists()).toBe(false)
  })
})

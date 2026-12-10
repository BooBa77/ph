import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'

import { ApiError } from '@/api/errors'
import { useConversationsStore } from '@/stores/conversations'
import { useOfflineStore } from '@/stores/offline'
import type { Conversation } from '@/types/conversations'
import type { TripMessage } from '@/types/trips'
import ConversationThread from '@/components/messages/ConversationThread.vue'

/**
 * Общее тело переписки (01.12.2026).
 *
 * Компонент живёт в двух местах — на экране `/messages/:id` и в профиле
 * человека. Здесь проверяется то, что принадлежит ему, а не хозяевам:
 * поиск своего диалога по человеку, пустой новый диалог (без строки в базе
 * до первого сообщения), отметка прочтения при открытии и её отсутствие,
 * пока блок не виден в профиле.
 *
 * `MessageView.spec.ts` остаётся проверкой полного экрана: шапка,
 * «Назад», галочка «Уведомлять» у групповых чатов и то, что диалог
 * по id открывается компонентом.
 *
 * С 02.12.2026 у компонента две длины: полный экран — страница 50
 * с историей, профиль — последние 5 без «Показать более ранние».
 */
const mocks = vi.hoisted(() => ({
  getConversation: vi.fn(),
  listConversations: vi.fn(),
  listConversationMessages: vi.fn(),
  markConversationRead: vi.fn(),
  sendConversationMessage: vi.fn(),
  setConversationMuted: vi.fn(),
  openDirectConversation: vi.fn(),
  editConversationMessage: vi.fn(),
  deleteConversationMessage: vi.fn(),
  listObjectsByIds: vi.fn(),
  listUsersByIds: vi.fn(),
  searchUsers: vi.fn(),
}))

vi.mock('@/api/conversations', () => ({
  getConversation: mocks.getConversation,
  listConversations: mocks.listConversations,
  listConversationMessages: mocks.listConversationMessages,
  markConversationRead: mocks.markConversationRead,
  sendConversationMessage: mocks.sendConversationMessage,
  setConversationMuted: mocks.setConversationMuted,
  openDirectConversation: mocks.openDirectConversation,
  editConversationMessage: mocks.editConversationMessage,
  deleteConversationMessage: mocks.deleteConversationMessage,
}))

vi.mock('@/api/objects', () => ({ listObjectsByIds: mocks.listObjectsByIds }))
vi.mock('@/api/users', () => ({
  listUsersByIds: mocks.listUsersByIds,
  searchUsers: mocks.searchUsers,
}))

vi.mock('@/api/message-actions', () => ({
  respondToAction: vi.fn(),
  respondAction: vi.fn(),
}))

vi.mock('@/stores/auth', () => ({
  useAuthStore: () => ({ user: { id: 'me' } }),
}))

function conversation(overrides: Partial<Conversation> = {}): Conversation {
  return {
    id: '7',
    kind: 'direct',
    tripId: null,
    title: 'Анна',
    tripTitle: null,
    peer: { id: 'peer', displayName: 'Анна', avatarUrl: null },
    lastMessage: null,
    unreadCount: 0,
    muted: false,
    hidden: false,
    peerLastReadAt: null,
    othersLastReadAt: null,
    myLastReadAt: null,
    ...overrides,
  }
}

function message(overrides: Partial<TripMessage> = {}): TripMessage {
  return {
    id: '1',
    senderId: 'peer',
    senderName: 'Анна',
    senderAvatarUrl: null,
    body: 'Привет',
    isSystem: false,
    createdAt: '2026-12-03T09:00:00.000Z',
    action: null,
    ...overrides,
  }
}

/**
 * Набрать текст в редакторе.
 *
 * Поле ввода — `contenteditable` внутри `MarkdownEditor` (02.12.2026),
 * поэтому `setValue` не подходит: набираем в самом поле и даём событие
 * `input`, как это делает браузер.
 */
async function typeInto(wrapper: VueWrapper, test: string, text: string): Promise<void> {
  const field = wrapper.find(`[data-test="${test}"] [data-test="md-editor"]`)

  field.element.innerHTML = `<div>${text}</div>`
  await field.trigger('input')
  await flushPromises()
}

async function openThread(
  props: {
    conversationId?: string
    peerUserId?: string
    readOnVisible?: boolean
    pageSize?: number
    showHistory?: boolean
  },
) {
  const pinia = createPinia()
  setActivePinia(pinia)

  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/', name: 'home', component: { template: '<div />' } }],
  })
  await router.push('/')
  await router.isReady()

  const wrapper = mount(ConversationThread, {
    props,
    global: { plugins: [router, pinia] },
  })
  await flushPromises()

  return { wrapper }
}

describe('ConversationThread', () => {
  beforeEach(() => {
    mocks.getConversation.mockResolvedValue(conversation())
    mocks.listConversations.mockResolvedValue({ conversations: [] })
    mocks.listConversationMessages.mockResolvedValue({
      messages: [message()],
      hasMore: false,
    })
    mocks.markConversationRead.mockResolvedValue(undefined)
    mocks.sendConversationMessage.mockResolvedValue(
      message({ id: '9', senderId: 'me', senderName: 'Я', body: 'Первое сообщение' }),
    )
    mocks.openDirectConversation.mockResolvedValue(
      conversation({ id: '42', peer: { id: 'u-9', displayName: 'Иван', avatarUrl: null } }),
    )
    mocks.listObjectsByIds.mockResolvedValue([])
    mocks.listUsersByIds.mockResolvedValue([])
    mocks.searchUsers.mockResolvedValue([])
    Object.defineProperty(navigator, 'onLine', { value: true, configurable: true })
  })

  afterEach(() => {
    vi.clearAllMocks()
    vi.unstubAllGlobals()
  })

  it('в профиле находит свой личный диалог с человеком и показывает ленту', async () => {
    mocks.listConversations.mockResolvedValue({
      conversations: [
        conversation({ id: '3', kind: 'trip_members', peer: null }),
        conversation({ id: '7', peer: { id: 'u-9', displayName: 'Иван', avatarUrl: null } }),
      ],
    })

    const { wrapper } = await openThread({ peerUserId: 'u-9' })

    expect(mocks.getConversation).toHaveBeenCalledWith('7')
    expect(wrapper.find('[data-test="message-list"]').text()).toContain('Привет')
    // Диалог отдан наверх: профиль по нему рисует ссылку «Открыть переписку».
    const emitted = wrapper.emitted('update:conversation') ?? []

    expect(emitted.at(-1)?.[0]).toMatchObject({ id: '7' })
  })

  it('чужой походный чат за личный диалог не принимает', async () => {
    mocks.listConversations.mockResolvedValue({
      conversations: [conversation({ id: '3', kind: 'trip_members', peer: null })],
    })

    const { wrapper } = await openThread({ peerUserId: 'u-9' })

    expect(mocks.getConversation).not.toHaveBeenCalled()
    expect(wrapper.find('[data-test="message-empty"]').text()).toContain('Пока пусто')
  })

  it('пустой диалог заводится первым сообщением, а не просмотром', async () => {
    const { wrapper } = await openThread({ peerUserId: 'u-9' })

    expect(mocks.openDirectConversation).not.toHaveBeenCalled()
    expect(wrapper.find('[data-test="message-empty"]').exists()).toBe(true)

    await typeInto(wrapper, 'message-input', 'Первое сообщение')
    await wrapper.find('form').trigger('submit')
    await flushPromises()

    expect(mocks.openDirectConversation).toHaveBeenCalledWith('u-9')
    expect(mocks.sendConversationMessage).toHaveBeenCalledWith('42', 'Первое сообщение')
    expect(wrapper.find('[data-test="message-list"]').text()).toContain('Первое сообщение')
  })

  it('Enter отправляет сообщение, Shift+Enter — переводит строку', async () => {
    const { wrapper } = await openThread({ conversationId: '42' })

    await typeInto(wrapper, 'message-input', 'Отправка по Enter')

    const editor = wrapper.get('[data-test="message-input"] [data-test="md-editor"]')
    await editor.trigger('keydown', { key: 'Enter' })
    await flushPromises()

    expect(mocks.sendConversationMessage).toHaveBeenCalledWith('7', 'Отправка по Enter')

    // Shift+Enter — обычный перевод строки, второй отправки нет.
    await typeInto(wrapper, 'message-input', 'Ещё строка')
    await editor.trigger('keydown', { key: 'Enter', shiftKey: true })
    await flushPromises()

    expect(mocks.sendConversationMessage).toHaveBeenCalledTimes(1)
  })

  it('короткий режим грузит пять сообщений и не предлагает историю', async () => {
    mocks.listConversations.mockResolvedValue({ conversations: [conversation({ id: '7' })] })
    mocks.listConversationMessages.mockResolvedValue({
      messages: [
        message({ id: '1', body: 'Первое' }),
        message({ id: '2', body: 'Второе' }),
        message({ id: '3', body: 'Третье' }),
        message({ id: '4', body: 'Четвёртое' }),
        message({ id: '5', body: 'Пятое' }),
      ],
      // История на сервере есть, но в профиле её не показываем и не грузим.
      hasMore: true,
    })

    const { wrapper } = await openThread({
      peerUserId: 'peer',
      pageSize: 5,
      showHistory: false,
    })

    expect(mocks.listConversationMessages).toHaveBeenCalledWith('7', { limit: 5 })
    expect(wrapper.find('[data-test="message-more"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="message-list"]').text()).toContain('Пятое')
    // Поле быстрого сообщения остаётся — писать из профиля можно.
    expect(wrapper.find('[data-test="message-input"]').exists()).toBe(true)
  })

  it('на экране диалога отмечает прочитанным сразу при открытии', async () => {
    mocks.getConversation.mockResolvedValue(conversation({ unreadCount: 2 }))

    await openThread({ conversationId: '7' })

    expect(mocks.markConversationRead).toHaveBeenCalledWith('7')
  })

  it('в профиле не отмечает прочитанным, пока блок не виден', async () => {
    class FakeIntersectionObserver {
      static instances: FakeIntersectionObserver[] = []

      callback: IntersectionObserverCallback

      constructor(callback: IntersectionObserverCallback) {
        this.callback = callback
        FakeIntersectionObserver.instances.push(this)
      }

      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    }

    vi.stubGlobal('IntersectionObserver', FakeIntersectionObserver)
    mocks.getConversation.mockResolvedValue(conversation({ unreadCount: 2 }))
    mocks.listConversations.mockResolvedValue({ conversations: [conversation({ id: '7' })] })

    const { wrapper } = await openThread({ peerUserId: 'peer', readOnVisible: true })

    // Блок смонтирован, но на 390 он ниже карточки: счётчик не гаснет.
    expect(mocks.markConversationRead).not.toHaveBeenCalled()
    expect(FakeIntersectionObserver.instances).toHaveLength(1)

    FakeIntersectionObserver.instances[0]?.callback(
      [{ isIntersecting: true } as IntersectionObserverEntry],
      {} as IntersectionObserver,
    )
    await flushPromises()

    expect(mocks.markConversationRead).toHaveBeenCalledWith('7')
    expect(wrapper.emitted('update:conversation')).toBeTruthy()
  })

  it('чужой диалог объясняется словами, а не пустой страницей', async () => {
    mocks.getConversation.mockRejectedValue(new ApiError(403, 'Это не твой диалог', null))

    const { wrapper } = await openThread({ conversationId: '7' })

    expect(wrapper.find('[data-test="message-error"]').text()).toContain(
      'Диалог не найден или недоступен',
    )
  })

  /**
   * Сообщение пришло, пока блок был не виден (человек наверху страницы),
   * а прочиталось только когда до него долистали: локальный `unreadCount`
   * должен вырасти по событию, иначе `markReadNow` при возврате решил бы,
   * что читать нечего.
   */
  it('в профиле отмечает прочитанным после возврата к блоку', async () => {
    class FakeIntersectionObserver {
      static instances: FakeIntersectionObserver[] = []

      callback: IntersectionObserverCallback

      constructor(callback: IntersectionObserverCallback) {
        this.callback = callback
        FakeIntersectionObserver.instances.push(this)
      }

      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    }

    vi.stubGlobal('IntersectionObserver', FakeIntersectionObserver)
    mocks.listConversations.mockResolvedValue({ conversations: [conversation({ id: '7' })] })

    const { wrapper } = await openThread({ peerUserId: 'peer', readOnVisible: true })

    expect(mocks.markConversationRead).not.toHaveBeenCalled()

    const feed = useConversationsStore()
    feed.rows = [conversation({ id: '7', unreadCount: 0 })]
    const fresh = message({ id: '2', body: 'Пришло, пока не смотрел' })

    mocks.getConversation.mockResolvedValue(
      conversation({ id: '7', unreadCount: 1, lastMessage: fresh }),
    )

    await feed.applyEvent({
      conversationId: '7',
      kind: 'message',
      actorId: 'peer',
      at: '2026-12-01T09:10:00.000Z',
    })
    await flushPromises()

    expect(wrapper.find('[data-test="message-list"]').text()).toContain(
      'Пришло, пока не смотрел',
    )
    // Блок не на экране (jsdom отдаёт нулевой прямоугольник) — не читаем.
    expect(mocks.markConversationRead).not.toHaveBeenCalled()

    FakeIntersectionObserver.instances[0]?.callback(
      [{ isIntersecting: true } as IntersectionObserverEntry],
      {} as IntersectionObserver,
    )
    await flushPromises()

    expect(mocks.markConversationRead).toHaveBeenCalledWith('7')
    expect(feed.rows[0]?.unreadCount).toBe(0)
  })

  /**
   * Инструменты чата (02.12.2026): то же поле, что в походных чатах, плюс
   * объект и упоминание. Набор кнопок зависит от вида чата, а в офлайне
   * кнопки, которым нужна сеть, скрываются.
   */
  it('поле отправки — редактор с инструментами', async () => {
    const { wrapper } = await openThread({ conversationId: '7' })

    // Кнопок «Дата» и «Ссылка» больше нет и в чатах (11.12.2026): владелец
    // не видел им применения нигде, а в чате — тем более.
    for (const button of ['md-bold', 'md-emoji', 'md-object', 'md-participant']) {
      expect(
        wrapper.find(`[data-test="message-input"] [data-test="${button}"]`).exists(),
      ).toBe(true)
    }

    for (const button of ['md-date', 'md-link']) {
      expect(
        wrapper.find(`[data-test="message-input"] [data-test="${button}"]`).exists(),
      ).toBe(false)
    }
  })

  it('«Объект» есть в «Гостевом», но не в «Участниках»', async () => {
    mocks.getConversation.mockResolvedValue(
      conversation({ kind: 'trip_members', tripId: '3', peer: null, title: 'Участники' }),
    )
    const members = await openThread({ conversationId: '7' })

    expect(
      members.wrapper.find('[data-test="message-input"] [data-test="md-object"]').exists(),
    ).toBe(false)
    members.wrapper.unmount()

    mocks.getConversation.mockResolvedValue(
      conversation({ kind: 'trip_guest', tripId: '3', peer: null, title: 'Гостевой чат' }),
    )
    const guest = await openThread({ conversationId: '7' })

    expect(
      guest.wrapper.find('[data-test="message-input"] [data-test="md-object"]').exists(),
    ).toBe(true)
  })

  it('в офлайне прячет объект и участника, но не оформление', async () => {
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true })

    const { wrapper } = await openThread({ conversationId: '7' })

    expect(useOfflineStore().isOnline).toBe(false)
    expect(
      wrapper.find('[data-test="message-input"] [data-test="md-object"]').exists(),
    ).toBe(false)
    expect(
      wrapper.find('[data-test="message-input"] [data-test="md-participant"]').exists(),
    ).toBe(false)
    // Оформление и смайлики работают без сети — они остаются.
    for (const button of ['md-bold', 'md-emoji']) {
      expect(
        wrapper.find(`[data-test="message-input"] [data-test="${button}"]`).exists(),
      ).toBe(true)
    }
  })

  it('подписывает объекты и людей именами, человека ведёт на профиль', async () => {
    mocks.listConversationMessages.mockResolvedValue({
      messages: [message({ body: 'Идём на [[object:10]], спроси [[user:u-1]]' })],
      hasMore: false,
    })
    mocks.listObjectsByIds.mockResolvedValue([
      { id: '10', name: 'Витязь', type: 'mount', url: null, parentId: null, parentName: null },
    ])
    mocks.listUsersByIds.mockResolvedValue([
      { id: 'u-1', displayName: 'Анна', avatarUrl: null },
    ])

    const { wrapper } = await openThread({ conversationId: '7' })
    await flushPromises()

    expect(mocks.listObjectsByIds).toHaveBeenCalledWith(['10'])
    expect(mocks.listUsersByIds).toHaveBeenCalledWith(['u-1'])

    const list = wrapper.find('[data-test="message-list"]')
    expect(list.text()).toContain('Витязь')
    expect(list.text()).toContain('Анна')
    expect(list.text()).not.toContain('[[object')
    expect(list.text()).not.toContain('[[user')
    // Человек — внутренняя ссылка на профиль: её перехватывает роутер.
    expect(list.html()).toContain('href="/people/u-1"')
    expect(list.html()).toContain('data-user-id="u-1"')
  })

  it('правка сообщения открывается тем же редактором', async () => {
    mocks.listConversationMessages.mockResolvedValue({
      messages: [message({ id: '5', senderId: 'me', body: 'Опечатка' })],
      hasMore: false,
    })

    const { wrapper } = await openThread({ conversationId: '7' })

    await wrapper.find('[data-test="message-edit"]').trigger('click')
    await flushPromises()

    const form = wrapper.find('[data-test="message-edit-input"]')

    expect(form.exists()).toBe(true)
    // Пока идёт правка, форма чата с инструментами скрыта (02.12.2026).
    expect(wrapper.find('[data-test="message-input"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="message-send"]').exists()).toBe(false)
    expect(form.find('[data-test="md-bold"]').exists()).toBe(true)
    expect(form.find('[data-test="md-emoji"]').exists()).toBe(true)
    expect(form.find('[data-test="md-object"]').exists()).toBe(true)
    expect(form.find('[data-test="md-editor"]').text()).toContain('Опечатка')

    await wrapper.get('[data-test="message-edit-cancel"]').trigger('click')
    await flushPromises()

    // Отменили — форма чата снова на месте.
    expect(wrapper.find('[data-test="message-input"]').exists()).toBe(true)
  })
})

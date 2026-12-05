import { RouterLinkStub, enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { User } from '@/api/types'
import ObjectCommunity from '@/views/admin/ObjectCommunity.vue'

/**
 * «Географическое сообщество» (05.12.2026).
 *
 * Проверяем контракт экрана: не-админу — отказ, админу — список участников,
 * поиск по имени и переключение групп. Сами права проверяет бэкенд; здесь
 * важно, что кнопка «назначить» зовёт назначение, «отозвать» — отзыв,
 * и после изменения список перечитывается.
 *
 * История (05.12.2026) — отдельный контракт: ленивая загрузка при первом
 * раскрытии, строки назначений и объектов, «Показать ещё» по курсору,
 * пустая история и ошибка.
 */
const mocks = vi.hoisted(() => ({
  getCommunity: vi.fn(),
  getCommunityHistory: vi.fn(),
  searchCommunityPeople: vi.fn(),
  assignCommunityGroup: vi.fn(),
  revokeCommunityGroup: vi.fn(),
  isAdmin: true,
}))

vi.mock('@/api/community', () => ({
  getCommunity: mocks.getCommunity,
  getCommunityHistory: mocks.getCommunityHistory,
  searchCommunityPeople: mocks.searchCommunityPeople,
  assignCommunityGroup: mocks.assignCommunityGroup,
  revokeCommunityGroup: mocks.revokeCommunityGroup,
}))

vi.mock('@/stores/auth', () => ({
  useAuthStore: () => ({
    user: { id: 'admin', isAdmin: mocks.isAdmin, groups: [] } as unknown as User,
  }),
}))

const GROUPS = [
  { code: 'cartographers', title: 'Картографы' },
  { code: 'researchers', title: 'Исследователи' },
]

const BORIS = {
  id: 'boris',
  displayName: 'Борис',
  avatarUrl: null,
  groups: ['researchers'],
}

const MIKHAIL = {
  id: 'mikhail',
  displayName: 'Михаил',
  avatarUrl: null,
  groups: ['cartographers'],
}

const HISTORY = [
  {
    id: '14',
    createdAt: '2026-12-05T12:19:16.373Z',
    event: 'object_coordinates_refined',
    actorName: 'Михаил',
    targetName: null,
    groupTitle: null,
    objectId: '102',
    objectName: 'Пик Черского',
  },
  {
    id: '13',
    createdAt: '2026-12-04T18:00:00.000Z',
    event: 'group_assigned',
    actorName: 'Админ',
    targetName: 'Борис',
    groupTitle: 'Картографы',
    objectId: null,
    objectName: null,
  },
]

function mountScreen() {
  return mount(ObjectCommunity, {
    global: { stubs: { RouterLink: RouterLinkStub } },
  })
}

/** Раскрыть секцию истории: `open` + `toggle`, как это делает браузер. */
async function openHistory(
  wrapper: ReturnType<typeof mountScreen>,
): Promise<void> {
  const details = wrapper.find('[data-test="community-history"]')
  ;(details.element as HTMLDetailsElement).open = true
  await details.trigger('toggle')
  await flushPromises()
}

describe('ObjectCommunity', () => {
  enableAutoUnmount(afterEach)

  beforeEach(() => {
    mocks.getCommunity.mockReset()
    mocks.getCommunityHistory.mockReset()
    mocks.searchCommunityPeople.mockReset()
    mocks.assignCommunityGroup.mockReset()
    mocks.revokeCommunityGroup.mockReset()
    mocks.isAdmin = true

    mocks.getCommunity.mockResolvedValue({
      groups: GROUPS,
      members: [MIKHAIL, BORIS],
    })
    mocks.getCommunityHistory.mockResolvedValue({
      items: HISTORY,
      hasMore: false,
    })
  })

  it('не-админу показывает отказ и не ходит в API', () => {
    mocks.isAdmin = false
    const wrapper = mountScreen()

    expect(wrapper.find('[data-test="community-forbidden"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="community-search"]').exists()).toBe(false)
    expect(mocks.getCommunity).not.toHaveBeenCalled()
  })

  it('админу показывает участников и их группы', async () => {
    const wrapper = mountScreen()
    await flushPromises()

    expect(mocks.getCommunity).toHaveBeenCalledTimes(1)
    const members = wrapper.findAll('[data-test="community-member"]')
    expect(members).toHaveLength(2)
    expect(members[0]?.text()).toContain('Михаил')
    expect(members[0]?.text()).toContain('Картографы')
    expect(members[1]?.text()).toContain('Борис')
    expect(members[1]?.text()).toContain('Исследователи')
  })

  it('поиск находит человека и показывает его текущие группы', async () => {
    mocks.searchCommunityPeople.mockResolvedValue([BORIS])

    const wrapper = mountScreen()
    await flushPromises()

    await wrapper.find('[data-test="community-search-input"]').setValue('Бор')
    await wrapper.find('[data-test="community-search-submit"]').trigger('click')
    await flushPromises()

    expect(mocks.searchCommunityPeople).toHaveBeenCalledWith('Бор')
    const results = wrapper.findAll('[data-test="community-search-result"]')
    expect(results).toHaveLength(1)
    expect(results[0]?.text()).toContain('Борис')
    expect(results[0]?.text()).toContain('Отозвать «Исследователи»')
    expect(results[0]?.text()).toContain('Назначить «Картографы»')
  })

  it('назначение группы: зовёт PUT и перечитывает список', async () => {
    mocks.searchCommunityPeople.mockResolvedValue([BORIS])
    mocks.assignCommunityGroup.mockResolvedValue({
      ...BORIS,
      groups: ['researchers', 'cartographers'],
    })

    const wrapper = mountScreen()
    await flushPromises()

    await wrapper.find('[data-test="community-search-input"]').setValue('Бор')
    await wrapper.find('[data-test="community-search-submit"]').trigger('click')
    await flushPromises()

    await wrapper.find('[data-test="community-toggle-cartographers"]').trigger('click')
    await flushPromises()

    expect(mocks.assignCommunityGroup).toHaveBeenCalledWith('boris', 'cartographers')
    expect(mocks.getCommunity).toHaveBeenCalledTimes(2)
    expect(mocks.searchCommunityPeople).toHaveBeenCalledTimes(2)
  })

  it('отзыв группы: зовёт DELETE', async () => {
    mocks.revokeCommunityGroup.mockResolvedValue(undefined)

    const wrapper = mountScreen()
    await flushPromises()

    // У Михаила картограф, значит кнопка в списке — «Отозвать».
    await wrapper
      .find('[data-test="community-member-toggle-cartographers"]')
      .trigger('click')
    await flushPromises()

    expect(mocks.revokeCommunityGroup).toHaveBeenCalledWith('mikhail', 'cartographers')
  })

  it('история грузится только при раскрытии и показывает события', async () => {
    const wrapper = mountScreen()
    await flushPromises()

    expect(mocks.getCommunityHistory).not.toHaveBeenCalled()

    await openHistory(wrapper)

    expect(mocks.getCommunityHistory).toHaveBeenCalledTimes(1)
    const items = wrapper.findAll('[data-test="community-history-item"]')
    expect(items).toHaveLength(2)
    expect(items[0]?.text()).toContain('05.12.2026')
    expect(items[0]?.text()).toContain('Михаил уточнил координаты')
    expect(items[0]?.text()).toContain('Пик Черского')
    expect(items[1]?.text()).toContain('Борис назначен')
    expect(items[1]?.text()).toContain('картографом')
    expect(items[1]?.text()).toContain('админ: Админ')
  })

  it('объект в истории — ссылка на карточку', async () => {
    const wrapper = mountScreen()
    await flushPromises()
    await openHistory(wrapper)

    const link = wrapper.findComponent(RouterLinkStub)
    expect(link.props('to')).toEqual({ path: '/objects', query: { object: '102' } })
    expect(link.text()).toBe('Пик Черского')
  })

  it('«Показать ещё» догружает страницу по курсору', async () => {
    mocks.getCommunityHistory.mockResolvedValueOnce({
      items: [HISTORY[0]],
      hasMore: true,
    })
    mocks.getCommunityHistory.mockResolvedValueOnce({
      items: [HISTORY[1]],
      hasMore: false,
    })

    const wrapper = mountScreen()
    await flushPromises()
    await openHistory(wrapper)

    expect(wrapper.findAll('[data-test="community-history-item"]')).toHaveLength(1)

    await wrapper.find('[data-test="community-history-more"]').trigger('click')
    await flushPromises()

    expect(mocks.getCommunityHistory).toHaveBeenLastCalledWith('14')
    expect(wrapper.findAll('[data-test="community-history-item"]')).toHaveLength(2)
    expect(wrapper.find('[data-test="community-history-more"]').exists()).toBe(false)
  })

  it('пустая история — «Пока пусто», а не ошибка', async () => {
    mocks.getCommunityHistory.mockResolvedValue({ items: [], hasMore: false })

    const wrapper = mountScreen()
    await flushPromises()
    await openHistory(wrapper)

    expect(wrapper.find('[data-test="community-history-empty"]').text()).toContain(
      'Пока пусто',
    )
    expect(wrapper.find('[data-test="community-history-item"]').exists()).toBe(false)
  })

  it('ошибка истории видна и не выдаёт себя за пустую', async () => {
    mocks.getCommunityHistory.mockRejectedValue(new Error('сеть'))

    const wrapper = mountScreen()
    await flushPromises()
    await openHistory(wrapper)

    expect(wrapper.find('[data-test="community-history-error"]').text()).toContain(
      'Не удалось загрузить историю',
    )
    expect(wrapper.find('[data-test="community-history-empty"]').exists()).toBe(false)
  })
})

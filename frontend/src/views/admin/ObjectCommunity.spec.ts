import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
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
 */
const mocks = vi.hoisted(() => ({
  getCommunity: vi.fn(),
  searchCommunityPeople: vi.fn(),
  assignCommunityGroup: vi.fn(),
  revokeCommunityGroup: vi.fn(),
  isAdmin: true,
}))

vi.mock('@/api/community', () => ({
  getCommunity: mocks.getCommunity,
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

describe('ObjectCommunity', () => {
  enableAutoUnmount(afterEach)

  beforeEach(() => {
    mocks.getCommunity.mockReset()
    mocks.searchCommunityPeople.mockReset()
    mocks.assignCommunityGroup.mockReset()
    mocks.revokeCommunityGroup.mockReset()
    mocks.isAdmin = true

    mocks.getCommunity.mockResolvedValue({
      groups: GROUPS,
      members: [MIKHAIL, BORIS],
    })
  })

  it('не-админу показывает отказ и не ходит в API', () => {
    mocks.isAdmin = false
    const wrapper = mount(ObjectCommunity)

    expect(wrapper.find('[data-test="community-forbidden"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="community-search"]').exists()).toBe(false)
    expect(mocks.getCommunity).not.toHaveBeenCalled()
  })

  it('админу показывает участников и их группы', async () => {
    const wrapper = mount(ObjectCommunity)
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

    const wrapper = mount(ObjectCommunity)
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

    const wrapper = mount(ObjectCommunity)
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

    const wrapper = mount(ObjectCommunity)
    await flushPromises()

    // У Михаила картограф, значит кнопка в списке — «Отозвать».
    await wrapper
      .find('[data-test="community-member-toggle-cartographers"]')
      .trigger('click')
    await flushPromises()

    expect(mocks.revokeCommunityGroup).toHaveBeenCalledWith('mikhail', 'cartographers')
  })
})

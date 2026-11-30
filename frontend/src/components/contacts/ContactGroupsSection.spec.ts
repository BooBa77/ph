import { flushPromises, mount } from '@vue/test-utils'
import { RouterLinkStub } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { ContactGroup } from '@/api/contacts'
import ContactGroupsSection from '@/components/contacts/ContactGroupsSection.vue'

/**
 * Кастомные группы «Контактов» (30.11.2026).
 *
 * Заказчик: «наименование группы, добавление/удаление участников».
 * Поэтому проверяются четыре действия — завести, переименовать, удалить
 * (в два клика) и состав: поиск человека от двух символов, добавление,
 * удаление. Правила уникальности имени и прав живут на сервере
 * (`backend/test/contacts.e2e-spec.ts`).
 */
vi.mock('@/api/contacts', () => ({
  listContactGroups: vi.fn(),
  createContactGroup: vi.fn(),
  renameContactGroup: vi.fn(),
  removeContactGroup: vi.fn(),
  addContactGroupMember: vi.fn(),
  removeContactGroupMember: vi.fn(),
}))

vi.mock('@/api/users', () => ({
  searchUsers: vi.fn(),
}))

import * as api from '@/api/contacts'
import * as usersApi from '@/api/users'

const mocked = vi.mocked(api)
const mockedUsers = vi.mocked(usersApi)

function makeGroup(overrides: Partial<ContactGroup> = {}): ContactGroup {
  return {
    id: 'g-1',
    name: 'Палаточники',
    createdAt: '2026-11-30T10:00:00.000Z',
    members: [
      {
        userId: 'u-1',
        displayName: 'Анна',
        avatarUrl: null,
        addedAt: '2026-11-30T10:00:00.000Z',
      },
    ],
    ...overrides,
  }
}

function mountSection(open = true) {
  return mount(ContactGroupsSection, {
    props: { open },
    global: { stubs: { RouterLink: RouterLinkStub } },
  })
}

describe('ContactGroupsSection — кастомные группы', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.clearAllMocks()
    window.localStorage.clear()

    mocked.listContactGroups.mockResolvedValue([])
    mocked.createContactGroup.mockResolvedValue(makeGroup())
    mocked.renameContactGroup.mockResolvedValue(makeGroup({ name: 'Велосипедисты' }))
    mocked.removeContactGroup.mockResolvedValue(undefined)
    mocked.addContactGroupMember.mockResolvedValue({
      userId: 'u-2',
      displayName: 'Борис',
      avatarUrl: null,
      addedAt: '2026-11-30T11:00:00.000Z',
    })
    mocked.removeContactGroupMember.mockResolvedValue(undefined)

    mockedUsers.searchUsers.mockResolvedValue([
      { id: 'u-2', displayName: 'Борис', avatarUrl: null },
    ])
  })

  afterEach(() => {
    vi.useRealTimers()
    window.localStorage.clear()
  })

  it('подсказка объясняет назначение групп коротко', async () => {
    const wrapper = mountSection()
    await flushPromises()

    expect(wrapper.get('[data-test="groups-hint"]').text()).toBe(
      'Личные группы, используются для удобства поиска походов',
    )
  })

  /**
   * Заказчик 30.11.2026: «созданная группа в секции Группы должна быть
   * сворачиваемой». Свёрнутость — на каждую группу своя, помнится по id.
   */
  it('каждая группа сворачивается, состояние помнится', async () => {
    mocked.listContactGroups.mockResolvedValue([makeGroup()])

    const wrapper = mountSection()
    await flushPromises()

    const details = wrapper.get('[data-test="group-details"]')
    expect((details.element as HTMLDetailsElement).open).toBe(true)

    ;(details.element as HTMLDetailsElement).open = false
    await details.trigger('toggle')

    expect(
      JSON.parse(window.localStorage.getItem('ph.contacts.groups.open') ?? '{}'),
    ).toMatchObject({ 'g-1': false })
  })

  it('показывает группы с составом', async () => {
    mocked.listContactGroups.mockResolvedValue([makeGroup()])

    const wrapper = mountSection()
    await flushPromises()

    expect(wrapper.get('[data-test="group-name"]').text()).toBe('Палаточники')
    expect(wrapper.get('[data-test="group-members-count"]').text()).toBe('1 человек')
    expect(wrapper.get('[data-test="group-member"]').text()).toContain('Анна')
  })

  it('пустой список зовёт завести первую группу', async () => {
    const wrapper = mountSection()
    await flushPromises()

    expect(wrapper.get('[data-test="groups-empty"]').text()).toContain('Палаточники')
  })

  it('группа заводится по имени', async () => {
    const wrapper = mountSection()
    await flushPromises()

    await wrapper.get('[data-test="group-create-toggle"]').trigger('click')
    await wrapper.get('[data-test="group-create-name"]').setValue('Палаточники')
    await wrapper.get('[data-test="group-create-form"]').trigger('submit')
    await flushPromises()

    expect(mocked.createContactGroup).toHaveBeenCalledWith('Палаточники')
    expect(wrapper.get('[data-test="group-name"]').text()).toBe('Палаточники')
    expect(wrapper.get('[data-test="groups-notice"]').text()).toContain('заведена')
  })

  it('группа переименовывается на месте', async () => {
    mocked.listContactGroups.mockResolvedValue([makeGroup()])

    const wrapper = mountSection()
    await flushPromises()

    await wrapper.get('[data-test="group-rename-toggle"]').trigger('click')
    await wrapper.get('[data-test="group-rename-input"]').setValue('Велосипедисты')
    await wrapper.get('[data-test="group-rename-save"]').trigger('click')
    await flushPromises()

    expect(mocked.renameContactGroup).toHaveBeenCalledWith('g-1', 'Велосипедисты')
    expect(wrapper.get('[data-test="group-name"]').text()).toBe('Велосипедисты')
  })

  it('удаление — в два клика, состав уходит вместе с группой', async () => {
    mocked.listContactGroups.mockResolvedValue([makeGroup()])

    const wrapper = mountSection()
    await flushPromises()

    const button = wrapper.get('[data-test="group-delete"]')
    await button.trigger('click')
    expect(button.text()).toBe('Точно?')
    expect(mocked.removeContactGroup).not.toHaveBeenCalled()

    await button.trigger('click')
    await flushPromises()

    expect(mocked.removeContactGroup).toHaveBeenCalledWith('g-1')
    expect(wrapper.find('[data-test="group-card"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="groups-empty"]').exists()).toBe(true)
  })

  it('человек добавляется через поиск от двух символов', async () => {
    mocked.listContactGroups.mockResolvedValue([makeGroup({ members: [] })])

    const wrapper = mountSection()
    await flushPromises()

    await wrapper.get('[data-test="group-add-toggle"]').trigger('click')
    await wrapper.get('[data-test="group-add-search"]').setValue('Бор')

    // До паузы в сервер не ходим.
    expect(mockedUsers.searchUsers).not.toHaveBeenCalled()

    vi.advanceTimersByTime(300)
    await flushPromises()

    expect(mockedUsers.searchUsers).toHaveBeenCalledWith('Бор')

    await wrapper.get('[data-test="group-add-option"]').trigger('click')
    await flushPromises()

    expect(mocked.addContactGroupMember).toHaveBeenCalledWith('g-1', 'u-2')
    expect(wrapper.get('[data-test="group-member"]').text()).toContain('Борис')
    expect(wrapper.get('[data-test="groups-notice"]').text()).toContain('теперь в группе')
  })

  it('человек убирается из группы', async () => {
    mocked.listContactGroups.mockResolvedValue([makeGroup()])

    const wrapper = mountSection()
    await flushPromises()

    await wrapper.get('[data-test="group-member-remove"]').trigger('click')
    await flushPromises()

    expect(mocked.removeContactGroupMember).toHaveBeenCalledWith('g-1', 'u-1')
    expect(wrapper.find('[data-test="group-member"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="group-empty-members"]').exists()).toBe(true)
  })

  it('ошибка загрузки видна, секция остаётся', async () => {
    mocked.listContactGroups.mockRejectedValue(new Error('нет связи'))

    const wrapper = mountSection()
    await flushPromises()

    expect(wrapper.get('[data-test="groups-error"]').text()).toContain(
      'Не удалось загрузить',
    )
  })
})

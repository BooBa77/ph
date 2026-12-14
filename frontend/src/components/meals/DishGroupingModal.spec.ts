import { flushPromises, mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { ApiError } from '@/api/errors'
import DishGroupingModal from '@/components/meals/DishGroupingModal.vue'
import type { DishGroup, DishGroupsResponse } from '@/types/meals'

/**
 * Тесты модалки «Группы кулинарной книги» (14.12.2026).
 *
 * Системные группы только показываются: их нельзя ни переименовать,
 * ни удалить, ни переставить. Личные создаются, переименовываются,
 * удаляются (рецепты уезжают в «Прочее») и двигаются стрелками.
 *
 * `DELETE /dish-groups/:id` отвечает 204, поэтому после удаления модалка
 * перечитывает список тем же `GET` — это отдельно проверяется.
 */
vi.mock('@/api/meals', () => ({
  fetchDishGroups: vi.fn(),
  createDishGroup: vi.fn(),
  updateDishGroup: vi.fn(),
  deleteDishGroup: vi.fn(),
  moveDishGroup: vi.fn(),
}))

import * as api from '@/api/meals'

const mocked = vi.mocked(api)

function makeGroup(overrides: Partial<DishGroup> = {}): DishGroup {
  return {
    id: 1,
    name: 'Каши',
    isSystem: true,
    templateCode: 'porridge',
    sortOrder: 0,
    dishCount: 2,
    ...overrides,
  }
}

function makeGroups(): DishGroup[] {
  return [
    makeGroup(),
    makeGroup({
      id: 6,
      name: 'Десерты',
      isSystem: false,
      templateCode: null,
      sortOrder: 4,
      dishCount: 0,
    }),
    makeGroup({
      id: 7,
      name: 'Соусы',
      isSystem: false,
      templateCode: null,
      sortOrder: 5,
      dishCount: 0,
    }),
    makeGroup({
      id: 5,
      name: 'Прочее',
      templateCode: 'other',
      sortOrder: 1_000_000,
      dishCount: 1,
    }),
  ]
}

function response(groups: DishGroup[] = makeGroups()): DishGroupsResponse {
  return { groups, defaultGroupId: 5 }
}

function mounted(groups: DishGroup[] = makeGroups()): VueWrapper {
  return mount(DishGroupingModal, { props: { groups } })
}

/** Карточка группы по её названию. */
function card(wrapper: VueWrapper, name: string) {
  return wrapper
    .findAll('[data-test="dish-grouping-group"]')
    .find(
      (row) =>
        (row.get('[data-test="dish-grouping-name"]').element as HTMLInputElement).value ===
        name,
    )
}

describe('DishGroupingModal', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocked.fetchDishGroups.mockResolvedValue(response())
    mocked.createDishGroup.mockResolvedValue(response())
    mocked.updateDishGroup.mockResolvedValue(response())
    mocked.deleteDishGroup.mockResolvedValue(undefined)
    mocked.moveDishGroup.mockResolvedValue(response())
  })

  it('системные группы не редактируются: поле выключено, удаления нет', () => {
    const wrapper = mounted()
    const system = card(wrapper, 'Каши')

    expect((system?.get('[data-test="dish-grouping-name"]').element as HTMLInputElement).disabled).toBe(
      true,
    )
    expect(system?.find('[data-test="dish-grouping-system"]').exists()).toBe(true)
    expect(system?.find('[data-test="dish-grouping-delete"]').exists()).toBe(false)
    expect(system?.find('[data-test="dish-grouping-move-up"]').exists()).toBe(false)
  })

  it('личная группа переименовывается по потере фокуса', async () => {
    const wrapper = mounted()

    const input = card(wrapper, 'Десерты')?.get('[data-test="dish-grouping-name"]')
    await input?.setValue('Сладкое')
    await input?.trigger('change')
    await flushPromises()

    expect(mocked.updateDishGroup).toHaveBeenCalledWith(6, 'Сладкое')
    expect(wrapper.emitted('updated')).toHaveLength(1)
  })

  it('пустое имя не отправляется и возвращает прежнее', async () => {
    const wrapper = mounted()

    const input = card(wrapper, 'Десерты')?.get('[data-test="dish-grouping-name"]')
    await input?.setValue('   ')
    await input?.trigger('change')
    await flushPromises()

    expect(mocked.updateDishGroup).not.toHaveBeenCalled()
    expect((input?.element as HTMLInputElement).value).toBe('Десерты')
  })

  it('удаление личной группы требует подтверждения и перечитывает список', async () => {
    const wrapper = mounted()
    const row = card(wrapper, 'Десерты')

    await row?.get('[data-test="dish-grouping-delete"]').trigger('click')
    expect(row?.text()).toContain('Рецепты перейдут в «Прочее»')
    expect(mocked.deleteDishGroup).not.toHaveBeenCalled()

    await row?.get('[data-test="dish-grouping-delete-confirm"]').trigger('click')
    await flushPromises()

    expect(mocked.deleteDishGroup).toHaveBeenCalledWith(6)
    // 204: списка в ответе нет, поэтому модалка читает его заново.
    expect(mocked.fetchDishGroups).toHaveBeenCalledTimes(1)
  })

  it('двигает личные группы стрелками, «Прочее» неподвижно', async () => {
    const wrapper = mounted()

    const row = card(wrapper, 'Десерты')
    await row?.get('[data-test="dish-grouping-move-down"]').trigger('click')
    await flushPromises()
    expect(mocked.moveDishGroup).toHaveBeenCalledWith(6, 'down')

    // У «Прочего» стрелок нет вовсе.
    expect(card(wrapper, 'Прочее')?.find('[data-test="dish-grouping-move-down"]').exists()).toBe(
      false,
    )
  })

  it('ошибку сервера показывает словами бэкенда', async () => {
    mocked.createDishGroup.mockRejectedValue(
      new ApiError(409, 'Группа «Десерты» уже есть', null),
    )
    const wrapper = mounted()

    await wrapper.get('[data-test="dish-grouping-new-name"]').setValue('Десерты')
    await wrapper.get('form').trigger('submit')
    await flushPromises()

    expect(wrapper.get('[data-test="dish-grouping-error"]').text()).toContain('уже есть')
  })
})

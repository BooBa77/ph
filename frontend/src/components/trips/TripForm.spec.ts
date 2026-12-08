import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import TripForm from '@/components/trips/TripForm.vue'
import type { Trip } from '@/types/trips'

/**
 * Тесты формы похода: маршрут в правке.
 *
 * Замечание владельца по «Идолу» (08.12.2026): в правке похода
 * `[[object:716]]` показывался запасной подписью «объект 716» и без
 * ссылки — форма не передавала редактору карту имён и адресов, хотя
 * «Гостевая» (`GuestTripView.resolveObjects`) это делает. Один и тот же
 * текст выглядел по-разному на экране чтения и на экране правки.
 *
 * Проверяется ровно то, что просили: в редакторе имя объекта вместо
 * «объект N», ссылка на страницу объекта и токен в сохранённом тексте.
 */
const mocks = vi.hoisted(() => ({
  listObjects: vi.fn(),
  listObjectsByIds: vi.fn(),
  listTripTypes: vi.fn(),
}))

vi.mock('@/api/objects', () => ({
  listObjects: mocks.listObjects,
  listObjectsByIds: mocks.listObjectsByIds,
}))

vi.mock('@/api/trips', () => ({ listTripTypes: mocks.listTripTypes }))

const VITYAZ_URL = 'https://nature.baikal.ru/obj.shtml?id=716'

const TRIP: Trip = {
  id: '7',
  organizerUserId: 'u-org',
  goalObjectId: '10',
  goalObject: { id: '10', name: 'Витязь', type: 'скальник', url: null },
  announcement: 'Идём на майские',
  routeText: 'Подход от станции, ночуем на [[object:716]]',
  requirementsText: 'Свои кошки',
  hasGuitar: false,
  visibility: 'public',
  isRecruitmentClosed: false,
  activityTypeIds: [19],
  status: 'decided',
  startsAt: '2027-05-05T01:00:00.000Z',
  endsAt: '2027-05-09T10:00:00.000Z',
  dateVariants: [],
  isCommercial: false,
  isOfficial: false,
  openParticipation: true,
  priceRub: null,
  priceNote: null,
  completedAt: null,
  cancelledAt: null,
  createdAt: '2026-10-14T10:00:00.000Z',
  updatedAt: '2026-10-14T10:00:00.000Z',
}

describe('Форма похода: маршрут', () => {
  beforeEach(() => {
    mocks.listObjects.mockReset()
    mocks.listObjectsByIds.mockReset()
    mocks.listTripTypes.mockReset()

    mocks.listObjects.mockResolvedValue([])
    mocks.listTripTypes.mockResolvedValue({
      types: [{ id: 19, code: 'trip_hiking', label: 'Пеший поход', icon: 'hike' }],
      defaultTypeId: 19,
    })
    mocks.listObjectsByIds.mockResolvedValue([
      { id: '716', name: 'Витязь', type: 'скальник', url: VITYAZ_URL, parentId: '9' },
    ])
  })

  it('объект в маршруте — имя и ссылка, а при сохранении остаётся токен', async () => {
    const wrapper = mount(TripForm, { props: { initial: TRIP } })
    await flushPromises()

    // Имена и адреса спрашиваются по id из текста — один запрос на все.
    expect(mocks.listObjectsByIds).toHaveBeenCalledWith(['716'])

    const editor = wrapper.find('[contenteditable="true"]')
    const link = editor.find('a')

    // Имя вместо запасной подписи и настоящая ссылка на объект.
    expect(link.exists()).toBe(true)
    expect(link.text()).toBe('Витязь')
    expect(link.attributes('href')).toBe(VITYAZ_URL)
    expect(editor.text()).not.toContain('объект 716')

    // Ctrl+клик открывает ссылку — это делает обработчик редактора; токен
    // на якоре не даёт превратить маршрут в обычную ссылку при сохранении.
    expect(link.attributes('data-token')).toBe('[[object:716]]')

    await wrapper.find('form').trigger('submit')
    await flushPromises()

    const payload = wrapper.emitted('submit')?.[0]?.[0] as { routeText: string }
    expect(payload.routeText).toBe('Подход от станции, ночуем на [[object:716]]')
  })
})

import { mount, RouterLinkStub } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'

import FilterWatchSection from '@/components/notifications/FilterWatchSection.vue'
import type { FilterWatchSection as WatchSection, Trip } from '@/types/trips'

/**
 * Секция «походы по шаблону» (30.11.2026).
 *
 * Заказчик: «уведомление с наименованием шаблона и числом походов, найденных
 * по шаблону. При раскрытии уведомления отображаются первые пять походов
 * (кликабельные строки), „…“ если походов >5, кнопка „Открыть список
 * походов“».
 */
function trip(id: string, goal: string): Trip {
  return {
    id,
    organizerUserId: 'u-1',
    organizerName: 'Сергей',
    goalObjectId: '10',
    goalObject: { id: '10', name: goal, type: 'скальник', url: null },
    announcement: '',
    routeText: '',
    requirementsText: null,
    hasGuitar: false,
    visibility: 'public',
    isRecruitmentClosed: false,
    activityTypeIds: [],
    status: 'decided',
    startsAt: '2027-05-05T00:00:00.000Z',
    endsAt: null,
    dateVariants: [],
    isCommercial: false,
    isOfficial: false,
    openParticipation: true,
    priceRub: null,
    priceNote: null,
    cancelledAt: null,
    createdAt: '2026-10-14T10:00:00.000Z',
    updatedAt: '2026-10-14T10:00:00.000Z',
  }
}

const SECTION: WatchSection = {
  key: 'watch-f-1',
  filterId: 'f-1',
  name: 'Следующие выходные',
  total: 7,
  trips: [
    trip('1', 'Витязь'),
    trip('2', 'Хамар-Дабан'),
    trip('3', 'Пик Черского'),
    trip('4', 'Ольхон'),
    trip('5', 'Байкальская'),
  ],
  query: { when: ['weekend'], filter: 'f-1' },
  draft: false,
}

function mountSection(overrides: Partial<WatchSection> = {}, open = true) {
  return mount(FilterWatchSection, {
    props: {
      section: { ...SECTION, ...overrides },
      open,
      testPrefix: 'rail',
    },
    global: { stubs: { RouterLink: RouterLinkStub } },
  })
}

describe('FilterWatchSection — походы по шаблону', () => {
  it('называет шаблон и показывает общее число найденных', () => {
    const wrapper = mountSection()

    expect(wrapper.get('[data-test="rail-section-watch-f-1"]').text()).not.toBe('')
    // Только имя шаблона, без префикса «Фильтр:» (30.11.2026).
    expect(wrapper.get('[data-test="rail-toggle-watch-f-1"]').text()).toContain(
      'Следующие выходные',
    )
    expect(wrapper.get('[data-test="rail-toggle-watch-f-1"]').text()).not.toContain(
      'Фильтр:',
    )
    // Счётчик — сколько нашлось всего, а не сколько строк показано.
    expect(wrapper.get('[data-test="rail-count-watch-f-1"]').text()).toBe('7')
  })

  it('раскрывает первые пять кликабельных строк и «…» после них', () => {
    const wrapper = mountSection()

    const rows = wrapper.findAll('[data-test="rail-watch-trip"]')
    expect(rows).toHaveLength(5)
    // Строка — «даты · цель · организатор», как в предпросмотре редактора.
    expect(rows[0]?.text()).toContain('Витязь')
    expect(rows[0]?.text()).toContain('Сергей')

    // Строка — ссылка на поход.
    const links = wrapper.findAllComponents(RouterLinkStub)
    expect(links[0]?.props('to')).toEqual({ name: 'trip', params: { id: '1' } })

    expect(wrapper.get('[data-test="rail-watch-more"]').text()).toBe('…')
  })

  it('«…» нет, когда показаны все походы', () => {
    const wrapper = mountSection({
      total: 2,
      trips: [trip('1', 'Витязь'), trip('2', 'Хамар-Дабан')],
    })

    expect(wrapper.findAll('[data-test="rail-watch-trip"]')).toHaveLength(2)
    expect(wrapper.find('[data-test="rail-watch-more"]').exists()).toBe(false)
  })

  it('кнопка ведёт на «Анонсы» с этим фильтром', () => {
    const wrapper = mountSection()

    const links = wrapper.findAllComponents(RouterLinkStub)
    const open = links[links.length - 1]

    expect(open?.text()).toBe('Открыть список походов')
    expect(open?.props('to')).toEqual({
      name: 'trips-announces',
      query: { when: ['weekend'], filter: 'f-1' },
    })
  })

  it('свёрнутая секция не рисует ни строк, ни кнопки', () => {
    const wrapper = mountSection({}, false)

    expect(wrapper.find('[data-test="rail-watch-trip"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="rail-watch-open"]').exists()).toBe(false)
    // Счётчик при этом виден: он и есть суть свёрнутой секции.
    expect(wrapper.get('[data-test="rail-count-watch-f-1"]').text()).toBe('7')
  })

  it('пустой шаблон говорит, что ничего не нашлось', () => {
    const wrapper = mountSection({ total: 0, trips: [] })

    expect(wrapper.get('[data-test="rail-watch-empty"]').text()).toContain(
      'Под эти условия ничего не нашлось',
    )
    expect(wrapper.find('[data-test="rail-watch-more"]').exists()).toBe(false)
  })
})

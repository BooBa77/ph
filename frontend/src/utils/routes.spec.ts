import { describe, expect, it } from 'vitest'

import type { RouteFormState } from '@/types/routes'
import {
  activeRouteFilterCount,
  buildRouteListQuery,
  defaultRouteFilters,
  nextRouteVote,
  plainRouteDescription,
  routeDaysLabel,
  routeMovementLabels,
  routeVisitorsLabel,
  routeVisitsLabel,
  validateRouteForm,
} from '@/utils/routes'

const validForm: RouteFormState = {
  name: 'Трёхдневка на Витязь',
  description: 'Ночёвка у [[object:42]]',
  movementTypes: ['walk'],
  daysCount: '3',
  pace: 'average',
  season: 'summer',
  hasTents: false,
}

describe('utils/routes: фильтр и запрос списка', () => {
  it('пустой фильтр не добавляет параметров, кроме сортировки', () => {
    expect(buildRouteListQuery({})).toBe('')
    expect(buildRouteListQuery(defaultRouteFilters())).toBe('sort=rating')
  })

  it('повторяемые параметры уходят отдельными парами', () => {
    const query = buildRouteListQuery({
      ...defaultRouteFilters(),
      movementTypes: ['walk', 'ski'],
      daysMin: 2,
      daysMax: 5,
      paces: ['below_average', 'above_average'],
      seasons: ['winter', 'all_year'],
      visitedBy: ['user-1', 'user-2'],
      sort: 'visits',
      limit: 20,
      offset: 40,
    })

    expect(query).toBe(
      'movementType=walk&movementType=ski&daysMin=2&daysMax=5&pace=below_average&pace=above_average&season=winter&season=all_year&visitedBy=user-1&visitedBy=user-2&sort=visits&limit=20&offset=40',
    )
  })

  it('первая страница не пишет offset=0', () => {
    expect(buildRouteListQuery({ limit: 20, offset: 0 })).toBe('limit=20')
  })

  it('число активных фильтров считает группы, а не отдельные значения', () => {
    const count = activeRouteFilterCount({
      ...defaultRouteFilters(),
      movementTypes: ['walk', 'ski'],
      daysMin: 1,
      daysMax: 5,
      paces: ['average'],
      seasons: ['summer', 'winter'],
      visitedBy: ['user-1'],
    })

    expect(count).toBe(5)
  })

  it('сортировка не считается фильтром', () => {
    expect(activeRouteFilterCount({ ...defaultRouteFilters(), sort: 'visits' })).toBe(0)
  })
})

describe('utils/routes: подписи и голос', () => {
  it('дни склоняются по-русски', () => {
    expect(routeDaysLabel(1)).toBe('1 ходовой день')
    expect(routeDaysLabel(2)).toBe('2 ходовых дня')
    expect(routeDaysLabel(5)).toBe('5 ходовых дней')
  })

  it('прохождения и люди склоняются по-русски', () => {
    expect(routeVisitsLabel(1)).toBe('1 прохождение')
    expect(routeVisitsLabel(3)).toBe('3 прохождения')
    expect(routeVisitsLabel(11)).toBe('11 прохождений')
    expect(routeVisitorsLabel(2)).toBe('2 человека')
  })

  it('типы движения переводятся в подписи', () => {
    expect(routeMovementLabels(['walk', 'raft'])).toEqual(['пешком', 'сплав'])
  })

  it('повторный голос снимается, противоположный заменяет', () => {
    expect(nextRouteVote(null, 1)).toBe(1)
    expect(nextRouteVote(1, 1)).toBeNull()
    expect(nextRouteVote(1, -1)).toBe(-1)
    expect(nextRouteVote(-1, -1)).toBeNull()
  })
})

describe('utils/routes: описание и форма', () => {
  it('в коротком описании токены объектов становятся именами, разметка снимается', () => {
    expect(
      plainRouteDescription(
        '**Важно:** ночёвка у [[object:42]]\n\n- вода',
        { '[[object:42]]': 'Витязь' },
      ),
    ).toBe('Важно: ночёвка у Витязь вода')
  })

  it('без имени объекта остаётся запасная подпись «объект N»', () => {
    expect(plainRouteDescription('Идём к [[object:716]]')).toBe(
      'Идём к объект 716',
    )
  })

  it('длинное описание обрезается многоточием', () => {
    const text = plainRouteDescription('а'.repeat(20), {}, 10)
    expect(text).toHaveLength(10)
    expect(text.endsWith('…')).toBe(true)
  })

  it('корректная форма не даёт ошибок', () => {
    expect(validateRouteForm(validForm)).toEqual({})
  })

  it('пустое название и отсутствие типа движения — ошибки', () => {
    const errors = validateRouteForm({
      ...validForm,
      name: '   ',
      movementTypes: [],
      daysCount: '0',
    })

    expect(errors.name).toBeTruthy()
    expect(errors.movementTypes).toBeTruthy()
    expect(errors.daysCount).toBeTruthy()
  })

  it('слишком длинное название и дробные дни отклоняются', () => {
    const errors = validateRouteForm({
      ...validForm,
      name: 'я'.repeat(201),
      daysCount: '1.5',
    })

    expect(errors.name).toContain('200')
    expect(errors.daysCount).toContain('1 до 365')
  })
})

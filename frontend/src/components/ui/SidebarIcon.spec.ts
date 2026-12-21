import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'

import SidebarIcon from '@/components/ui/SidebarIcon.vue'

/**
 * Иконка «Объекты» — горный хребет (03.12.2026, второй заход).
 *
 * Заказчик забраковал прошлый знак: ровный треугольник и симметричная ломаная
 * снега читались как «треугольник из учебника геометрии». Новый рисунок —
 * залитый силуэт с главной вершиной, второй слева и снегом-вырезом.
 *
 * Проверяем контракт набора: сетка 24, `currentColor`, заливка (на 20 px
 * контур такого силуэта рассыпается), снег — дырка в массе (`evenodd`),
 * а не вторая фигура поверх.
 */
describe('SidebarIcon: tracks (своя иконка «Тропы»)', () => {
  it('рисует слегка изогнутую пунктирную тропинку между ёлок толщиной 2', () => {
    const wrapper = mount(SidebarIcon, { props: { name: 'tracks' } })
    const svg = wrapper.find('svg')

    expect(svg.attributes('viewBox')).toBe('0 0 24 24')
    expect(svg.attributes('fill')).toBe('none')
    expect(svg.attributes('stroke')).toBe('currentColor')
    expect(svg.attributes('stroke-width')).toBe('2.4')
    const group = wrapper.find('g')
    expect(group.attributes('stroke-width')).toBe('2')
    expect(wrapper.findAll('path').length).toBeGreaterThanOrEqual(5)
    expect(wrapper.findAll('circle')).toHaveLength(0)

    // Тропинка — один плавный изгиб, а не частая зигзагообразная волна;
    // зазор пунктира больше толщины штриха, иначе круглые концы его съедают.
    const trail = wrapper.findAll('path').at(-1)
    expect(trail?.attributes('d')).toBe('M4 20Q10 16.5 15 11')
    expect(trail?.attributes('stroke-dasharray')).toBe('1 3')
  })
})

describe('SidebarIcon: routes', () => {
  it('рисует две отметки на карте, соединённые S-образной линией', () => {
    const wrapper = mount(SidebarIcon, { props: { name: 'routes' } })
    const paths = wrapper.findAll('path')

    expect(wrapper.find('svg').attributes('viewBox')).toBe('0 0 24 24')
    // Две метки-капли и линия пути; внутри меток и на концах линии — точки.
    expect(paths).toHaveLength(3)
    expect(wrapper.findAll('circle')).toHaveLength(4)
    expect(wrapper.find('g').attributes('stroke-width')).toBe('1.9')
    expect(paths[0]?.attributes('d')).toContain('M18.5')
    expect(paths[1]?.attributes('d')).toContain('M5.2')
    expect(paths[2]?.attributes('d')).toContain('M18.7')
    expect(paths[2]?.attributes('d')).toContain('c')
  })
})

describe('SidebarIcon: peak', () => {
  it('рисует хребет в общей сетке', () => {
    const wrapper = mount(SidebarIcon, { props: { name: 'peak' } })
    const svg = wrapper.find('svg')

    expect(svg.attributes('viewBox')).toBe('0 0 24 24')
    expect(svg.attributes('stroke-width')).toBe('2.4')
    expect(wrapper.findAll('path')).toHaveLength(1)
  })

  it('залитый силуэт с вырезом-снежником', () => {
    const wrapper = mount(SidebarIcon, { props: { name: 'peak' } })
    const mountain = wrapper.find('path')

    expect(mountain.attributes('fill')).toBe('currentColor')
    expect(mountain.attributes('stroke')).toBe('none')
    expect(mountain.attributes('fill-rule')).toBe('evenodd')
    expect(mountain.attributes('d')).toContain('Z')
    // Две вершины: вторая слева ниже главной, поэтому у ломаной три подъёма.
    expect(mountain.attributes('d')?.match(/[Ll]/g)?.length).toBeGreaterThanOrEqual(3)
  })
})

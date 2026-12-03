import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'

import SidebarIcon from '@/components/ui/SidebarIcon.vue'

/**
 * Иконка «Объекты» — заснеженная вершина (03.12.2026).
 *
 * Проверяем не красоту, а контракт набора: сетка 24, `currentColor`,
 * толщина 2.4, рисунок из двух фигур (гора и снег). Толщина и цвет важны
 * не сами по себе: иконка стоит в колонке рядом с остальными, и другая
 * толщина сразу читается как чужая. Снег отдельной ломаной — чтобы гора
 * не слилась с «предупреждением» (замкнутый треугольник без детали).
 */
describe('SidebarIcon: peak', () => {
  it('рисует вершину и снег в общей сетке', () => {
    const wrapper = mount(SidebarIcon, { props: { name: 'peak' } })
    const svg = wrapper.find('svg')

    expect(svg.attributes('viewBox')).toBe('0 0 24 24')
    expect(svg.attributes('fill')).toBe('none')
    expect(svg.attributes('stroke')).toBe('currentColor')
    expect(svg.attributes('stroke-width')).toBe('2.4')
    expect(wrapper.findAll('path')).toHaveLength(2)
  })

  it('замкнутая гора и отдельная ломаная снега', () => {
    const wrapper = mount(SidebarIcon, { props: { name: 'peak' } })
    const [mountain, snow] = wrapper.findAll('path')

    expect(mountain?.attributes('d')).toContain('Z')
    expect(snow?.attributes('d')).not.toContain('Z')
  })
})

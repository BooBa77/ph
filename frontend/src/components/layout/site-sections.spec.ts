import { describe, expect, it } from 'vitest'

import { SITE_SECTIONS, siteSections } from '@/components/layout/site-sections'

/**
 * Пункт «Объекты» в меню (03.12.2026).
 *
 * Место в списке — решение заказчика: объекты стоят после «Походов» и до
 * «Контактов», потому что это места, куда идут в поход. Порядок проверяем
 * по индексам, а не глазами: перестановка пункта не ломает ни типы, ни
 * сборку, и заметить её можно только так.
 */
describe('site-sections: разделы сайта', () => {
  it('«Профиль» — первым, «Главной» в общем списке нет', () => {
    expect(SITE_SECTIONS[0]).toMatchObject({ to: '/profile/personal', label: 'Профиль' })
    const paths: readonly string[] = SITE_SECTIONS.map((section) => section.to)
    expect(paths).not.toContain('/')
  })

  it('пункт «Треки и маршруты» идёт сразу после «Походов»', () => {
    const trips = SITE_SECTIONS.findIndex((section) => section.to === '/trips')
    const tracks = SITE_SECTIONS.findIndex((section) => section.to === '/tracks')

    expect(tracks).toBe(trips + 1)
    expect(SITE_SECTIONS[tracks]).toMatchObject({
      label: 'Треки и маршруты',
      icon: 'tracks',
    })
  })

  it('«Объекты» стоят сразу после «Треков и маршрутов»', () => {
    const tracks = SITE_SECTIONS.findIndex((section) => section.to === '/tracks')
    const objects = SITE_SECTIONS.findIndex((section) => section.to === '/objects')

    expect(objects).toBe(tracks + 1)
  })

  it('«Объекты» стоят до «Контактов»', () => {
    const objects = SITE_SECTIONS.findIndex((section) => section.to === '/objects')
    const people = SITE_SECTIONS.findIndex((section) => section.to === '/people')

    expect(objects).toBeLessThan(people)
  })

  it('у пункта иконка заснеженной вершины и адрес /objects', () => {
    const objects = SITE_SECTIONS.find((section) => section.to === '/objects')

    expect(objects).toMatchObject({ label: 'Объекты', icon: 'peak' })
  })

  it('админка по-прежнему добавляется в конец, а не растворяется в списке', () => {
    const sections = siteSections(true)

    expect(sections.at(-1)?.to).toBe('/admin')
    expect(siteSections(false).some((section) => section.to === '/admin')).toBe(false)
  })
})

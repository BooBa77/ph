import { mount } from '@vue/test-utils'
import { defineComponent, h } from 'vue'
import { describe, expect, it } from 'vitest'

import RouteFilterPanel from '@/components/routes/RouteFilterPanel.vue'
import { defaultRouteFilters } from '@/utils/routes'

const PersonPickerStub = defineComponent({
  name: 'PersonPicker',
  props: ['modelValue', 'people', 'hint'],
  emits: ['update:modelValue', 'picked'],
  setup() {
    return () => h('div', { 'data-test': 'person-picker-stub' })
  },
})

function mounted() {
  return mount(RouteFilterPanel, {
    props: { modelValue: defaultRouteFilters() },
    global: { stubs: { PersonPicker: PersonPickerStub } },
  })
}

describe('RouteFilterPanel', () => {
  it('свёрнут в details и показывает число активных групп', async () => {
    const wrapper = mounted()
    expect(wrapper.get('[data-test="route-filter"]').element.tagName).toBe('DETAILS')

    await wrapper.setProps({
      modelValue: {
        ...defaultRouteFilters(),
        movementTypes: ['walk'],
        seasons: ['summer'],
      },
    })

    expect(wrapper.get('[data-test="route-filter-active"]').text()).toContain('2')
  })

  it('собирает отмеченные фильтры и отправляет их наверх', async () => {
    const wrapper = mounted()

    await wrapper.get('[data-test="route-filter-movement-walk"]').setValue(true)
    await wrapper.get('[data-test="route-filter-days-min"]').setValue('2')
    await wrapper.get('[data-test="route-filter-days-max"]').setValue('5')
    await wrapper.get('[data-test="route-filter-pace-average"]').setValue(true)
    await wrapper.get('[data-test="route-filter-season-winter"]').setValue(true)
    await wrapper.get('[data-test="route-filter-form"]').trigger('submit')

    expect(wrapper.emitted('apply')?.[0]).toEqual([
      {
        movementTypes: ['walk'],
        daysMin: 2,
        daysMax: 5,
        paces: ['average'],
        seasons: ['winter'],
        visitedBy: [],
        sort: 'rating',
      },
    ])
  })

  it('«Сбросить» отправляет пустой фильтр', async () => {
    const wrapper = mounted()
    await wrapper.get('[data-test="route-filter-movement-walk"]').setValue(true)
    await wrapper.get('[data-test="route-filter-reset"]').trigger('click')

    expect(wrapper.emitted('apply')?.at(-1)).toEqual([defaultRouteFilters()])
  })
})

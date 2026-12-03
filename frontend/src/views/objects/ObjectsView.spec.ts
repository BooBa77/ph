import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import GeoObjectPicker from '@/components/ui/GeoObjectPicker.vue'
import ObjectsView from '@/views/objects/ObjectsView.vue'

/**
 * Экран «Объекты» (03.12.2026).
 *
 * Проверяем то, ради чего раздел сделан: выбор объекта, карточку с типом,
 * именем, районом и координатами, честную пометку приближения и ссылку на
 * источник. Отдельно — пустое состояние «Выбери объект»: без него пустая
 * страница выглядит сломанной.
 *
 * `useRoute`/`useRouter` подменены: экран читает `?object=` и пишет его
 * обратно, а настоящий роутер в юнит-тесте тянет всю историю переходов.
 * `listObjects` нужен моку, потому что его импортирует дочерний
 * `GeoObjectPicker`, даже если в тесте мы его не набираем.
 */
const mocks = vi.hoisted(() => ({
  listObjects: vi.fn(),
  listObjectsByIds: vi.fn(),
  replace: vi.fn(),
  query: {} as Record<string, string>,
}))

vi.mock('@/api/objects', () => ({
  listObjects: mocks.listObjects,
  listObjectsByIds: mocks.listObjectsByIds,
}))

vi.mock('vue-router', () => ({
  useRoute: () => ({ query: mocks.query }),
  useRouter: () => ({ replace: mocks.replace }),
}))

const MUNKU = {
  id: '1774',
  name: 'Мунку-Сардык',
  type: 'вершина',
  url: 'https://nature.baikal.ru/obj.shtml?obj=peak&id=munku',
  latitude: 51.719281,
  longitude: 100.596998,
  coordSource: 'exact' as const,
  parentId: '1760',
  parentName: 'Мунку-Сардык',
}

const DISTRICT = {
  id: '1760',
  name: 'Мунку-Сардык',
  type: 'район',
  url: null,
  latitude: null,
  longitude: null,
  coordSource: null,
  parentId: null,
  parentName: null,
}

describe('ObjectsView', () => {
  beforeEach(() => {
    mocks.listObjects.mockReset()
    mocks.listObjectsByIds.mockReset()
    mocks.replace.mockReset()
    mocks.query = {}
  })

  it('без выбора показывает «Выбери объект» и поле поиска', () => {
    const wrapper = mount(ObjectsView)

    expect(wrapper.find('[data-test="objects-empty"]').text()).toContain('Выбери объект')
    expect(wrapper.findComponent(GeoObjectPicker).exists()).toBe(true)
    expect(mocks.listObjectsByIds).not.toHaveBeenCalled()
  })

  it('открывает объект из ?object= и показывает карточку', async () => {
    mocks.query = { object: '1774' }
    mocks.listObjectsByIds.mockResolvedValue([MUNKU])

    const wrapper = mount(ObjectsView)
    await flushPromises()

    expect(mocks.listObjectsByIds).toHaveBeenCalledWith(['1774'])
    expect(wrapper.find('[data-test="object-type"]').text()).toBe('вершина')
    expect(wrapper.find('[data-test="object-name"]').text()).toBe('Мунку-Сардык')
    expect(wrapper.find('[data-test="object-location"]').text()).toContain('Мунку-Сардык')
    expect(wrapper.find('[data-test="object-map-frame"]').exists()).toBe(true)
  })

  it('карта — nakarte во фрейме, с точкой и именем объекта', async () => {
    mocks.query = { object: '1774' }
    mocks.listObjectsByIds.mockResolvedValue([MUNKU])

    const wrapper = mount(ObjectsView)
    await flushPromises()

    const frame = wrapper.find('[data-test="object-map-frame"]')
    const src = frame.attributes('src') ?? ''

    expect(src).toContain('https://nakarte.me/#m=13/51.719281/100.596998')
    expect(src).toContain('nktp=51.719281/100.596998/%D0%9C%D1%83%D0%BD%D0%BA%D1%83')
    expect(src).toContain('min=1/1/1/1')
    expect(frame.attributes('title')).toBe('Карта: Мунку-Сардык')
    expect(frame.attributes('loading')).toBe('lazy')
    expect(wrapper.find('[data-test="object-exact"]').exists()).toBe(true)

    const link = wrapper.find('[data-test="object-map-link"]')
    expect(link.attributes('href')).toBe(src)
    expect(link.attributes('target')).toBe('_blank')
    expect(link.attributes('rel')).toContain('noopener')
  })

  it('приближение помечено «≈» и открыто на шаг шире', async () => {
    mocks.query = { object: '1774' }
    mocks.listObjectsByIds.mockResolvedValue([
      { ...MUNKU, latitude: 51.7196, longitude: 100.5982, coordSource: 'scheme' },
    ])

    const wrapper = mount(ObjectsView)
    await flushPromises()

    const approx = wrapper.find('[data-test="object-approx"]')
    expect(approx.text()).toContain('≈')
    expect(approx.text()).toContain('По схеме сайта')
    expect(wrapper.find('[data-test="object-exact"]').exists()).toBe(false)

    const src = wrapper.find('[data-test="object-map-frame"]').attributes('src') ?? ''
    expect(src).toContain('#m=12/51.7196/100.5982')
  })

  it('без координат не рисует ссылки на карты и говорит об этом прямо', async () => {
    mocks.query = { object: '1774' }
    mocks.listObjectsByIds.mockResolvedValue([
      { ...MUNKU, latitude: null, longitude: null, coordSource: null },
    ])

    const wrapper = mount(ObjectsView)
    await flushPromises()

    expect(wrapper.find('[data-test="object-no-coordinates"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="object-map-frame"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="object-map-link"]').exists()).toBe(false)
  })

  it('без url не рисует ссылку на источник, но подпись про данные остаётся', async () => {
    mocks.query = { object: '1774' }
    mocks.listObjectsByIds.mockResolvedValue([{ ...MUNKU, url: null }])

    const wrapper = mount(ObjectsView)
    await flushPromises()

    expect(wrapper.find('[data-test="object-source-link"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="object-source-note"]').text()).toContain(
      'nature.baikal.ru',
    )
  })

  it('выбор объекта пишет id в адрес и показывает карточку', async () => {
    mocks.listObjectsByIds.mockResolvedValue([MUNKU])

    const wrapper = mount(ObjectsView)
    wrapper.findComponent(GeoObjectPicker).vm.$emit('select', MUNKU)
    await flushPromises()

    expect(mocks.replace).toHaveBeenCalledWith({ query: { object: '1774' } })
    expect(wrapper.find('[data-test="object-card"]').exists()).toBe(true)
  })

  it('id, которого нет в справочнике, — понятная ошибка, а не пустой экран', async () => {
    mocks.query = { object: '999999' }
    mocks.listObjectsByIds.mockResolvedValue([])

    const wrapper = mount(ObjectsView)
    await flushPromises()

    expect(wrapper.find('[data-test="object-error"]').text()).toContain('нет в справочнике')
  })

  it('район кликабельный, открывает свой объект и показывает «Назад»', async () => {
    mocks.query = { object: '1774' }
    mocks.listObjectsByIds.mockImplementation(async (ids: string[]) =>
      ids[0] === '1760' ? [DISTRICT] : [MUNKU],
    )

    const wrapper = mount(ObjectsView)
    await flushPromises()

    const district = wrapper.find('[data-test="object-district"]')
    expect(district.text()).toBe('Мунку-Сардык')
    expect(wrapper.find('[data-test="object-back"]').exists()).toBe(false)

    await district.trigger('click')
    await flushPromises()

    expect(mocks.listObjectsByIds).toHaveBeenLastCalledWith(['1760'])
    expect(wrapper.find('[data-test="object-type"]').text()).toBe('район')
    expect(mocks.replace).toHaveBeenLastCalledWith({ query: { object: '1760' } })
    expect(wrapper.find('[data-test="object-back"]').exists()).toBe(true)

    mocks.listObjectsByIds.mockResolvedValue([MUNKU])
    await wrapper.find('[data-test="object-back"]').trigger('click')
    await flushPromises()

    expect(mocks.listObjectsByIds).toHaveBeenLastCalledWith(['1774'])
    expect(wrapper.find('[data-test="object-name"]').text()).toBe('Мунку-Сардык')
    expect(wrapper.find('[data-test="object-back"]').exists()).toBe(false)
    expect(mocks.replace).toHaveBeenLastCalledWith({ query: { object: '1774' } })
  })

  it('район без parentId — текст, а не ссылка в никуда', async () => {
    mocks.query = { object: '1774' }
    mocks.listObjectsByIds.mockResolvedValue([{ ...MUNKU, parentId: null }])

    const wrapper = mount(ObjectsView)
    await flushPromises()

    expect(wrapper.find('[data-test="object-location"]').text()).toContain('Мунку-Сардык')
    expect(wrapper.find('[data-test="object-district"]').exists()).toBe(false)
  })

  it('выбор через поиск начинает путь заново — «Назад» не возвращает в старую цепочку', async () => {
    mocks.query = { object: '1774' }
    mocks.listObjectsByIds.mockImplementation(async (ids: string[]) =>
      ids[0] === '1760' ? [DISTRICT] : [MUNKU],
    )

    const wrapper = mount(ObjectsView)
    await flushPromises()
    await wrapper.find('[data-test="object-district"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-test="object-back"]').exists()).toBe(true)

    wrapper.findComponent(GeoObjectPicker).vm.$emit('select', MUNKU)
    await flushPromises()

    expect(wrapper.find('[data-test="object-back"]').exists()).toBe(false)
  })
})

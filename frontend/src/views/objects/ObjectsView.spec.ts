import { flushPromises, mount, RouterLinkStub } from '@vue/test-utils'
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
 * С 03.12.2026 под карточкой — «Походы» и «Бывалые туристы». Здесь
 * проверяется не вёрстка, а поведение: строки походов показывают имена
 * участников (организатор первым), а не цель; строки ведут на `/trips/:id`
 * и `/people/:id`; пустые секции не рисуются, больше десяти строк
 * сворачиваются, а усечённый сервером список не выдаёт себя за полный.
 *
 * `useRoute`/`useRouter` подменены: экран читает `?object=` и пишет его
 * обратно, а настоящий роутер в юнит-тесте тянет всю историю переходов.
 * `listObjects` нужен моку, потому что его импортирует дочерний
 * `GeoObjectPicker`, даже если в тесте мы его не набираем.
 */
const mocks = vi.hoisted(() => ({
  listObjects: vi.fn(),
  listObjectsByIds: vi.fn(),
  listObjectsByAuthor: vi.fn(),
  listObjectChildren: vi.fn(),
  listDistricts: vi.fn(),
  getObjectRelations: vi.fn(),
  markObjectVisited: vi.fn(),
  cancelObjectVisited: vi.fn(),
  refineObjectCoordinates: vi.fn(),
  createObject: vi.fn(),
  updateObject: vi.fn(),
  deleteObject: vi.fn(),
  replace: vi.fn(),
  query: {} as Record<string, string>,
  /** Группы смотрящего: тесты меняют их перед монтированием. */
  groups: [] as string[],
  /** Id смотрящего: по нему карточка решает, «мой» ли объект. */
  userId: 'user-me',
}))

vi.mock('@/api/objects', () => ({
  listObjects: mocks.listObjects,
  listObjectsByIds: mocks.listObjectsByIds,
  listObjectsByAuthor: mocks.listObjectsByAuthor,
  listObjectChildren: mocks.listObjectChildren,
  listDistricts: mocks.listDistricts,
  getObjectRelations: mocks.getObjectRelations,
  markObjectVisited: mocks.markObjectVisited,
  cancelObjectVisited: mocks.cancelObjectVisited,
  refineObjectCoordinates: mocks.refineObjectCoordinates,
  createObject: mocks.createObject,
  updateObject: mocks.updateObject,
  deleteObject: mocks.deleteObject,
}))

/**
 * Права на экране — подсказка из профиля. В тестах стор подменён простым
 * объектом: `useAuthStore` без Pinia упал бы, а проверяем мы не хранилище,
 * а какие поля экран рисует по списку групп.
 */
vi.mock('@/stores/auth', () => ({
  useAuthStore: () => ({ user: { id: mocks.userId, groups: mocks.groups } }),
}))

vi.mock('vue-router', () => ({
  useRoute: () => ({ query: mocks.query }),
  useRouter: () => ({ replace: mocks.replace }),
  // `RouterLink` импортируется компонентом; в тестах он подменяется
  // `RouterLinkStub`, но модуль-мок обязан отдать хоть что-то.
  RouterLink: { name: 'RouterLink', props: ['to'], render: () => null },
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

/** Авторский объект (05.12.2026): у него есть автор и дата создания. */
const AUTHOR = {
  id: 'author-1',
  displayName: 'Борис',
  avatarUrl: '/uploads/boris.webp',
}

const AUTHORED = {
  ...MUNKU,
  url: null,
  author: AUTHOR,
  createdAt: '2026-12-05T10:15:00.000Z',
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

const CHILD_PEAK = {
  id: '1775',
  name: 'Пик Мунку-Сардык',
  type: 'вершина',
  url: null,
  latitude: null,
  longitude: null,
  coordSource: null,
  parentId: '1760',
  parentName: 'Мунку-Сардык',
}

const CHILD_LAKE = {
  id: '1780',
  name: 'Озеро у перевала',
  type: 'озеро',
  url: null,
  latitude: null,
  longitude: null,
  coordSource: null,
  parentId: '1760',
  parentName: 'Мунку-Сардык',
}

const RELATION_TRIP = {
  id: '193',
  title: 'Хамар-Дабан',
  participants: [
    { id: 'user-mikhail', displayName: 'Михаил' },
    { id: 'user-anna', displayName: 'Анна' },
  ],
  routePreview: 'Подход от станции, ночёвка у озера',
  startsAt: '2026-11-14T02:00:00.000Z',
  endsAt: '2026-11-18T10:00:00.000Z',
  completedAt: '2026-11-22T07:40:39.847Z',
}

const RELATION_TRIP_NO_DATES = {
  id: '194',
  title: 'Хамар-Дабан',
  participants: [{ id: 'user-anna', displayName: 'Анна' }],
  routePreview: null,
  startsAt: null,
  endsAt: null,
  completedAt: '2026-11-22T07:40:39.847Z',
}

const RELATION_PERSON = {
  id: 'user-anna',
  displayName: 'Анна',
  avatarUrl: null,
  source: 'trip' as const,
  lastTripAt: '2026-11-14T02:00:00.000Z',
  visitYear: null,
  visitMonth: null,
  visitDay: null,
  canCancel: false,
}

/** Ручная отметка — своя, её можно снять крестиком. */
const MANUAL_PERSON = {
  id: 'user-me',
  displayName: 'Я',
  avatarUrl: null,
  source: 'manual' as const,
  lastTripAt: null,
  visitYear: 2024,
  visitMonth: null,
  visitDay: null,
  canCancel: true,
}

/** Пустой ответ по умолчанию: большинство тестов не про списки. */
function emptyRelations() {
  return {
    trips: { items: [], total: 0 },
    people: {
      items: [],
      total: 0,
      usersTotal: 390,
      sharePercent: 0,
      viewerVisited: false,
    },
  }
}

describe('ObjectsView', () => {
  beforeEach(() => {
    mocks.listObjects.mockReset()
    mocks.listObjectsByIds.mockReset()
    mocks.listObjectsByAuthor.mockReset()
    mocks.listObjectsByAuthor.mockResolvedValue([])
    mocks.listObjectChildren.mockReset()
    mocks.listObjectChildren.mockResolvedValue([])
    mocks.listDistricts.mockReset()
    mocks.listDistricts.mockResolvedValue([DISTRICT])
    mocks.getObjectRelations.mockReset()
    mocks.getObjectRelations.mockResolvedValue(emptyRelations())
    mocks.markObjectVisited.mockReset()
    mocks.markObjectVisited.mockResolvedValue(undefined)
    mocks.cancelObjectVisited.mockReset()
    mocks.cancelObjectVisited.mockResolvedValue(undefined)
    mocks.refineObjectCoordinates.mockReset()
    mocks.createObject.mockReset()
    mocks.updateObject.mockReset()
    mocks.deleteObject.mockReset()
    mocks.deleteObject.mockResolvedValue(undefined)
    mocks.replace.mockReset()
    mocks.query = {}
    mocks.groups = []
    mocks.userId = 'user-me'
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

  it('показывает ударение в скобках, если оно заполнено', async () => {
    mocks.query = { object: '1774' }
    mocks.listObjectsByIds.mockResolvedValue([
      { ...MUNKU, name: 'Хабарай', nameStressed: 'Хабара́й' },
    ])

    const wrapper = mount(ObjectsView)
    await flushPromises()

    const name = wrapper.find('[data-test="object-name"]')
    expect(name.text()).toContain('Хабарай')
    expect(name.text()).toContain('Хабара́й')
    expect(wrapper.find('[data-test="object-name-stressed"]').exists()).toBe(true)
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
    // Текст «Точные GPS-координаты сайта.» убран по просьбе заказчика:
    // точность visible только когда она приближённая.
    expect(wrapper.find('[data-test="object-exact"]').exists()).toBe(false)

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

  it('без url не рисует ссылку на источник и не оставляет подписи про данные', async () => {
    mocks.query = { object: '1774' }
    mocks.listObjectsByIds.mockResolvedValue([{ ...MUNKU, url: null }])

    const wrapper = mount(ObjectsView)
    await flushPromises()

    expect(wrapper.find('[data-test="object-source-link"]').exists()).toBe(false)
    // Замечание заказчика 03.12.2026: подписи «Данные и ссылка: …» больше нет.
    expect(wrapper.find('[data-test="object-source-note"]').exists()).toBe(false)
    expect(wrapper.text()).not.toContain('Данные и ссылка')
  })

  it('у объекта с url есть только ссылка на источник, без подписи', async () => {
    mocks.query = { object: '1774' }
    mocks.listObjectsByIds.mockResolvedValue([MUNKU])

    const wrapper = mount(ObjectsView)
    await flushPromises()

    expect(wrapper.find('[data-test="object-source-link"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="object-source-note"]').exists()).toBe(false)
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

  it('у родителя показывает детей группами по типу, карты нет', async () => {
    mocks.query = { object: '1760' }
    mocks.listObjectsByIds.mockResolvedValue([
      { ...DISTRICT, latitude: 51.7, longitude: 100.6, coordSource: 'exact' },
    ])
    mocks.listObjectChildren.mockResolvedValue([CHILD_PEAK, CHILD_LAKE])

    const wrapper = mount(ObjectsView)
    await flushPromises()

    expect(mocks.listObjectChildren).toHaveBeenCalledWith('1760')
    expect(wrapper.find('[data-test="object-map-frame"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="object-no-coordinates"]').exists()).toBe(false)

    const groups = wrapper.findAll('[data-test="object-child-group"]')
    expect(groups).toHaveLength(2)
    expect(groups[0]?.text()).toContain('вершина')
    expect(groups[1]?.text()).toContain('озеро')
    expect(wrapper.findAll('[data-test="object-child"]')).toHaveLength(2)
  })

  it('ребёнок кликабельный: открывает карточку и добавляет «Назад»', async () => {
    mocks.query = { object: '1760' }
    mocks.listObjectsByIds.mockResolvedValue([DISTRICT])
    mocks.listObjectChildren.mockResolvedValue([CHILD_PEAK])

    const wrapper = mount(ObjectsView)
    await flushPromises()

    await wrapper.find('[data-test="object-child"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-test="object-name"]').text()).toBe('Пик Мунку-Сардык')
    expect(wrapper.find('[data-test="object-back"]').exists()).toBe(true)
    expect(mocks.replace).toHaveBeenLastCalledWith({ query: { object: '1775' } })
  })

  it('в группе больше десяти детей — показывает десять и «Показать все»', async () => {
    mocks.query = { object: '1760' }
    mocks.listObjectsByIds.mockResolvedValue([DISTRICT])
    mocks.listObjectChildren.mockResolvedValue(
      Array.from({ length: 12 }, (_, index) => ({
        ...CHILD_PEAK,
        id: String(1800 + index),
        name: `Вершина ${index + 1}`,
      })),
    )

    const wrapper = mount(ObjectsView)
    await flushPromises()

    expect(wrapper.findAll('[data-test="object-child"]')).toHaveLength(10)

    const more = wrapper.find('[data-test="object-children-more"]')
    expect(more.text()).toContain('Показать все (12)')
    await more.trigger('click')

    expect(wrapper.findAll('[data-test="object-child"]')).toHaveLength(12)
    expect(wrapper.find('[data-test="object-children-more"]').text()).toContain('Свернуть')
  })

  it('у листа карта остаётся, детей нет', async () => {
    mocks.query = { object: '1774' }
    mocks.listObjectsByIds.mockResolvedValue([MUNKU])
    mocks.listObjectChildren.mockResolvedValue([])

    const wrapper = mount(ObjectsView)
    await flushPromises()

    expect(wrapper.find('[data-test="object-children"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="object-map-frame"]').exists()).toBe(true)
  })

  it('поход показывает участников, а не цель; люди называются «Бывалые туристы»', async () => {
    mocks.query = { object: '1774' }
    mocks.listObjectsByIds.mockResolvedValue([MUNKU])
    mocks.getObjectRelations.mockResolvedValue({
      trips: { items: [RELATION_TRIP, RELATION_TRIP_NO_DATES], total: 2 },
      people: { items: [RELATION_PERSON], total: 1 },
    })

    const wrapper = mount(ObjectsView, {
      global: { stubs: { RouterLink: RouterLinkStub } },
    })
    await flushPromises()

    expect(mocks.getObjectRelations).toHaveBeenCalledWith('1774')

    const trips = wrapper.find('[data-test="object-trips"]')
    expect(trips.text()).toContain('2 похода')
    // Замечание заказчика: цель под объектом повторяет имя объекта, поэтому
    // поход представляют идущие люди, организатор первым.
    expect(trips.text()).toContain('Михаил, Анна')
    expect(trips.text()).not.toContain('Хамар-Дабан')
    // «Завершён» в этом списке не пишется: других походов тут нет.
    expect(trips.text()).not.toContain('Завершён')
    // Поход без дат честно говорит об этом.
    expect(trips.text()).toContain('Без дат')

    const people = wrapper.find('[data-test="object-people"]')
    // Заголовок секции — количество с долей, а не слово «Бывалые туристы».
    expect(people.text()).toContain('1 бывалый')
    expect(people.text()).toContain('% от всех')
    expect(people.text()).toContain('Анна')
    expect(people.text()).toContain('последний поход')

    const links = wrapper.findAllComponents(RouterLinkStub)
    expect(links.map((link) => link.props('to'))).toEqual([
      { name: 'trip', params: { id: '193' } },
      { name: 'trip', params: { id: '194' } },
      { name: 'person', params: { id: 'user-anna' } },
    ])
  })

  it('маршрут идёт между участниками и датами; без маршрута строки нет', async () => {
    mocks.query = { object: '1774' }
    mocks.listObjectsByIds.mockResolvedValue([MUNKU])
    mocks.getObjectRelations.mockResolvedValue({
      trips: { items: [RELATION_TRIP, RELATION_TRIP_NO_DATES], total: 2 },
      people: emptyRelations().people,
    })

    const wrapper = mount(ObjectsView, {
      global: { stubs: { RouterLink: RouterLinkStub } },
    })
    await flushPromises()

    const rows = wrapper.findAll('[data-test="object-trip"]')
    const withRoute = rows[0]?.findAll('span').map((span) => span.text()) ?? []
    expect(withRoute).toHaveLength(3)
    expect(withRoute[0]).toBe('Михаил, Анна')
    expect(withRoute[1]).toBe('Подход от станции, ночёвка у озера')
    expect(withRoute[2]).toContain('2026')

    const withoutRoute = rows[1]?.findAll('span').map((span) => span.text()) ?? []
    expect(withoutRoute).toHaveLength(2)
    expect(withoutRoute[0]).toBe('Анна')
    expect(withoutRoute[1]).toBe('Без дат')
  })

  it('если у похода не осталось идущих, строку называет цель', async () => {
    mocks.query = { object: '1774' }
    mocks.listObjectsByIds.mockResolvedValue([MUNKU])
    mocks.getObjectRelations.mockResolvedValue({
      trips: {
        items: [{ ...RELATION_TRIP, participants: [] }],
        total: 1,
      },
      people: emptyRelations().people,
    })

    const wrapper = mount(ObjectsView, {
      global: { stubs: { RouterLink: RouterLinkStub } },
    })
    await flushPromises()

    expect(wrapper.find('[data-test="object-trips"]').text()).toContain('Хамар-Дабан')
  })

  it('пустые секции походов и бывалых не рисуются вовсе', async () => {
    mocks.query = { object: '1774' }
    mocks.listObjectsByIds.mockResolvedValue([MUNKU])

    const wrapper = mount(ObjectsView, {
      global: { stubs: { RouterLink: RouterLinkStub } },
    })
    await flushPromises()

    // Блок под карточкой остаётся ради кнопки «Я здесь был», но пустых
    // секций в нём нет.
    expect(wrapper.find('[data-test="object-trips"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="object-people"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="object-visit-start"]').exists()).toBe(true)
  })

  it('походов больше десяти — показывает десять и «Показать все»', async () => {
    mocks.query = { object: '1774' }
    mocks.listObjectsByIds.mockResolvedValue([MUNKU])
    mocks.getObjectRelations.mockResolvedValue({
      trips: {
        items: Array.from({ length: 12 }, (_, index) => ({
          ...RELATION_TRIP,
          id: String(200 + index),
          title: `Поход ${index + 1}`,
        })),
        total: 12,
      },
      people: emptyRelations().people,
    })

    const wrapper = mount(ObjectsView, {
      global: { stubs: { RouterLink: RouterLinkStub } },
    })
    await flushPromises()

    expect(wrapper.findAll('[data-test="object-trip"]')).toHaveLength(10)

    const more = wrapper.find('[data-test="object-trips-more"]')
    expect(more.text()).toContain('Показать все (12)')
    await more.trigger('click')

    expect(wrapper.findAll('[data-test="object-trip"]')).toHaveLength(12)
    expect(wrapper.find('[data-test="object-trips-more"]').text()).toContain('Свернуть')
  })

  it('людей больше десяти — сворачивает так же', async () => {
    mocks.query = { object: '1774' }
    mocks.listObjectsByIds.mockResolvedValue([MUNKU])
    mocks.getObjectRelations.mockResolvedValue({
      trips: emptyRelations().trips,
      people: {
        items: Array.from({ length: 11 }, (_, index) => ({
          ...RELATION_PERSON,
          id: `user-${index}`,
          displayName: `Человек ${index + 1}`,
        })),
        total: 11,
      },
    })

    const wrapper = mount(ObjectsView, {
      global: { stubs: { RouterLink: RouterLinkStub } },
    })
    await flushPromises()

    expect(wrapper.findAll('[data-test="object-person"]')).toHaveLength(10)

    const more = wrapper.find('[data-test="object-people-more"]')
    expect(more.text()).toContain('Показать все (11)')
    await more.trigger('click')

    expect(wrapper.findAll('[data-test="object-person"]')).toHaveLength(11)
    expect(wrapper.find('[data-test="object-people-more"]').text()).toContain('Свернуть')
  })

  it('усечённый сервером список не выдаёт себя за полный', async () => {
    mocks.query = { object: '1774' }
    mocks.listObjectsByIds.mockResolvedValue([MUNKU])
    mocks.getObjectRelations.mockResolvedValue({
      trips: {
        items: Array.from({ length: 10 }, (_, index) => ({
          ...RELATION_TRIP,
          id: String(200 + index),
        })),
        // Сервер отдал 10 строк, а всего нашлось 25: кнопка считает total.
        total: 25,
      },
      people: emptyRelations().people,
    })

    const wrapper = mount(ObjectsView, {
      global: { stubs: { RouterLink: RouterLinkStub } },
    })
    await flushPromises()

    const more = wrapper.find('[data-test="object-trips-more"]')
    expect(more.text()).toContain('Показать все (25)')
    await more.trigger('click')

    expect(wrapper.find('[data-test="object-trips-partial"]').text()).toContain(
      'Показаны первые 10 из 25',
    )
  })

  it('у озера карта есть: площадной объект, масштаб 13', async () => {
    mocks.query = { object: '1774' }
    mocks.listObjectsByIds.mockResolvedValue([{ ...MUNKU, type: 'озеро' }])

    const wrapper = mount(ObjectsView)
    await flushPromises()

    expect(wrapper.find('[data-test="object-map-frame"]').exists()).toBe(true)
    const src = wrapper.find('[data-test="object-map-frame"]').attributes('src') ?? ''
    expect(src).toContain('#m=13/51.719281/100.596998')
  })

  it('масштаб из книги перекрывает правило карточки', async () => {
    mocks.query = { object: '1774' }
    mocks.listObjectsByIds.mockResolvedValue([
      { ...MUNKU, type: 'озеро', mapScale: 15 },
    ])

    const wrapper = mount(ObjectsView)
    await flushPromises()

    const src = wrapper.find('[data-test="object-map-frame"]').attributes('src') ?? ''
    expect(src).toContain('#m=15/51.719281/100.596998')
  })

  it('карта у скальника — тоже точечный тип', async () => {
    mocks.query = { object: '1774' }
    mocks.listObjectsByIds.mockResolvedValue([{ ...MUNKU, type: 'скальник' }])

    const wrapper = mount(ObjectsView)
    await flushPromises()

    expect(wrapper.find('[data-test="object-map-frame"]').exists()).toBe(true)
  })

  it('кнопка «Я здесь был» есть у точечного объекта даже без списков', async () => {
    mocks.query = { object: '1774' }
    mocks.listObjectsByIds.mockResolvedValue([MUNKU])

    const wrapper = mount(ObjectsView, {
      global: { stubs: { RouterLink: RouterLinkStub } },
    })
    await flushPromises()

    // Пустые секции не рисуются, но кнопке отметиться место есть.
    expect(wrapper.find('[data-test="object-relations"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="object-trips"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="object-people"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="object-visit-start"]').text()).toContain('Я здесь был')
  })

  it('у бывалого кнопки нет: viewerVisited с сервера', async () => {
    mocks.query = { object: '1774' }
    mocks.listObjectsByIds.mockResolvedValue([MUNKU])
    mocks.getObjectRelations.mockResolvedValue({
      trips: emptyRelations().trips,
      people: { ...emptyRelations().people, viewerVisited: true },
    })

    const wrapper = mount(ObjectsView, {
      global: { stubs: { RouterLink: RouterLinkStub } },
    })
    await flushPromises()

    expect(wrapper.find('[data-test="object-visit"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="object-relations"]').exists()).toBe(false)
  })

  it('«Дату помнишь?» → «Нет»: сохраняет отметку без даты и перечитывает список', async () => {
    mocks.query = { object: '1774' }
    mocks.listObjectsByIds.mockResolvedValue([MUNKU])

    const wrapper = mount(ObjectsView, {
      global: { stubs: { RouterLink: RouterLinkStub } },
    })
    await flushPromises()

    await wrapper.find('[data-test="object-visit-start"]').trigger('click')
    expect(wrapper.find('[data-test="object-visit-question"]').text()).toBe('Дату помнишь?')

    await wrapper.find('[data-test="object-visit-no"]').trigger('click')
    await flushPromises()

    expect(mocks.markObjectVisited).toHaveBeenCalledWith('1774', {})
    expect(mocks.getObjectRelations).toHaveBeenCalledTimes(2)
  })

  it('«Да» + полная дата: уходит год, месяц и день', async () => {
    mocks.query = { object: '1774' }
    mocks.listObjectsByIds.mockResolvedValue([MUNKU])

    const wrapper = mount(ObjectsView, {
      global: { stubs: { RouterLink: RouterLinkStub } },
    })
    await flushPromises()

    await wrapper.find('[data-test="object-visit-start"]').trigger('click')
    await wrapper.find('[data-test="object-visit-yes"]').trigger('click')

    await wrapper.find('[data-test="object-visit-year"]').setValue('2019')
    await wrapper.find('[data-test="object-visit-precision-day"]').setValue()
    await wrapper.find('[data-test="object-visit-month"]').setValue('6')
    await wrapper.find('[data-test="object-visit-day"]').setValue('14')

    await wrapper.find('[data-test="object-visit-save"]').trigger('click')
    await flushPromises()

    expect(mocks.markObjectVisited).toHaveBeenCalledWith('1774', {
      year: 2019,
      month: 6,
      day: 14,
    })
  })

  it('«Да» + только год: месяц и день не отправляются', async () => {
    mocks.query = { object: '1774' }
    mocks.listObjectsByIds.mockResolvedValue([MUNKU])

    const wrapper = mount(ObjectsView, {
      global: { stubs: { RouterLink: RouterLinkStub } },
    })
    await flushPromises()

    await wrapper.find('[data-test="object-visit-start"]').trigger('click')
    await wrapper.find('[data-test="object-visit-yes"]').trigger('click')
    await wrapper.find('[data-test="object-visit-year"]').setValue('2019')
    await wrapper.find('[data-test="object-visit-save"]').trigger('click')
    await flushPromises()

    expect(mocks.markObjectVisited).toHaveBeenCalledWith('1774', { year: 2019 })
  })

  it('крестик у своего имени снимает ручную отметку', async () => {
    mocks.query = { object: '1774' }
    mocks.listObjectsByIds.mockResolvedValue([MUNKU])
    mocks.getObjectRelations.mockResolvedValue({
      trips: emptyRelations().trips,
      people: {
        items: [RELATION_PERSON, MANUAL_PERSON],
        total: 2,
        usersTotal: 4,
        sharePercent: 50,
        viewerVisited: true,
      },
    })

    const wrapper = mount(ObjectsView, {
      global: { stubs: { RouterLink: RouterLinkStub } },
    })
    await flushPromises()

    // Заголовок — количество с долей.
    expect(wrapper.find('[data-test="object-people-title"]').text()).toContain(
      '2 бывалых',
    )
    expect(wrapper.find('[data-test="object-people-title"]').text()).toContain('50,00% от всех')

    // Крестик только у ручной строки, у походной его нет.
    const cancels = wrapper.findAll('[data-test="object-person-cancel"]')
    expect(cancels).toHaveLength(1)

    await cancels[0]?.trigger('click')
    await flushPromises()

    expect(mocks.cancelObjectVisited).toHaveBeenCalledWith('1774')
    expect(mocks.getObjectRelations).toHaveBeenCalledTimes(2)
  })

  /**
   * Уточнение координат (05.12.2026): поле — только картографу.
   *
   * Проверяем и видимость, и сам запрос: сервер берёт координаты из ссылки,
   * поэтому фронт не разбирает её сам, а отправляет как есть.
   */
  it('картографу показывает поле ссылки и отправляет её на сервер', async () => {
    mocks.groups = ['cartographers']
    mocks.query = { object: '1774' }
    mocks.listObjectsByIds.mockResolvedValue([MUNKU])
    mocks.refineObjectCoordinates.mockResolvedValue({
      ...MUNKU,
      latitude: 51.51881,
      longitude: 103.6336,
      coordSource: 'exact',
      mapScale: 14,
    })

    const wrapper = mount(ObjectsView, {
      global: { stubs: { RouterLink: RouterLinkStub } },
    })
    await flushPromises()

    expect(wrapper.find('[data-test="object-refine"]').exists()).toBe(true)

    await wrapper.find('[data-test="object-refine-url"]').setValue(
      'https://nakarte.me/#m=14/51.51881/103.63360&min=1/1/1/1&l=O',
    )
    await wrapper.find('[data-test="object-refine-submit"]').trigger('click')
    await flushPromises()

    expect(mocks.refineObjectCoordinates).toHaveBeenCalledWith(
      '1774',
      'https://nakarte.me/#m=14/51.51881/103.63360&min=1/1/1/1&l=O',
    )
    expect(wrapper.find('[data-test="object-refine-success"]').text()).toContain(
      'Координаты обновлены',
    )
  })

  it('без группы картографов поля уточнения нет', async () => {
    mocks.query = { object: '1774' }
    mocks.listObjectsByIds.mockResolvedValue([MUNKU])

    const wrapper = mount(ObjectsView, {
      global: { stubs: { RouterLink: RouterLinkStub } },
    })
    await flushPromises()

    expect(wrapper.find('[data-test="object-refine"]').exists()).toBe(false)
  })

  /**
   * Заказчик (06.12.2026): у объекта без координат поле ссылки есть, но
   * человеку негде поставить точку. Нужен такой же фрейм карты, как в форме
   * исследователя. У объекта с координатами фрейм уже нарисован выше, и
   * второй показывал бы то же самое.
   */
  it('у объекта без координат картограф видит фрейм карты, как при создании', async () => {
    mocks.groups = ['cartographers']
    mocks.query = { object: '1774' }
    mocks.listObjectsByIds.mockResolvedValue([
      { ...MUNKU, latitude: null, longitude: null, coordSource: null },
    ])

    const wrapper = mount(ObjectsView)
    await flushPromises()

    const frame = wrapper.find('[data-test="object-refine-map-frame"]')
    expect(frame.exists()).toBe(true)
    expect(frame.attributes('src')).toContain('https://nakarte.me/#m=7/')
    expect(wrapper.find('[data-test="object-refine-url"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="object-refine-map-link"]').exists()).toBe(true)
    // Карты объекта у такого объекта нет — она появляется только после
    // того, как координаты записаны.
    expect(wrapper.find('[data-test="object-map-frame"]').exists()).toBe(false)
  })

  it('у объекта с координатами второго фрейма в блоке картографа нет', async () => {
    mocks.groups = ['cartographers']
    mocks.query = { object: '1774' }
    mocks.listObjectsByIds.mockResolvedValue([MUNKU])

    const wrapper = mount(ObjectsView)
    await flushPromises()

    expect(wrapper.find('[data-test="object-map-frame"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="object-refine-map-frame"]').exists()).toBe(false)
  })

  /**
   * «Мои объекты» (06.12.2026): секция собирает ссылки на созданные
   * человеком объекты строкой {дата создания + район + тип + название}.
   * Пустая секция не рисуется вовсе — «Мои объекты (0)» читается как
   * поломка.
   */
  it('«Мои объекты»: строка из даты, района, типа и названия, со ссылкой', async () => {
    mocks.listObjectsByAuthor.mockResolvedValue([
      {
        ...AUTHORED,
        id: '5001',
        name: 'Пик Черского',
        type: 'вершина',
        parentId: '4001',
        parentName: 'Олхинское плато',
        createdAt: '2026-12-05T10:15:00.000Z',
      },
    ])

    const wrapper = mount(ObjectsView, {
      global: { stubs: { RouterLink: RouterLinkStub } },
    })
    await flushPromises()

    expect(mocks.listObjectsByAuthor).toHaveBeenCalledWith('user-me')
    expect(wrapper.find('[data-test="object-mine"]').exists()).toBe(true)

    const row = wrapper.findComponent<typeof RouterLinkStub>('[data-test="created-object"]')
    expect(row.find('[data-test="created-object-date"]').text()).toContain('2026')
    expect(row.find('[data-test="created-object-district"]').text()).toBe(
      'Олхинское плато',
    )
    expect(row.find('[data-test="created-object-type"]').text()).toBe('вершина')
    expect(row.find('[data-test="created-object-name"]').text()).toBe('Пик Черского')
    expect(row.props('to')).toEqual({ path: '/objects', query: { object: '5001' } })
  })

  it('без созданных объектов секции «Мои объекты» нет', async () => {
    const wrapper = mount(ObjectsView)
    await flushPromises()

    expect(mocks.listObjectsByAuthor).toHaveBeenCalled()
    expect(wrapper.find('[data-test="object-mine"]').exists()).toBe(false)
  })

  /**
   * Исследователь (05.12.2026): кнопка и форма. Район выбирается тем же
   * `GeoObjectPicker`, что и объект; в форме он второй по счёту.
   */
  it('исследователь добавляет объект с типом, районом и ссылкой', async () => {
    mocks.groups = ['researchers']
    mocks.createObject.mockResolvedValue({
      ...MUNKU,
      id: '5001',
      name: 'Пик Черского',
      type: 'вершина',
      parentId: DISTRICT.id,
      parentName: DISTRICT.name,
      latitude: 51.51881,
      longitude: 103.6336,
      coordSource: 'exact',
    })

    const wrapper = mount(ObjectsView, {
      global: { stubs: { RouterLink: RouterLinkStub } },
    })
    await flushPromises()

    expect(wrapper.find('[data-test="object-add-start"]').exists()).toBe(true)

    await wrapper.find('[data-test="object-add-start"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-test="object-add-form"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="object-add-map-frame"]').exists()).toBe(true)
    expect(
      wrapper.find('[data-test="object-add-type"]').findAll('option'),
    ).toHaveLength(5)

    // Список районов свёрнут, пока поле не тронули (06.12.2026).
    expect(
      wrapper.find('[data-test="object-add-district-options"]').exists(),
    ).toBe(false)

    await wrapper.find('[data-test="object-add-district-search"]').trigger('focus')
    await flushPromises()

    const districtOptions = wrapper.findAll('[data-test="object-add-district-option"]')
    expect(districtOptions[0]?.text()).toContain(DISTRICT.name)
    await districtOptions[0]?.trigger('click')
    await flushPromises()

    expect(
      wrapper.find('[data-test="object-add-district-options"]').exists(),
    ).toBe(false)

    await wrapper.find('[data-test="object-add-url"]').setValue(
      'https://nakarte.me/#m=14/51.51881/103.63360&nktp=51.51881/103.63360/Пик%20Черского',
    )
    await wrapper.find('[data-test="object-add-submit"]').trigger('click')
    await flushPromises()

    expect(mocks.createObject).toHaveBeenCalledWith({
      name: undefined,
      type: 'вершина',
      parentId: DISTRICT.id,
      nakarteUrl:
        'https://nakarte.me/#m=14/51.51881/103.63360&nktp=51.51881/103.63360/Пик%20Черского',
    })
    expect(wrapper.find('[data-test="object-notice"]').text()).toContain('Пик Черского')
  })

  it('в списке районов нет объектов других типов, а ввод фильтрует', async () => {
    mocks.groups = ['researchers']
    mocks.listDistricts.mockResolvedValue([
      DISTRICT,
      { ...CHILD_PEAK, name: 'Вершина рядом с районом' },
    ])

    const wrapper = mount(ObjectsView)
    await flushPromises()

    await wrapper.find('[data-test="object-add-start"]').trigger('click')
    await flushPromises()
    await wrapper.find('[data-test="object-add-district-search"]').trigger('focus')
    await flushPromises()

    const options = wrapper.findAll('[data-test="object-add-district-option"]')
    expect(options).toHaveLength(1)
    expect(options[0]?.text()).toContain(DISTRICT.name)

    await wrapper.find('[data-test="object-add-district-search"]').setValue('вершина')
    await flushPromises()

    expect(wrapper.findAll('[data-test="object-add-district-option"]')).toHaveLength(0)
    expect(wrapper.text()).toContain('Район не найден')
  })

  it('без группы исследователей кнопки добавления нет', async () => {
    const wrapper = mount(ObjectsView)

    expect(wrapper.find('[data-test="object-add-start"]').exists()).toBe(false)
  })

  /**
   * Автор объекта (05.12.2026).
   *
   * В карточке авторского объекта — аватарка, имя и дата создания вместо
   * ссылки на сайт. Импортированный объект (`author === null`) остаётся
   * со ссылкой. Кнопки правки и удаления видит только автор, а поле
   * картографа у авторского объекта скрыто: его координаты меняет автор.
   */
  it('у авторского объекта показывает автора и дату вместо ссылки на сайт', async () => {
    mocks.query = { object: '1774' }
    mocks.listObjectsByIds.mockResolvedValue([AUTHORED])

    const wrapper = mount(ObjectsView, {
      global: { stubs: { RouterLink: RouterLinkStub } },
    })
    await flushPromises()

    expect(wrapper.find('[data-test="object-author"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="object-author-name"]').text()).toContain('Борис')
    expect(wrapper.find('[data-test="object-created-at"]').text()).toContain('создано')
    expect(wrapper.find('[data-test="object-source-link"]').exists()).toBe(false)
  })

  /**
   * Заказчик (06.12.2026): автора подписываем словом «Автор: », а имя —
   * ссылка. Раньше стояла голая строка с именем, и было непонятно, кто
   * этот человек в карточке и куда по нему идти.
   */
  it('автор подписан «Автор: », имя ведёт в профиль', async () => {
    mocks.query = { object: '1774' }
    mocks.listObjectsByIds.mockResolvedValue([AUTHORED])

    const wrapper = mount(ObjectsView, {
      global: { stubs: { RouterLink: RouterLinkStub } },
    })
    await flushPromises()

    const name = wrapper.find('[data-test="object-author-name"]')
    expect(name.text()).toContain('Автор:')
    expect(name.text()).toContain('Борис')

    const link = wrapper.findComponent<typeof RouterLinkStub>(
      '[data-test="object-author-link"]',
    )
    expect(link.exists()).toBe(true)
    expect(link.text()).toBe('Борис')
    expect(link.props('to')).toEqual({ name: 'person', params: { id: AUTHOR.id } })
  })

  it('у импортированного объекта остаётся ссылка на nature.baikal.ru', async () => {
    mocks.query = { object: '1774' }
    mocks.listObjectsByIds.mockResolvedValue([MUNKU])

    const wrapper = mount(ObjectsView)
    await flushPromises()

    expect(wrapper.find('[data-test="object-author"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="object-source-link"]').exists()).toBe(true)
  })

  it('своему объекту показывает правку и удаление, чужому — нет', async () => {
    mocks.userId = AUTHOR.id
    mocks.query = { object: '1774' }
    mocks.listObjectsByIds.mockResolvedValue([AUTHORED])

    const own = mount(ObjectsView)
    await flushPromises()

    expect(own.find('[data-test="object-edit-start"]').exists()).toBe(true)
    expect(own.find('[data-test="object-delete-start"]').exists()).toBe(true)

    mocks.userId = 'other-user'
    const foreign = mount(ObjectsView)
    await flushPromises()

    expect(foreign.find('[data-test="object-edit-start"]').exists()).toBe(false)
    expect(foreign.find('[data-test="object-delete-start"]').exists()).toBe(false)
  })

  it('картографу у авторского объекта поле координат не показывает', async () => {
    mocks.groups = ['cartographers']
    mocks.query = { object: '1774' }
    mocks.listObjectsByIds.mockResolvedValue([AUTHORED])

    const wrapper = mount(ObjectsView)
    await flushPromises()

    expect(wrapper.find('[data-test="object-refine"]').exists()).toBe(false)
  })

  it('автор правит имя, тип и район, объект остаётся открытым', async () => {
    mocks.userId = AUTHOR.id
    mocks.query = { object: '1774' }
    mocks.listObjectsByIds.mockResolvedValue([AUTHORED])
    mocks.updateObject.mockResolvedValue({
      ...AUTHORED,
      name: 'Мунку-Сардык (новая)',
      type: 'перевал',
    })

    const wrapper = mount(ObjectsView)
    await flushPromises()

    await wrapper.find('[data-test="object-edit-start"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-test="object-edit-form"]').exists()).toBe(true)

    await wrapper.find('[data-test="object-edit-name"]').setValue('Мунку-Сардык (новая)')
    await wrapper.find('[data-test="object-edit-type"]').setValue('перевал')

    // Текущий район подставляется сам, чтобы правка имени не требовала
    // выбирать его заново.
    expect(wrapper.find('[data-test="object-edit-district"]').text()).toContain('Мунку-Сардык')

    await wrapper.find('[data-test="object-edit-submit"]').trigger('click')
    await flushPromises()

    expect(mocks.updateObject).toHaveBeenCalledWith('1774', {
      name: 'Мунку-Сардык (новая)',
      type: 'перевал',
      parentId: '1760',
      nakarteUrl: undefined,
    })
    expect(wrapper.find('[data-test="object-edit-form"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="object-notice"]').text()).toContain('обновлён')
  })

  it('удаление в два шага: подтверждение и закрытие карточки', async () => {
    mocks.userId = AUTHOR.id
    mocks.query = { object: '1774' }
    mocks.listObjectsByIds.mockResolvedValue([AUTHORED])

    const wrapper = mount(ObjectsView)
    await flushPromises()

    await wrapper.find('[data-test="object-delete-start"]').trigger('click')
    expect(wrapper.find('[data-test="object-delete-confirm"]').exists()).toBe(true)
    expect(mocks.deleteObject).not.toHaveBeenCalled()

    await wrapper.find('[data-test="object-delete-submit"]').trigger('click')
    await flushPromises()

    expect(mocks.deleteObject).toHaveBeenCalledWith('1774')
    expect(wrapper.find('[data-test="object-card"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="object-notice"]').text()).toContain('удалён')
  })
})

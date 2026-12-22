import { flushPromises, mount, RouterLinkStub } from '@vue/test-utils'
import { defineComponent, h } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import RouteFormView from '@/views/routes/RouteFormView.vue'

const mocks = vi.hoisted(() => ({
  createRoute: vi.fn(),
  updateRoute: vi.fn(),
  getRoute: vi.fn(),
  createRouteTrack: vi.fn(),
  createRouteTrackFromGpx: vi.fn(),
  listObjectsByIds: vi.fn(),
  replace: vi.fn(),
  params: {} as Record<string, string>,
  query: {} as Record<string, string>,
}))

vi.mock('@/api/routes', () => ({
  createRoute: mocks.createRoute,
  updateRoute: mocks.updateRoute,
  getRoute: mocks.getRoute,
  createRouteTrack: mocks.createRouteTrack,
  createRouteTrackFromGpx: mocks.createRouteTrackFromGpx,
}))

vi.mock('@/api/objects', () => ({
  listObjectsByIds: mocks.listObjectsByIds,
}))

vi.mock('vue-router', () => ({
  useRoute: () => ({ params: mocks.params, query: mocks.query }),
  useRouter: () => ({ replace: mocks.replace }),
  RouterLink: { name: 'RouterLink', props: ['to'], render: () => null },
}))

const MarkdownEditorStub = defineComponent({
  name: 'MarkdownEditor',
  props: {
    modelValue: { type: String, default: '' },
  },
  emits: ['update:modelValue'],
  setup() {
    return () => h('div', { 'data-test': 'route-form-description-stub' })
  },
})

function savedRoute(overrides: Record<string, unknown> = {}) {
  return {
    id: '99',
    objectId: '5199',
    name: 'Сохранённый маршрут',
    description: 'Описание с [[object:42]]',
    daysCount: 4,
    pace: 'average',
    season: 'summer',
    hasTents: false,
    movementTypes: ['walk'],
    author: { id: 'u-1', displayName: 'Сергей', avatarUrl: null },
    rating: 0,
    likes: 0,
    dislikes: 0,
    myVote: null,
    canVote: false,
    visitsCount: 0,
    visitorsCount: 0,
    tracksCount: 0,
    createdAt: '2026-12-21T08:00:00.000Z',
    updatedAt: '2026-12-21T08:00:00.000Z',
    canEdit: true,
    viewerVisited: false,
    viewerManual: false,
    canMarkVisited: true,
    ...overrides,
  }
}

function mounted() {
  return mount(RouteFormView, {
    global: {
      stubs: {
        MarkdownEditor: MarkdownEditorStub,
        RouterLink: RouterLinkStub,
      },
    },
  })
}

describe('RouteFormView', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.params = {}
    mocks.query = {}
    mocks.listObjectsByIds.mockResolvedValue([])
    mocks.createRoute.mockResolvedValue(savedRoute())
    mocks.updateRoute.mockResolvedValue(savedRoute({ id: '7' }))
    mocks.replace.mockResolvedValue(undefined)
    mocks.createRouteTrack.mockResolvedValue({
      routeId: '99',
      canAdd: true,
      canManage: true,
      mapUrl: null,
      tracks: [],
    })
  })

  it('создаёт маршрут с описанием, типами и заранее добавленным треком', async () => {
    const wrapper = mounted()
    await flushPromises()

    await wrapper.get('[data-test="route-form-name"]').setValue('Витязь')
    await wrapper.get('[data-test="route-form-movement-walk"]').setValue(true)
    await wrapper.get('[data-test="route-form-days"]').setValue('4')
    await wrapper.get('[data-test="route-form-pace"]').setValue('above_average')
    await wrapper.get('[data-test="route-form-season"]').setValue('winter')
    await wrapper.get('[data-test="route-form-tents"]').setValue(true)
    wrapper
      .findComponent(MarkdownEditorStub)
      .vm.$emit('update:modelValue', 'Идём к [[object:42]]')

    await wrapper.get('[data-test="route-form-track-add-start"]').trigger('click')
    await wrapper
      .get('[data-test="route-form-track-draft-name-input"]')
      .setValue('Пешая часть')
    await wrapper
      .get('[data-test="route-form-track-draft-source-link"]')
      .setValue(true)
    await wrapper
      .get('[data-test="route-form-track-draft-url"]')
      .setValue('https://nakarte.me/#nktl=walk_KEY')
    await wrapper.get('[data-test="route-form-track-draft-add"]').trigger('click')

    expect(wrapper.findAll('[data-test="route-form-track-draft-item"]')).toHaveLength(1)

    await wrapper.get('[data-test="route-form-body"]').trigger('submit')
    await flushPromises()

    expect(mocks.createRoute).toHaveBeenCalledWith({
      name: 'Витязь',
      description: 'Идём к [[object:42]]',
      movementTypes: ['walk'],
      daysCount: 4,
      pace: 'above_average',
      season: 'winter',
      hasTents: true,
    })
    expect(mocks.createRouteTrack).toHaveBeenCalledWith('99', {
      name: 'Пешая часть',
      nakarteUrl: 'https://nakarte.me/#nktl=walk_KEY',
      movementType: undefined,
    })
    expect(mocks.replace).toHaveBeenCalledWith({
      name: 'route-detail',
      params: { id: '99' },
      query: {},
    })
  })

  it('не отправляет пустую форму и подсвечивает обязательные поля', async () => {
    const wrapper = mounted()
    await flushPromises()

    await wrapper.get('[data-test="route-form-body"]').trigger('submit')
    await flushPromises()

    expect(mocks.createRoute).not.toHaveBeenCalled()
    expect(wrapper.get('[data-test="route-form-name-error"]').text()).toContain('название')
    expect(wrapper.get('[data-test="route-form-movement-error"]').text()).toContain('тип движения')
  })

  it('в правке загружает маршрут и отправляет PATCH', async () => {
    mocks.params = { id: '7' }
    mocks.getRoute.mockResolvedValue(
      savedRoute({
        id: '7',
        name: 'Старое имя',
        description: 'Старое описание',
        movementTypes: ['ski'],
        daysCount: 2,
        pace: 'below_average',
        season: 'winter',
        hasTents: true,
      }),
    )
    const wrapper = mounted()
    await flushPromises()

    expect(
      (wrapper.get('[data-test="route-form-name"]').element as HTMLInputElement).value,
    ).toBe('Старое имя')
    expect(
      (wrapper.get('[data-test="route-form-movement-ski"]').element as HTMLInputElement)
        .checked,
    ).toBe(true)

    await wrapper.get('[data-test="route-form-name"]').setValue('Новое имя')
    await wrapper.get('[data-test="route-form-body"]').trigger('submit')
    await flushPromises()

    expect(mocks.updateRoute).toHaveBeenCalledWith('7', {
      name: 'Новое имя',
      description: 'Старое описание',
      movementTypes: ['ski'],
      daysCount: 2,
      pace: 'below_average',
      season: 'winter',
      hasTents: true,
    })
    expect(mocks.replace).toHaveBeenCalledWith({
      name: 'route-detail',
      params: { id: '7' },
      query: {},
    })
  })

  it('чужой маршрут не открывает форму', async () => {
    mocks.params = { id: '7' }
    mocks.getRoute.mockResolvedValue(savedRoute({ id: '7', canEdit: false }))
    const wrapper = mounted()
    await flushPromises()

    expect(wrapper.get('[data-test="route-form-error"]').text()).toContain('только его автор')
    expect(wrapper.find('[data-test="route-form-body"]').exists()).toBe(false)
  })
})

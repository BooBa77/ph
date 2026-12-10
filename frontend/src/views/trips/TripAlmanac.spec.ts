import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { defineComponent, h } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ApiError } from '@/api/errors'
import TripAlmanacView from '@/views/trips/TripAlmanac.vue'

/**
 * Секция «Альманах» в «Гостевой» (22.11.2026).
 *
 * Проверяем решения заказчика, а не вёрстку:
 *
 * 1. это секция «Гостевой», свёрнутая и помнящая состояние;
 * 2. группа «До похода» — после допоходных дневников, «День N» — после
 *    дневников этого дня, «После похода» — в самом конце;
 * 3. воспоминание идёт после дневников дня и без времени;
 * 4. инструменты скрываются кнопкой «⋯»;
 * 5. удалять строки может только организатор (`canDelete` с сервера);
 * 6. на день — одна своя запись, кнопка открывает её на дописывание.
 */
const mocks = vi.hoisted(() => ({
  getTripAlmanac: vi.fn(),
  createAlmanacEntry: vi.fn(),
  updateAlmanacEntry: vi.fn(),
  deleteAlmanacEntry: vi.fn(),
  dismissTripSection: vi.fn(async () => ({ removed: 0 })),
  push: vi.fn(),
}))

vi.mock('@/api/diary', () => ({
  getTripAlmanac: mocks.getTripAlmanac,
  createAlmanacEntry: mocks.createAlmanacEntry,
  updateAlmanacEntry: mocks.updateAlmanacEntry,
  deleteAlmanacEntry: mocks.deleteAlmanacEntry,
}))

/** Состав и уведомления секции: упоминания и снятие карточек не по сети. */
vi.mock('@/api/trips', () => ({
  listParticipants: vi.fn(async () => []),
  deleteTripPhoto: vi.fn(),
  uploadTripPhoto: vi.fn(),
}))

vi.mock('@/api/notifications', () => ({
  dismissTripSection: mocks.dismissTripSection,
}))

vi.mock('vue-router', () => ({
  useRouter: () => ({ push: mocks.push }),
}))

/** Редактор подменяем: у настоящего contenteditable-механика на Range. */
const MarkdownEditorStub = defineComponent({
  name: 'MarkdownEditor',
  props: {
    modelValue: { type: String, default: '' },
  },
  emits: ['update:modelValue'],
  setup() {
    return () => h('div', { 'data-test': 'md-editor' })
  },
})

const mountOptions = { global: { stubs: { MarkdownEditor: MarkdownEditorStub } } }

/** Набрать текст в инструменте-чате. */
async function typeInModal(
  wrapper: ReturnType<typeof mount>,
  text: string,
): Promise<void> {
  wrapper.findComponent(MarkdownEditorStub).vm.$emit('update:modelValue', text)
  await flushPromises()
}

function local(day: number, hours = 10): string {
  return new Date(2026, 10, day, hours).toISOString()
}

function makeTrip() {
  return {
    id: '679',
    startsAt: local(14),
    endsAt: local(18),
    cancelledAt: null,
  }
}

function diaryEntry(overrides: Record<string, unknown> = {}) {
  return {
    id: 'd-1',
    kind: 'diary',
    body: 'Дошли до озера.',
    createdAt: local(16, 12),
    updatedAt: null,
    placement: null,
    dayIndex: null,
    author: { userId: 'u-1', displayName: 'Анна', avatarUrl: null },
    canEdit: false,
    canDelete: false,
    ...overrides,
  }
}

function memoryEntry(overrides: Record<string, unknown> = {}) {
  return {
    id: 'm-1',
    kind: 'memory',
    body: 'Вечером был самый красивый закат.',
    createdAt: local(16, 20),
    updatedAt: local(16, 20),
    placement: 'day',
    dayIndex: 2,
    author: { userId: 'u-2', displayName: 'Борис', avatarUrl: null },
    canEdit: false,
    canDelete: false,
    ...overrides,
  }
}

function makeAlmanac(overrides: Record<string, unknown> = {}) {
  return {
    tripId: '679',
    completedAt: local(18, 20),
    canWrite: true,
    canManage: false,
    entries: [],
    ...overrides,
  }
}

async function mountAlmanac(almanac = makeAlmanac()) {
  mocks.getTripAlmanac.mockResolvedValue(almanac)

  const wrapper = mount(TripAlmanacView, {
    props: { trip: makeTrip() },
    ...mountOptions,
  })
  await flushPromises()

  return wrapper
}

/** `<details>` в jsdom не переключается кликом — ставим open сами. */
async function toggle(wrapper: ReturnType<typeof mount>): Promise<void> {
  const section = wrapper.get('[data-test="trip-almanac"]')
  ;(section.element as HTMLDetailsElement).open = true
  await section.trigger('toggle')
  await flushPromises()
}

enableAutoUnmount(afterEach)

describe('секция «Альманах»', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    window.localStorage.clear()
  })

  it('свёрнутая секция «Гостевой» помнит состояние на поход', async () => {
    const wrapper = await mountAlmanac()

    expect(wrapper.get('[data-test="trip-almanac"]').element.hasAttribute('open')).toBe(false)

    await toggle(wrapper)

    expect(
      JSON.parse(window.localStorage.getItem('ph.tripGuestView.open.679') ?? '{}'),
    ).toMatchObject({ almanac: true })

    const again = mount(TripAlmanacView, { props: { trip: makeTrip() }, ...mountOptions })
    await flushPromises()

    expect(again.get('[data-test="trip-almanac"]').element.hasAttribute('open')).toBe(true)
  })

  it('раскрытая секция снимает карточки и перечитывает альманах по живому событию', async () => {
    // 11.12.2026: тому, кто смотрит раскрытый альманах, карточки «создан»
    // и «изменён» не нужны — он видит изменения своими глазами. Живое
    // событие `scope = 'almanac'` приходит из «Гостевой» счётчиком.
    const wrapper = await mountAlmanac()
    expect(mocks.dismissTripSection).not.toHaveBeenCalled()

    await toggle(wrapper)
    expect(mocks.dismissTripSection).toHaveBeenCalledWith('679', 'guest')

    mocks.getTripAlmanac.mockClear()
    mocks.dismissTripSection.mockClear()

    await wrapper.setProps({ liveVersion: 1 })
    await flushPromises()

    expect(mocks.getTripAlmanac).toHaveBeenCalledTimes(1)
    expect(mocks.dismissTripSection).toHaveBeenCalledWith('679', 'guest')
  })

  it('группы: «До похода», дни похода и «и подводя итоги»', async () => {
    const wrapper = await mountAlmanac(
      makeAlmanac({
        entries: [
          diaryEntry({ id: 'd-before', body: 'Закупили крупу.', createdAt: local(10, 12) }),
          diaryEntry({ id: 'd-day2', body: 'День на озере.', createdAt: local(15, 12) }),
          memoryEntry({ id: 'm-after', placement: 'after', dayIndex: null, body: 'Спасибо всем!' }),
        ],
      }),
    )

    await toggle(wrapper)
    const days = wrapper.findAll('[data-test="almanac-day"]').map((day) => day.text())

    expect(days[0]).toContain('До похода')
    expect(days[1]).toContain('День 2')
    // «После похода» → «и подводя итоги» (11.12.2026).
    expect(days[days.length - 1]).toContain('и подводя итоги')
  })

  it('разделители рисуются только когда есть что разделять', async () => {
    // Нет записей «до похода» — нет ни заголовка, ни линии над первым днём:
    // первая группа начинается прямо с подписи дня.
    const onlyDays = await mountAlmanac(
      makeAlmanac({
        entries: [
          diaryEntry({ id: 'd-day2', body: 'День на озере.', createdAt: local(15, 12) }),
          memoryEntry({ id: 'm-after', placement: 'after', dayIndex: null }),
        ],
      }),
    )
    await toggle(onlyDays)

    const heads = onlyDays.findAll('[data-test="almanac-day"]')
    expect(heads[0]?.text()).toContain('День 2')
    expect(heads[0]?.text()).not.toContain('До похода')
    // Линий над первым днём нет, у «и подводя итоги» — есть.
    expect(heads[0]?.findAll('[data-test="almanac-rule"]')).toHaveLength(0)
    expect(heads[1]?.text()).toContain('и подводя итоги')
    expect(heads[1]?.findAll('[data-test="almanac-rule"]')).toHaveLength(2)

    onlyDays.unmount()

    // Только записи «до похода» — заголовка-разделителя тоже нет: рамка
    // вокруг единственной группы ничего не разделяет.
    const onlyBefore = await mountAlmanac(
      makeAlmanac({
        entries: [
          diaryEntry({ id: 'd-before', body: 'Закупили крупу.', createdAt: local(10, 12) }),
        ],
      }),
    )
    await toggle(onlyBefore)

    expect(onlyBefore.find('[data-test="almanac-day"]').exists()).toBe(false)
    expect(onlyBefore.find('[data-test="almanac-entry-body"]').exists()).toBe(true)
  })

  it('воспоминание — после дневника дня и без времени', async () => {
    const wrapper = await mountAlmanac(
      makeAlmanac({
        entries: [
          memoryEntry({ id: 'm-day2', body: 'Моё воспоминание.' }),
          diaryEntry({ id: 'd-day2', body: 'Дневниковая запись.', createdAt: local(15, 9) }),
        ],
      }),
    )

    await toggle(wrapper)
    const bodies = wrapper.findAll('[data-test="almanac-entry-body"]').map((row) => row.text())

    expect(bodies[0]).toContain('Дневниковая запись')
    expect(bodies[1]).toContain('Моё воспоминание')
    // Время есть только у дневниковой строки.
    expect(wrapper.findAll('[data-test="almanac-entry-time"]')).toHaveLength(1)
  })

  it('инструменты скрываются кнопкой «⋯»: читать можно без кнопок', async () => {
    const wrapper = await mountAlmanac(
      makeAlmanac({
        entries: [memoryEntry({ canDelete: true })],
      }),
    )

    await toggle(wrapper)
    expect(wrapper.find('[data-test="almanac-compose"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="almanac-delete"]').exists()).toBe(true)

    await wrapper.get('[data-test="almanac-tools-toggle"]').trigger('click')

    expect(wrapper.find('[data-test="almanac-compose"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="almanac-delete"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="almanac-entry-body"]').exists()).toBe(true)
  })

  it('гостю инструментов нет: только чтение', async () => {
    const wrapper = await mountAlmanac(
      makeAlmanac({
        canWrite: false,
        canManage: false,
        entries: [memoryEntry({ canDelete: false })],
      }),
    )

    await toggle(wrapper)

    expect(wrapper.find('[data-test="almanac-tools-toggle"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="almanac-compose"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="almanac-delete"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="almanac-entry-body"]').exists()).toBe(true)
  })

  it('организатор удаляет строку в два нажатия', async () => {
    const removed = makeAlmanac({ canManage: true, entries: [] })
    mocks.deleteAlmanacEntry.mockResolvedValue(removed)

    const wrapper = await mountAlmanac(
      makeAlmanac({ canManage: true, entries: [memoryEntry({ canDelete: true })] }),
    )

    await toggle(wrapper)
    const button = wrapper.get('[data-test="almanac-delete"]')

    expect(button.text()).toBe('Удалить')
    await button.trigger('click')
    expect(button.text()).toBe('Точно?')
    expect(mocks.deleteAlmanacEntry).not.toHaveBeenCalled()

    await wrapper.get('[data-test="almanac-delete"]').trigger('click')
    await flushPromises()

    expect(mocks.deleteAlmanacEntry).toHaveBeenCalledWith('679', 'm-1')
  })

  it('на день одна своя запись: кнопка «Дописать», а не вторая запись', async () => {
    const wrapper = await mountAlmanac(
      makeAlmanac({
        entries: [memoryEntry({ id: 'm-mine', canEdit: true, author: { userId: 'me', displayName: 'Я', avatarUrl: null } })],
      }),
    )

    await toggle(wrapper)
    await wrapper.get('[data-test="almanac-place"]').setValue('day:2')

    expect(wrapper.get('[data-test="almanac-write"]').text()).toBe('Дописать')
  })

  it('создание: место выбрано снаружи, в инструменте-чате дня нет', async () => {
    mocks.createAlmanacEntry.mockResolvedValue(
      makeAlmanac({ entries: [memoryEntry({ canEdit: true })] }),
    )

    const wrapper = await mountAlmanac()
    await toggle(wrapper)

    await wrapper.get('[data-test="almanac-place"]').setValue('day:3')
    await wrapper.get('[data-test="almanac-write"]').trigger('click')

    const modal = wrapper.get('[data-test="almanac-memory-modal"]')
    expect(modal.text()).not.toContain('День 3')
    expect(modal.text()).toContain('Воспоминание')

    await typeInModal(wrapper, 'Было холодно, но красиво.')
    await modal.get('[data-test="almanac-memory-save"]').trigger('click')
    await flushPromises()

    expect(mocks.createAlmanacEntry).toHaveBeenCalledWith(
      '679',
      { placement: 'day', dayIndex: 3 },
      'Было холодно, но красиво.',
    )
  })

  it('правка своего воспоминания — через «Дописать», место не меняется', async () => {
    mocks.updateAlmanacEntry.mockResolvedValue(makeAlmanac())

    const wrapper = await mountAlmanac(
      makeAlmanac({ entries: [memoryEntry({ id: 'm-mine', canEdit: true })] }),
    )

    await toggle(wrapper)
    await wrapper.get('[data-test="almanac-place"]').setValue('day:2')
    await wrapper.get('[data-test="almanac-write"]').trigger('click')
    await typeInModal(wrapper, 'Дописал.')
    await wrapper.get('[data-test="almanac-memory-save"]').trigger('click')
    await flushPromises()

    expect(mocks.updateAlmanacEntry).toHaveBeenCalledWith('679', 'm-mine', 'Дописал.')
  })

  it('из ленты ничего не правится: чужое админ только удаляет', async () => {
    const wrapper = await mountAlmanac(
      makeAlmanac({
        canManage: true,
        entries: [
          memoryEntry({ id: 'm-other', canEdit: false, canDelete: true }),
          diaryEntry({ id: 'd-other', canDelete: true }),
        ],
      }),
    )

    await toggle(wrapper)

    // Ни «Править», ни карандаша: в ленте только чтение и «Удалить».
    expect(wrapper.find('[data-test="almanac-edit"]').exists()).toBe(false)
    expect(wrapper.text()).not.toContain('Править')
    expect(wrapper.findAll('[data-test="almanac-delete"]')).toHaveLength(2)
  })

  it('в заголовке секции нет счётчика записей и авторов', async () => {
    const wrapper = await mountAlmanac(
      makeAlmanac({ entries: [diaryEntry(), memoryEntry()] }),
    )

    const title = wrapper.get('summary').text()

    expect(title).toContain('Альманах')
    expect(title).not.toContain('записи')
    expect(title).not.toContain('автор')
    expect(wrapper.find('[data-test="almanac-count"]').exists()).toBe(false)
  })

  it('ошибка загрузки объясняется словами', async () => {
    mocks.getTripAlmanac.mockRejectedValue(new ApiError(409, 'Альманах собирается после завершения похода'))

    const wrapper = mount(TripAlmanacView, { props: { trip: makeTrip() }, ...mountOptions })
    await flushPromises()

    await toggle(wrapper)
    expect(wrapper.get('[data-test="almanac-error"]').text()).toContain('после завершения')
  })

  /**
   * Обложка альманаха (06.12.2026). Кнопки — только автору похода
   * (`canManage` с сервера), остальные видят фото или заглушку.
   */
  it('обложка: автору кнопки, остальным только показ', async () => {
    const author = await mountAlmanac(
      makeAlmanac({
        canManage: true,
        photoUrl: '/api/uploads/photos/trips/679/cover.webp',
      }),
    )

    expect(author.get('[data-test="almanac-cover-image"]').attributes('src')).toBe(
      '/api/uploads/photos/trips/679/cover.webp',
    )
    expect(author.get('[data-test="almanac-photo-upload"]').text()).toContain(
      'Заменить',
    )
    expect(author.find('[data-test="almanac-photo-remove"]').exists()).toBe(true)

    const guest = await mountAlmanac(
      makeAlmanac({ canManage: false, photoUrl: null }),
    )

    expect(guest.find('[data-test="almanac-cover-empty"]').exists()).toBe(true)
    expect(guest.find('[data-test="almanac-photo-upload"]').exists()).toBe(false)
    expect(guest.find('[data-test="almanac-photo-remove"]').exists()).toBe(false)
  })

  /**
   * Уточнение 06.12.2026: в Альманахе остаётся одно итоговое фото — обложка.
   * Сетка фото записей убрана совсем: даже если старая копия ответа принесла
   * `photos` у строки, экран их не рисует.
   */
  it('фото записей под строками не рисуются', async () => {
    const wrapper = await mountAlmanac(
      makeAlmanac({
        entries: [
          diaryEntry({
            photos: [
              { id: 'p-1', url: '/api/uploads/diary/p1.webp', position: 0 },
            ],
          }),
        ],
      }),
    )

    await toggle(wrapper)

    expect(wrapper.find('[data-test="almanac-entry-photos"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="almanac-entry-photo"]').exists()).toBe(false)
  })

  it('клик по обложке открывает фото в полный размер', async () => {
    const wrapper = await mountAlmanac(
      makeAlmanac({
        canManage: true,
        photoUrl: '/api/uploads/photos/trips/679/cover.webp',
      }),
    )

    await wrapper.get('[data-test="almanac-cover-open"]').trigger('click')

    const lightbox = wrapper.get('[data-test="photo-lightbox"]')
    expect(lightbox.attributes('aria-modal')).toBe('true')
    expect(
      wrapper.get('[data-test="photo-lightbox-image"]').attributes('src'),
    ).toBe('/api/uploads/photos/trips/679/cover.webp')

    await wrapper.get('[data-test="photo-lightbox-close"]').trigger('click')

    expect(wrapper.find('[data-test="photo-lightbox"]').exists()).toBe(false)
  })
})

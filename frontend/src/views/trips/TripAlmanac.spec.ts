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
  buildTripAlmanac: vi.fn(),
  createAlmanacEntry: vi.fn(),
  updateAlmanacEntry: vi.fn(),
  deleteAlmanacEntry: vi.fn(),
  uploadAlmanacPhoto: vi.fn(),
  dismissTripSection: vi.fn(async () => ({ removed: 0 })),
  push: vi.fn(),
  createCoverProposal: vi.fn(),
  chooseCoverProposal: vi.fn(),
  keepCoverProposal: vi.fn(),
  deleteCoverProposal: vi.fn(),
  getTripImpressions: vi.fn(async () => ({
    tripId: '679',
    canWrite: false,
    canManage: false,
    snapshotBuiltAt: null,
    mine: null,
  })),
  saveTripImpression: vi.fn(),
}))

vi.mock('@/api/diary', () => ({
  getTripAlmanac: mocks.getTripAlmanac,
  buildTripAlmanac: mocks.buildTripAlmanac,
  createAlmanacEntry: mocks.createAlmanacEntry,
  updateAlmanacEntry: mocks.updateAlmanacEntry,
  deleteAlmanacEntry: mocks.deleteAlmanacEntry,
  uploadAlmanacPhoto: mocks.uploadAlmanacPhoto,
  getTripImpressions: mocks.getTripImpressions,
  saveTripImpression: mocks.saveTripImpression,
}))

/** Состав и уведомления секции: упоминания и снятие карточек не по сети. */
vi.mock('@/api/trips', () => ({
  listParticipants: vi.fn(async () => []),
  deleteTripPhoto: vi.fn(),
  uploadTripPhoto: vi.fn(),
  createCoverProposal: mocks.createCoverProposal,
  chooseCoverProposal: mocks.chooseCoverProposal,
  keepCoverProposal: mocks.keepCoverProposal,
  deleteCoverProposal: mocks.deleteCoverProposal,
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

function snapshotItem(overrides: Record<string, unknown> = {}) {
  return {
    id: 'diary:d-1',
    kind: 'diary',
    sourceId: 'd-1',
    body: 'Дошли до озера.',
    occurredAt: local(16, 12),
    author: { userId: 'u-1', displayName: 'Анна', avatarUrl: null },
    photos: [],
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
    snapshot: null,
    canBuild: false,
    photoCount: 0,
    photoLimit: 10,
    canPropose: true,
    coverProposals: [],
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

  /**
   * Живые события приходят парой: «воспоминание создано» и сразу «фото
   * загружено» (12.12.2026). Второй кадр приходит, пока первый `GET` ещё
   * идёт, и раньше терялся — `load()` выходил по `isLoading`. Теперь
   * запрос повторяется после текущего.
   */
  it('живое обновление во время загрузки не теряется', async () => {
    let resolveFirst: (value: unknown) => void = () => undefined
    mocks.getTripAlmanac
      .mockReturnValueOnce(
        new Promise((resolve) => {
          resolveFirst = resolve
        }),
      )
      .mockResolvedValue(makeAlmanac())

    const wrapper = mount(TripAlmanacView, {
      props: { trip: makeTrip() },
      ...mountOptions,
    })
    await flushPromises()

    // Первый запрос ещё не ответил — приходит второй кадр.
    await wrapper.setProps({ liveVersion: 1 })
    expect(mocks.getTripAlmanac).toHaveBeenCalledTimes(1)

    resolveFirst(makeAlmanac())
    await flushPromises()
    await flushPromises()

    expect(mocks.getTripAlmanac).toHaveBeenCalledTimes(2)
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

  it('гостю инструментов нет: только чтение собранного снимка', async () => {
    const wrapper = await mountAlmanac(
      makeAlmanac({
        canWrite: false,
        canManage: false,
        // Живые строки гостю сервер не отдаёт вовсе (12.12.2026):
        // он читает снимок, а не текущий список с черновиками.
        entries: [],
        snapshot: {
          builtAt: '2026-12-12T09:00:00.000Z',
          items: [snapshotItem({ body: 'Вечером был самый красивый закат.' })],
        },
      }),
    )

    await toggle(wrapper)

    expect(wrapper.find('[data-test="almanac-tools-toggle"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="almanac-compose"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="almanac-delete"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="almanac-entry-body"]').exists()).toBe(false)
    expect(
      wrapper.get('[data-test="almanac-snapshot-body"]').text(),
    ).toContain('самый красивый закат')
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

  /**
   * Фото воспоминания (12.12.2026): миниатюры 120×120 под рассказом,
   * полный размер — кликом. У дневниковой строки их нет.
   */
  it('фото воспоминания — миниатюры 120×120 и лайтбокс', async () => {
    const url = '/api/uploads/photos/almanac/679/m-1/p-1.webp'
    const wrapper = await mountAlmanac(
      makeAlmanac({
        entries: [
          memoryEntry({
            photos: [{ id: 'p-1', url, position: 0 }],
          }),
        ],
      }),
    )

    await toggle(wrapper)

    const block = wrapper.get('[data-test="almanac-entry-photos"]')
    const image = block.get('img[data-photo-img]')
    expect(image.attributes('width')).toBe('120')
    expect(image.attributes('height')).toBe('120')
    expect(image.attributes('src')).toBe(url)

    await image.trigger('click')

    expect(
      wrapper.get('[data-test="photo-lightbox-image"]').attributes('src'),
    ).toBe(url)
  })

  /** Секция «Фото похода»: участник видит сетку и «Предложить фото». */
  it('участнику — сетка предложений и кнопка «Предложить фото»', async () => {
    const wrapper = await mountAlmanac(
      makeAlmanac({
        canPropose: true,
        coverProposals: [
          {
            id: 'cover-1',
            url: '/api/uploads/photos/covers/679/cover-1.webp',
            author: { userId: 'u-2', displayName: 'Борис', avatarUrl: null },
            chosenAt: null,
            canDelete: false,
          },
        ],
      }),
    )

    await toggle(wrapper)

    expect(wrapper.find('[data-test="almanac-cover-proposals"]').exists()).toBe(true)
    expect(wrapper.get('[data-test="almanac-proposal-author"]').text()).toContain(
      'Борис',
    )
    expect(wrapper.get('[data-test="almanac-cover-propose"]').text()).toContain(
      'Предложить фото',
    )
    // Выбирает автор похода, не участник.
    expect(wrapper.find('[data-test="almanac-proposal-choose"]').exists()).toBe(false)
  })

  /** Гость видит только итоговую обложку — секции предложений у него нет. */
  it('гостю секция предложений не рисуется', async () => {
    const wrapper = await mountAlmanac(
      makeAlmanac({
        canWrite: false,
        canPropose: false,
        canManage: false,
        coverProposals: [],
      }),
    )

    await toggle(wrapper)

    expect(wrapper.find('[data-test="almanac-cover-proposals"]').exists()).toBe(false)
  })

  /**
   * Автор выбирает обложку: ответ ручки приносит новую `photoUrl`,
   * и она сразу видна в блоке обложки. Выбранное фото в предложениях
   * не повторяется (12.12.2026).
   */
  it('автор выбирает предложение — обложка меняется без перезагрузки', async () => {
    const url = '/api/uploads/photos/covers/679/cover-1.webp'
    const proposal = {
      id: 'cover-1',
      url,
      author: { userId: 'u-2', displayName: 'Борис', avatarUrl: null },
      chosenAt: null,
      canDelete: false,
    }

    mocks.chooseCoverProposal.mockResolvedValue({
      photoUrl: url,
      canPropose: true,
      canChoose: true,
      proposals: [],
    })

    const wrapper = await mountAlmanac(
      makeAlmanac({
        canManage: true,
        canPropose: true,
        photoUrl: null,
        coverProposals: [proposal],
      }),
    )

    await toggle(wrapper)
    await wrapper.get('[data-test="almanac-proposal-choose"]').trigger('click')
    await flushPromises()

    expect(mocks.chooseCoverProposal).toHaveBeenCalledWith('679', 'cover-1')
    expect(
      wrapper.get('[data-test="almanac-cover-image"]').attributes('src'),
    ).toBe(url)
    // Выбранное фото — обложка, а не предложение на замену.
    expect(wrapper.find('[data-test="almanac-proposal"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="almanac-cover-keep"]').exists()).toBe(false)
  })

  it('«Оставить выбранное» очищает предложения, обложка остаётся', async () => {
    const url = '/api/uploads/photos/covers/679/cover-1.webp'

    mocks.keepCoverProposal.mockResolvedValue({
      photoUrl: url,
      canPropose: true,
      canChoose: true,
      proposals: [],
    })

    const wrapper = await mountAlmanac(
      makeAlmanac({
        canManage: true,
        canPropose: true,
        photoUrl: url,
        coverProposals: [
          {
            id: 'cover-2',
            url: '/api/uploads/photos/covers/679/cover-2.webp',
            author: { userId: 'u-2', displayName: 'Борис', avatarUrl: null },
            chosenAt: null,
            canDelete: false,
          },
        ],
      }),
    )

    await toggle(wrapper)

    const keep = wrapper.get('[data-test="almanac-cover-keep"]')
    expect(keep.text()).toContain('Оставить выбранное')

    await keep.trigger('click')
    await flushPromises()

    expect(mocks.keepCoverProposal).toHaveBeenCalledWith('679')
    expect(wrapper.find('[data-test="almanac-proposal"]').exists()).toBe(false)
    expect(
      wrapper.get('[data-test="almanac-cover-image"]').attributes('src'),
    ).toBe(url)
  })

  it('«⋯» скрывает предложения и «Заменить»/«Убрать» у выбранной обложки', async () => {
    const wrapper = await mountAlmanac(
      makeAlmanac({
        canManage: true,
        canPropose: true,
        photoUrl: '/api/uploads/photos/covers/679/cover-1.webp',
        coverProposals: [
          {
            id: 'cover-2',
            url: '/api/uploads/photos/covers/679/cover-2.webp',
            author: { userId: 'u-2', displayName: 'Борис', avatarUrl: null },
            chosenAt: null,
            canDelete: false,
          },
        ],
      }),
    )

    await toggle(wrapper)

    // Инструменты видны: замена обложки, «Убрать» и предложения.
    expect(wrapper.find('[data-test="almanac-photo-upload"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="almanac-photo-remove"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="almanac-cover-proposals"]').exists()).toBe(true)

    await wrapper.get('[data-test="almanac-tools-toggle"]').trigger('click')
    await flushPromises()

    // «⋯» — это и есть инструменты: прячет всё, кроме самой обложки.
    expect(wrapper.find('[data-test="almanac-photo-upload"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="almanac-photo-remove"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="almanac-cover-proposals"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="almanac-cover-image"]').exists()).toBe(true)
  })

  it('своё предложение убирается кнопкой', async () => {
    mocks.deleteCoverProposal.mockResolvedValue(undefined)

    const wrapper = await mountAlmanac(
      makeAlmanac({
        canPropose: true,
        coverProposals: [
          {
            id: 'cover-1',
            url: '/api/uploads/photos/covers/679/cover-1.webp',
            author: { userId: 'u-1', displayName: 'Анна', avatarUrl: null },
            chosenAt: null,
            canDelete: true,
          },
        ],
      }),
    )

    await toggle(wrapper)
    await wrapper.get('[data-test="almanac-proposal-remove"]').trigger('click')
    await flushPromises()

    expect(mocks.deleteCoverProposal).toHaveBeenCalledWith('679', 'cover-1')
    expect(wrapper.find('[data-test="almanac-proposal"]').exists()).toBe(false)
    expect(wrapper.get('[data-test="almanac-proposals-empty"]').text()).toContain(
      'Пока никто не предложил',
    )
  })

  /**
   * Снимок альманаха (12.12.2026, `almanac.md` §7).
   *
   * Заказчик: альманах — не живая сборка на чтении, а снимок, который
   * автор собирает кнопкой. Гости видят только снимок; правки участников
   * попадают в него после пересборки.
   */
  it('гость видит только снимок: строк с датой и автором, без черновиков и инструментов', async () => {
    const wrapper = await mountAlmanac(
      makeAlmanac({
        canWrite: false,
        canManage: false,
        canBuild: false,
        canPropose: false,
        entries: [],
        snapshot: {
          builtAt: '2026-12-12T09:00:00.000Z',
          items: [
            snapshotItem(),
            snapshotItem({
              id: 'impression:i-1',
              kind: 'impression',
              sourceId: 'i-1',
              body: 'Спасибо всем за поход!',
              occurredAt: local(19, 18),
              author: { userId: 'u-2', displayName: 'Борис', avatarUrl: null },
            }),
          ],
        },
      }),
    )

    await toggle(wrapper)

    const items = wrapper.findAll('[data-test="almanac-snapshot-item"]')
    expect(items).toHaveLength(2)
    // Дата и время строки — у снимка они есть у всех.
    expect(items[0]?.get('[data-test="almanac-snapshot-time"]').text()).toContain(
      '16 ноября',
    )
    expect(items[0]?.get('[data-test="almanac-snapshot-author"]').text()).toBe(
      'Анна',
    )
    // Впечатления помечены и стоят в конце — как их кладёт сервер.
    expect(items[1]?.get('[data-test="almanac-snapshot-impression"]').text()).toBe(
      'впечатления',
    )

    // Черновиков, инструментов и формы у гостя нет.
    expect(wrapper.find('[data-test="almanac-days"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="almanac-compose"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="almanac-build"]').exists()).toBe(false)
  })

  it('автор собирает снимок кнопкой: ответ сервера заменяет альманах', async () => {
    mocks.buildTripAlmanac.mockResolvedValue(
      makeAlmanac({
        canManage: true,
        canBuild: true,
        entries: [memoryEntry()],
        snapshot: {
          builtAt: '2026-12-12T09:00:00.000Z',
          items: [snapshotItem({ body: 'Второй день: собрано.' })],
        },
      }),
    )

    const wrapper = await mountAlmanac(
      makeAlmanac({ canManage: true, canBuild: true, entries: [diaryEntry()] }),
    )

    await toggle(wrapper)

    // До сборки — «не собран» и кнопка «Собрать».
    expect(wrapper.find('[data-test="almanac-snapshot"]').exists()).toBe(false)
    expect(wrapper.get('[data-test="almanac-build"]').text()).toContain('Собрать')

    await wrapper.get('[data-test="almanac-build"]').trigger('click')
    await flushPromises()

    expect(mocks.buildTripAlmanac).toHaveBeenCalledWith('679')
    expect(
      wrapper.get('[data-test="almanac-snapshot-body"]').text(),
    ).toContain('Второй день: собрано.')
    // После сборки кнопка предлагает пересобрать, а живые строки
    // помечены как черновики.
    expect(wrapper.get('[data-test="almanac-build"]').text()).toContain(
      'Пересобрать',
    )
    expect(wrapper.get('[data-test="almanac-drafts-title"]').text()).toContain(
      'Черновики',
    )
  })

  it('участнику без снимка показывается пустое состояние, а не ошибка', async () => {
    const wrapper = await mountAlmanac(
      makeAlmanac({ canWrite: true, canManage: false, entries: [] }),
    )

    await toggle(wrapper)

    expect(wrapper.get('[data-test="almanac-empty"]').text()).toContain(
      'Пока пусто',
    )
    expect(wrapper.find('[data-test="almanac-snapshot-empty"]').exists()).toBe(
      false,
    )
  })
})

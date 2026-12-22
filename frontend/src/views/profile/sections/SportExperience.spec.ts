import { createPinia, setActivePinia } from 'pinia'
import { enableAutoUnmount, flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'

import { ApiError } from '@/api/errors'
import type { User } from '@/api/types'
import type { PublicActivityTrip, PublicProfileSections, PublicTraces } from '@/api/users'
import EditableField from '@/components/ui/EditableField.vue'
import { useAuthStore } from '@/stores/auth'
import SportExperience from '@/views/profile/sections/SportExperience.vue'

/**
 * Тесты вкладки «Спорт».
 *
 * Проверяем словари (что предлагается, в каком порядке и чего в них нет),
 * частичное сохранение (одно поле не затирает остальные) и инструкторские
 * галочки с ссылкой на лицензию.
 */
vi.mock('@/api/users', () => ({
  getMe: vi.fn(),
  updateMe: vi.fn(),
  uploadAvatar: vi.fn(),
  deleteAvatar: vi.fn(),
  getPublicProfileSections: vi.fn(),
}))

import * as api from '@/api/users'

const mocked = vi.mocked(api)

/** Полный профиль: поля, которых нет в конкретном тесте, не мешают. */
function makeUser(overrides: Partial<User> = {}): User {
  return {
    id: 'u1',
    displayName: 'Тест',
    location: null,
    avatarUrl: null,
    gender: 'm',
    isVegetarian: false,
    allergies: null,
    sportExperience: null,
    paymentDetails: null,
    paymentBank: null,
    isAdmin: false,
    ...overrides,
  }
}

/** Опыт со всеми ключами: так его отдаёт бэкенд, когда строка есть. */
function fullExperience() {
  return {
    alpinism: {
      rank: 'КМС' as const,
      maxParticipation: '4Б' as const,
      maxLeadership: '2А' as const,
      rescueToken: true,
      instructorMethodist: '2 категория' as const,
      instructorGuide: '3 категория' as const,
      instructorGuideLicense: 'https://knd.gov.ru/license?id=6683a3cad2b513840f64a890' as
        string | null,
      youthTourismOrganizer: true,
      youthTourismInstructor: false,
      achievements: ['Золотой ледоруб'],
    },
    skyrunning: { rank: 'I' as const },
    sportTourism: {
      rank: 'МС' as const,
      maxCategories: {
        hiking: '3' as const,
        mountain: '2' as const,
        ski: null,
        water: '5' as const,
        caving: null,
        bicycle: null,
        horse: null,
        sailing: null,
        autoMoto: null,
      },
      disciplines: {
        nordicWalking: 'II разряд' as const,
        distanceHiking: null,
        distanceSki: null,
        distanceWater: null,
        distanceCaving: null,
      },
      achievements: ['Снежный барс СССР'],
    },
  }
}

function makeSections(overrides: Partial<PublicProfileSections> = {}): PublicProfileSections {
  return {
    trips: [],
    sharedTrips: [],
    tripMates: [],
    sportExperience: null,
    activityTrips: [],
    traces: { total: 0, routes: [], districts: [] },
    ...overrides,
  }
}

function makeActivity(overrides: Partial<PublicActivityTrip> = {}): PublicActivityTrip {
  return {
    id: '900',
    goalName: 'Хамар-Дабан',
    startsAt: '2026-09-12T01:00:00.000Z',
    endsAt: '2026-09-14T10:00:00.000Z',
    completedAt: '2026-09-14T12:00:00.000Z',
    canOpen: true,
    activityTypes: ['Пеший поход'],
    ...overrides,
  }
}

async function mountSection(user: User = makeUser()) {
  const auth = useAuthStore()
  auth.setUser(user)

  mocked.updateMe.mockResolvedValue(makeUser())

  // Карточка активности — `RouterLink` для открытого похода, поэтому
  // роутер нужен и здесь, а не только на странице профиля.
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/profile/sport', component: { template: '<div />' } },
      { path: '/trips/:id', name: 'trip', component: { template: '<div />' } },
      { path: '/routes/:id', name: 'route-detail', component: { template: '<div />' } },
      { path: '/objects', name: 'objects', component: { template: '<div />' } },
    ],
  })
  await router.push('/profile/sport')
  await router.isReady()

  const wrapper = mount(SportExperience, { global: { plugins: [router] } })
  await flushPromises()
  return wrapper
}

/**
 * Список по подписи слева.
 *
 * Ищем через `<label for>` и `id`, а не через props компонента:
 * `SelectField` объявлен generic, и типы props при поиске по компонентам
 * не выводятся.
 *
 * `index` нужен потому, что подпись «Разряд или звание» есть и у альпинизма,
 * и у спортивного туризма — списки разные, подписи одинаковые.
 */
function selectByLabel(wrapper: VueWrapper, label: string, index = 0) {
  const matches = wrapper.findAll('select').filter((select) => {
    const id = select.attributes('id')
    const labelEl = wrapper.findAll('label').find((item) => item.attributes('for') === id)
    return labelEl?.text() === label
  })

  const target = matches[index]
  if (!target) throw new Error(`Нет выпадающего списка «${label}» №${index + 1}`)
  return target
}

/** Подписи вариантов списка, включая пустой первый вариант. */
function optionsOf(wrapper: VueWrapper, label: string, index = 0): string[] {
  return selectByLabel(wrapper, label, index)
    .findAll('option')
    .map((option) => option.text())
}

/**
 * Галочка по её подписи.
 *
 * Галочек в разделе несколько (жетон и детско-юношеский туризм), и
 * порядок в разметке — не то, на что стоит опираться в тесте.
 */
function checkboxByText(wrapper: VueWrapper, text: string) {
  const label = wrapper.findAll('label').find((item) => item.text().includes(text))

  if (!label) throw new Error(`Нет галочки «${text}»`)
  return label.find<HTMLInputElement>('input[type="checkbox"]')
}

/** Поле ввода по подписи слева. */
function editableFieldByLabel(wrapper: VueWrapper, label: string) {
  const field = wrapper
    .findAllComponents(EditableField)
    .find((item) => item.props('label') === label)

  if (!field) throw new Error(`Нет поля «${label}»`)
  return field
}

describe('SportExperience', () => {
  enableAutoUnmount(afterEach)

  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    window.localStorage.clear()
    mocked.getPublicProfileSections.mockResolvedValue(makeSections())
  })

  it('показывает двадцать один список спортивного опыта', async () => {
    const wrapper = await mountSection()

    // Альпинизм: разряд, две категории, инструктор-методист,
    // инструктор-проводник — 5; скайраннинг — 1; спортивный туризм:
    // разряд, девять видов, пять дисциплин — 15.
    expect(wrapper.findAll('select')).toHaveLength(21)
  })

  it('показывает сохранённый спортивный опыт', async () => {
    const wrapper = await mountSection(makeUser({ sportExperience: fullExperience() }))

    expect(selectByLabel(wrapper, 'Разряд или звание').element.value).toBe('КМС')
    expect(selectByLabel(wrapper, 'Наивысшая категория в качестве участника').element.value).toBe(
      '4Б',
    )
    expect(selectByLabel(wrapper, 'Инструктор-методист по альпинизму (ФАР)').element.value).toBe(
      '2 категория',
    )
    expect(selectByLabel(wrapper, 'Инструктор-проводник').element.value).toBe('3 категория')
    expect(selectByLabel(wrapper, 'Скайраннинг: разряд').element.value).toBe('I')
    expect(selectByLabel(wrapper, 'Водный').element.value).toBe('5')
    expect(selectByLabel(wrapper, 'Северная ходьба').element.value).toBe('II разряд')
  })

  it('сохраняет только выбранное поле, не трогая остальной опыт', async () => {
    const wrapper = await mountSection()

    await selectByLabel(wrapper, 'Наивысшая категория в качестве руководителя').setValue('1Б')
    await flushPromises()

    expect(mocked.updateMe).toHaveBeenCalledWith({
      sportExperience: { alpinism: { maxLeadership: '1Б' } },
    })
  })

  it('сохраняет категорию по виду туризма в своём ключе', async () => {
    const wrapper = await mountSection()

    await selectByLabel(wrapper, 'Велосипедный').setValue('4')
    await flushPromises()

    expect(mocked.updateMe).toHaveBeenCalledWith({
      sportExperience: { sportTourism: { maxCategories: { bicycle: '4' } } },
    })
  })

  it('сохраняет норматив дисциплины в своём ключе', async () => {
    const wrapper = await mountSection()

    await selectByLabel(wrapper, 'Дистанция водная').setValue('юношеский')
    await flushPromises()

    expect(mocked.updateMe).toHaveBeenCalledWith({
      sportExperience: {
        sportTourism: { disciplines: { distanceWater: 'юношеский' } },
      },
    })
  })

  it('пустой вариант списка отправляет null, а не пустую строку', async () => {
    const wrapper = await mountSection(makeUser({ sportExperience: fullExperience() }))

    await selectByLabel(wrapper, 'Разряд или звание').setValue('')
    await flushPromises()

    expect(mocked.updateMe).toHaveBeenCalledWith({
      sportExperience: { alpinism: { rank: null } },
    })
  })

  it('идёт от «Значка» к МСМК, а не наоборот', async () => {
    const wrapper = await mountSection()

    // Нулевой вариант — пустой («— нет —»), дальше разряды по возрастанию:
    // свой разряд ищут снизу вверх, а не через весь список чужих.
    const ranks = optionsOf(wrapper, 'Разряд или звание', 0)
    expect(ranks[1]).toBe('Значок')
    expect(ranks[ranks.length - 1]).toBe('МСМК')

    const tourism = optionsOf(wrapper, 'Разряд или звание', 1)
    expect(tourism[1]).toBe('Значок')
    expect(tourism[tourism.length - 1]).toBe('МС')
  })

  it('не предлагает «Значок» в скайраннинге', async () => {
    const wrapper = await mountSection()

    // За дистанцию знак не дают: у скайраннинга свой список.
    expect(optionsOf(wrapper, 'Скайраннинг: разряд')).not.toContain('Значок')
  })

  it('разворачивает категории и нормативы по возрастанию', async () => {
    const wrapper = await mountSection()

    // Категории маршрутов: 1Б → 6Б.
    const mountain = optionsOf(wrapper, 'Наивысшая категория в качестве участника')
    expect(mountain[1]).toBe('1Б')
    expect(mountain[mountain.length - 1]).toBe('6Б')

    // Категории походов: 1 → 6.
    const tourism = optionsOf(wrapper, 'Пешеходный')
    expect(tourism[1]).toBe('1')
    expect(tourism[tourism.length - 1]).toBe('6')

    // Нормативы в дисциплинах: юношеский → I разряд.
    const norms = optionsOf(wrapper, 'Северная ходьба')
    expect(norms[1]).toBe('юношеский')
    expect(norms[norms.length - 1]).toBe('I разряд')
  })

  it('не дублирует пустую строку вариантами «отсутствует» и «нет данных»', async () => {
    const wrapper = await mountSection()

    expect(optionsOf(wrapper, 'Разряд или звание', 0)).not.toContain('отсутствует')
    expect(optionsOf(wrapper, 'Пешеходный')).not.toContain('нет данных')
    expect(optionsOf(wrapper, 'Северная ходьба')).not.toContain('не выполнялся')
  })

  it('жетон «Спасение в горах» по умолчанию снят', async () => {
    const wrapper = await mountSection()

    expect(checkboxByText(wrapper, 'Жетон «Спасение в горах»').element.checked).toBe(false)
  })

  it('подписывает галочку жетона, не дублируя текст слева', async () => {
    const wrapper = await mountSection()

    expect(wrapper.text()).toContain('Жетон «Спасение в горах»')
    expect(wrapper.text()).not.toContain('Участвовал в спасательных работах')
  })

  it('показывает установленный жетон', async () => {
    const wrapper = await mountSection(makeUser({ sportExperience: fullExperience() }))

    expect(checkboxByText(wrapper, 'Жетон «Спасение в горах»').element.checked).toBe(true)
  })

  it('сохраняет жетон отдельным полем', async () => {
    const wrapper = await mountSection()

    await checkboxByText(wrapper, 'Жетон «Спасение в горах»').setValue(true)
    await flushPromises()

    expect(mocked.updateMe).toHaveBeenCalledWith({
      sportExperience: { alpinism: { rescueToken: true } },
    })
  })

  it('сохраняет инструктора-методиста', async () => {
    const wrapper = await mountSection()

    await selectByLabel(wrapper, 'Инструктор-методист по альпинизму (ФАР)').setValue('ИНП')
    await flushPromises()

    expect(mocked.updateMe).toHaveBeenCalledWith({
      sportExperience: { alpinism: { instructorMethodist: 'ИНП' } },
    })
  })

  it('сохраняет инструктора-проводника', async () => {
    const wrapper = await mountSection()

    await selectByLabel(wrapper, 'Инструктор-проводник').setValue('Международного класса')
    await flushPromises()

    expect(mocked.updateMe).toHaveBeenCalledWith({
      sportExperience: { alpinism: { instructorGuide: 'Международного класса' } },
    })
  })

  it('показывает ссылку на лицензию только при выбранной категории', async () => {
    const without = await mountSection()
    expect(
      without
        .findAllComponents(EditableField)
        .some((item) => item.props('label') === 'Лицензия госаттестации'),
    ).toBe(false)

    const withGuide = await mountSection(makeUser({ sportExperience: fullExperience() }))
    expect(editableFieldByLabel(withGuide, 'Лицензия госаттестации').props('modelValue')).toBe(
      'https://knd.gov.ru/license?id=6683a3cad2b513840f64a890',
    )
  })

  it('сохраняет ссылку на лицензию', async () => {
    const wrapper = await mountSection(makeUser({ sportExperience: fullExperience() }))
    const field = editableFieldByLabel(wrapper, 'Лицензия госаттестации')

    await field.get('button').trigger('click')
    await field.get('input').setValue('https://knd.gov.ru/license?id=abc&registryType=ATT')
    await field.get('input').trigger('keydown', { key: 'Enter' })
    await flushPromises()

    expect(mocked.updateMe).toHaveBeenCalledWith({
      sportExperience: {
        alpinism: {
          instructorGuideLicense: 'https://knd.gov.ru/license?id=abc&registryType=ATT',
        },
      },
    })
  })

  it('сохраняет галочки детско-юношеского туризма', async () => {
    const wrapper = await mountSection()

    await checkboxByText(wrapper, 'Организатор детско-юношеского туризма').setValue(true)
    await flushPromises()

    expect(mocked.updateMe).toHaveBeenCalledWith({
      sportExperience: { alpinism: { youthTourismOrganizer: true } },
    })

    await checkboxByText(wrapper, 'Инструктор детско-юношеского туризма').setValue(true)
    await flushPromises()

    expect(mocked.updateMe).toHaveBeenCalledWith({
      sportExperience: { alpinism: { youthTourismInstructor: true } },
    })
  })

  it('показывает сообщение бэкенда, если сохранить не удалось', async () => {
    const wrapper = await mountSection()
    mocked.updateMe.mockRejectedValue(
      new ApiError(400, 'Ссылка на лицензию должна начинаться с http://'),
    )

    await checkboxByText(wrapper, 'Жетон «Спасение в горах»').setValue(true)
    await flushPromises()

    expect(wrapper.text()).toContain('Ссылка на лицензию должна начинаться')
  })

  it('называется «Достижения», а не «Спортивный опыт»', async () => {
    const wrapper = await mountSection()

    expect(wrapper.get('h2').text()).toBe('Достижения')
  })

  it('показывает сохранённые особые достижения с подписью и плейсхолдером', async () => {
    const wrapper = await mountSection(makeUser({ sportExperience: fullExperience() }))

    const alpinism = wrapper.get('[data-test="achievements-alpinism"]')
    const tourism = wrapper.get('[data-test="achievements-tourism"]')

    expect(
      alpinism
        .findAll('input[data-achievement]')
        .map((input) => (input.element as HTMLInputElement).value),
    ).toEqual(['Золотой ледоруб'])
    expect(alpinism.get('input[data-achievement]').attributes('placeholder')).toBe(
      'например, Золотой ледоруб',
    )
    expect(alpinism.text()).toContain('Особое достижение')

    expect(
      tourism
        .findAll('input[data-achievement]')
        .map((input) => (input.element as HTMLInputElement).value),
    ).toEqual(['Снежный барс СССР'])
    expect(tourism.get('input[data-achievement]').attributes('placeholder')).toBe(
      'например, Снежный барс СССР',
    )
  })

  it('добавляет достижение и сохраняет список целиком', async () => {
    const wrapper = await mountSection()
    const field = wrapper.get('[data-test="achievements-alpinism"]')

    await field.get('[data-test="achievement-add"]').trigger('click')
    await flushPromises()

    const input = field.get('input[data-achievement]')
    await input.setValue('Участник забега на Эверест')
    await input.trigger('keydown', { key: 'Enter' })
    await flushPromises()

    expect(mocked.updateMe).toHaveBeenCalledWith({
      sportExperience: {
        alpinism: { achievements: ['Участник забега на Эверест'] },
      },
    })
  })

  it('удаляет достижение и сохраняет оставшиеся', async () => {
    const wrapper = await mountSection(makeUser({ sportExperience: fullExperience() }))
    const field = wrapper.get('[data-test="achievements-alpinism"]')

    await field.get('[data-test="achievement-remove"]').trigger('click')
    await flushPromises()

    expect(mocked.updateMe).toHaveBeenCalledWith({
      sportExperience: { alpinism: { achievements: [] } },
    })
  })

  it('не отправляет пустое добавленное достижение', async () => {
    const wrapper = await mountSection()
    const field = wrapper.get('[data-test="achievements-alpinism"]')

    await field.get('[data-test="achievement-add"]').trigger('click')
    await flushPromises()
    await field.get('input[data-achievement]').trigger('keydown', { key: 'Enter' })
    await flushPromises()

    // Строка осталась в форме, но на сервер ничего не ушло: пустое — не достижение.
    expect(mocked.updateMe).not.toHaveBeenCalled()
  })

  it('кнопка добавления короткая: «+ Своё»', async () => {
    const wrapper = await mountSection()

    expect(wrapper.get('[data-test="achievement-add"]').text()).toBe('+ Своё')
  })

  /**
   * Замечание 03.12.2026: секции «Альпинизм и скайраннинг» и «Спортивный
   * туризм» должны сворачиваться. Состояние помним в localStorage — как
   * у групп «Контактов», чтобы не разворачивать заново каждый заход.
   */
  it('секции сворачиваются, состояние помнится', async () => {
    const wrapper = await mountSection()

    const alpinism = wrapper.get('[data-test="sport-section-alpinism"]')
    const tourism = wrapper.get('[data-test="sport-section-tourism"]')

    expect((alpinism.element as HTMLDetailsElement).open).toBe(true)
    expect((tourism.element as HTMLDetailsElement).open).toBe(true)

    ;(alpinism.element as HTMLDetailsElement).open = false
    await alpinism.trigger('toggle')

    expect(
      JSON.parse(window.localStorage.getItem('ph.achievements.sections.open') ?? '{}'),
    ).toMatchObject({ alpinism: false })
  })

  it('показывает завершённые походы в «Моей активности»', async () => {
    mocked.getPublicProfileSections.mockResolvedValue(
      makeSections({ activityTrips: [makeActivity()] }),
    )

    const wrapper = await mountSection()

    const section = wrapper.get('[data-test="sport-activity"]')
    expect(section.text()).toContain('Моя активность в PeakHunter')
    expect(section.get('[data-test="achievement-trip-types"]').text()).toBe('Пеший поход')
    expect(section.get('[data-test="achievement-trip-dates"]').text()).toContain('2026')
    expect(section.get('[data-test="achievement-trip-goal"]').text()).toBe('Хамар-Дабан')
  })

  it('закрытый поход в активности — без ссылки и с «цель скрыта»', async () => {
    mocked.getPublicProfileSections.mockResolvedValue(
      makeSections({
        activityTrips: [makeActivity({ canOpen: false, goalName: null })],
      }),
    )

    const wrapper = await mountSection()

    const card = wrapper.get('[data-test="achievement-trip"]')
    expect(card.attributes('data-open')).toBe('false')
    expect(card.get('[data-test="achievement-trip-goal-hidden"]').text()).toBe('цель скрыта')
    expect(card.element.tagName).not.toBe('A')
  })

  it('без завершённых походов объясняет пустоту словами', async () => {
    const wrapper = await mountSection()

    expect(wrapper.get('[data-test="sport-activity"]').text()).toContain(
      'Завершённых походов пока нет',
    )
  })

  /**
   * «Следы» (05.12.2026). Заказчик: сворачиваемая секция ниже активности,
   * группировка по районам и типам, строка — ссылка с датой в скобках.
   */
  it('показывает «Следы»: район, тип и ссылку на объект с датой', async () => {
    mocked.getPublicProfileSections.mockResolvedValue(
      makeSections({ traces: makeTraces() }),
    )

    const wrapper = await mountSection()

    const section = wrapper.get('[data-test="person-traces"]')
    expect(section.text()).toContain('Следы')
    expect(section.get('[data-test="person-traces-district-name"]').text()).toBe(
      'Мунку-Сардык',
    )
    expect(section.get('[data-test="person-traces-type-name"]').text()).toBe('вершина')

    const link = section.get('[data-test="person-traces-object"]')
    expect(link.text()).toBe('Мунку-Сардык (12.06.2026 - 15.06.2026)')
    expect(link.attributes('href')).toContain('/objects?object=1774')
  })

  it('без следов объясняет пустоту, а не прячет секцию', async () => {
    const wrapper = await mountSection()

    expect(wrapper.get('[data-test="person-traces"]').text()).toContain(
      'Следов пока нет',
    )
  })

  it('ручные отметки маршрутов — отдельным блоком над районами', async () => {
    const traces = makeTraces()
    traces.routes = [{ id: '31', name: 'Большая Байкальская Тропа' }]
    mocked.getPublicProfileSections.mockResolvedValue(
      makeSections({ traces }),
    )

    const wrapper = await mountSection()
    const section = wrapper.get('[data-test="person-traces"]')
    const routes = section.get('[data-test="person-traces-routes"]')

    expect(routes.text()).toContain('Большая Байкальская Тропа')
    expect(routes.get('[data-test="person-traces-route"]').attributes('href')).toContain(
      '/routes/31',
    )

    const html = section.html()
    expect(html.indexOf('data-test="person-traces-routes"')).toBeLessThan(
      html.indexOf('data-test="person-traces-district"'),
    )
  })
})

/** «Следы» с одним объектом: район → тип → ссылка. */
function makeTraces(): PublicTraces {
  return {
    total: 1,
    routes: [],
    districts: [
      {
        id: '1760',
        name: 'Мунку-Сардык',
        total: 1,
        types: [
          {
            type: 'вершина',
            objects: [
              {
                id: '1774',
                name: 'Мунку-Сардык',
                type: 'вершина',
                source: 'trip',
                startsAt: new Date(2026, 5, 12, 12).toISOString(),
                endsAt: new Date(2026, 5, 15, 12).toISOString(),
                visitYear: null,
                visitMonth: null,
                visitDay: null,
              },
            ],
          },
        ],
      },
    ],
  }
}

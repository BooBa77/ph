<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'

import { listObjectsByIds } from '@/api/objects'
import { listContactGroups, type ContactGroup } from '@/api/contacts'
import { listTripTypes, listTrips } from '@/api/trips'
import PersonPicker from '@/components/trips/PersonPicker.vue'
import GeoObjectPicker from '@/components/ui/GeoObjectPicker.vue'
import { useTripFilterStore } from '@/stores/tripFilter'
import {
  TRIP_FILTER_DATE_PRESETS,
  TRIP_FILTER_STATUSES,
  TRIP_FILTER_STATUS_LABELS,
  type GeoObject,
  type Trip,
  type TripFilterDatePreset,
  type TripFilterStatus,
  type TripTypeOption,
} from '@/types/trips'
import { tripStateLabel } from '@/utils/tripDisplay'
import { filterTripLine, valuesToTripQuery } from '@/utils/tripFilter'

/**
 * Фильтр «Анонсов», раскрытый на месте ленты (29.11.2026, доработка 30.11.2026).
 *
 * Заказчик с живой проверки: «Содержимое фильтра не в правой колонке,
 * как модалка. При нажатии на кнопку содержимое фильтра заменяет основной
 * контент. Плашки с походами не отображаются ниже фильтра, быстрые
 * результаты поиска отображаются строчками в самом фильтре, а плашки
 * возвращаются после закрытия фильтра».
 *
 * Поэтому это **не панель поверх**, а режим страницы: пока редактор
 * открыт, плашек нет; предпросмотр — строки внутри; «Применить» и
 * «Применить и закрыть» в шапке возвращают ленту (30.11.2026: прежняя
 * «Закрыть» выбрасывала правку, хотя называлась закрытием).
 *
 * **Свойства — скрываемые секции** (30.11.2026): `<details open>`, то есть
 * по умолчанию всё раскрыто, а длинный редактор можно свернуть по частям.
 * Четыре селекта «Коммерция / Официальность / Ночёвка / Возможность
 * участия» заказчик назвал хорошими — их содержимое не менялось, только
 * появилась общая секция.
 *
 * **Диапазон дат — модалка** (30.11.2026): раньше было «выбрать начало →
 * выбрать конец → Добавить» двумя полями в секции. Теперь одна кнопка
 * «Добавить диапазон», в модалке две даты, выбранное уходит чипсом.
 *
 * Живой предпросмотр считается по **черновику** (`store.draftValues`),
 * а плашки под ним — по применённому: до «Применить» подборка на экране
 * не меняется. См. `stores/tripFilter.ts`.
 */
const store = useTripFilterStore()

const PREVIEW_LIMIT = 6

const DATE_LABELS: Record<TripFilterDatePreset, string> = {
  weekend: 'Следующие выходные',
  past_weekend: 'Прошедшие выходные',
  ongoing: 'Сейчас',
}

const SUMMARY_CLASS =
  'flex cursor-pointer list-none items-center justify-between text-sm font-medium text-text [&::-webkit-details-marker]:hidden'

const types = ref<TripTypeOption[]>([])
const goalNames = ref<Record<string, string>>({})
const message = ref<string | null>(null)

/**
 * Группы «Контактов» как пресеты «Интересных участников» (30.11.2026).
 *
 * Заказчик: «Применяем созданные на прошлой сессии группы контактов.
 * В секции Походы\Анонсы\Фильтр в зоне свойства „Интересные участники“
 * добавляем наши группы в виде пресетов. „Люди без аккаунтов“ естественно
 * не нужны». Группа — это готовый набор id, поэтому пресет только
 * добавляет/убирает их из свойства: отдельного вида значения в шаблоне
 * нет, и фильтр по-прежнему хранит людей, а не группы.
 *
 * Список читается при каждом раскрытии редактора: группы могли завести
 * только что в «Контактах». Ошибка чтения не ломает редактор — пресетов
 * просто нет.
 */
const contactGroups = ref<ContactGroup[]>([])

/** Модалка диапазона: два поля дат, а не два поля прямо в секции. */
const rangeOpen = ref(false)
const rangeFrom = ref('')
const rangeTo = ref('')
const rangeError = ref('')

/** Модалка «Сохранить как»: имя нового шаблона. */
const saveAsOpen = ref(false)
const saveAsName = ref('')
const saveAsInput = ref<HTMLInputElement | null>(null)

const deleteConfirm = ref(false)

const previewTrips = ref<Trip[]>([])
const previewTotal = ref(0)
const previewLoading = ref(false)

let previewTimer: ReturnType<typeof setTimeout> | null = null
let previewId = 0

const typesById = computed(() => new Map(types.value.map((type) => [type.id, type.label])))

/** Чипсы только для диапазонов: пресеты — это кнопки-переключатели. */
const dateChips = computed(() =>
  store.draftValues.dates.flatMap((date) =>
    date.kind === 'range'
      ? [{ key: `${date.from}..${date.to}`, label: `${date.from} — ${date.to}` }]
      : [],
  ),
)

/** Есть ли что возвращать к шаблону: значения отличаются от исходника. */
const canReset = computed(() => {
  const base = store.draftBaseFilter

  if (!base) return store.hasDraftValues
  return store.draftDirty
})

/** Что показывает выбор булева свойства: «любое / да / нет». */
function booleanValue(key: 'isCommercial' | 'isOfficial' | 'openParticipation' | 'hasOvernight'): string {
  const value = store.draftValues[key]
  return value === null ? '' : String(value)
}

function setBoolean(
  key: 'isCommercial' | 'isOfficial' | 'openParticipation' | 'hasOvernight',
  raw: string,
): void {
  store.draftValues[key] = raw === '' ? null : raw === 'true'
}

function togglePreset(kind: TripFilterDatePreset): void {
  const exists = store.draftValues.dates.some((date) => date.kind === kind)

  store.draftValues.dates = exists
    ? store.draftValues.dates.filter((date) => date.kind !== kind)
    : [...store.draftValues.dates, { kind }]
}

/** Открыть модалку диапазона: поля пустые, прошлая ошибка забыта. */
function openRange(): void {
  rangeFrom.value = ''
  rangeTo.value = ''
  rangeError.value = ''
  rangeOpen.value = true
}

function closeRange(): void {
  rangeOpen.value = false
  rangeError.value = ''
}

/** «Добавить» в модалке: проверяем порядок дат и не плодим дубликат. */
function confirmRange(): void {
  if (!rangeFrom.value || !rangeTo.value) return

  if (rangeTo.value < rangeFrom.value) {
    rangeError.value = 'Конец диапазона раньше начала'
    return
  }

  const exists = store.draftValues.dates.some(
    (date) =>
      date.kind === 'range' &&
      date.from === rangeFrom.value &&
      date.to === rangeTo.value,
  )

  if (!exists) {
    store.draftValues.dates = [
      ...store.draftValues.dates,
      { kind: 'range', from: rangeFrom.value, to: rangeTo.value },
    ]
  }

  closeRange()
}

function removeDate(key: string): void {
  store.draftValues.dates = store.draftValues.dates.filter((date) =>
    date.kind === 'range' ? `${date.from}..${date.to}` !== key : date.kind !== key,
  )
}

function toggleStatus(status: TripFilterStatus): void {
  const exists = store.draftValues.statuses.includes(status)

  store.draftValues.statuses = exists
    ? store.draftValues.statuses.filter((item) => item !== status)
    : [...store.draftValues.statuses, status]
}

function toggleType(id: number): void {
  const exists = store.draftValues.activityTypeIds.includes(id)

  store.draftValues.activityTypeIds = exists
    ? store.draftValues.activityTypeIds.filter((item) => item !== id)
    : [...store.draftValues.activityTypeIds, id]
}

function chooseGoal(object: GeoObject): void {
  const id = String(object.id)
  goalNames.value = { ...goalNames.value, [id]: object.name }

  if (!store.draftValues.goalObjectIds.includes(id)) {
    store.draftValues.goalObjectIds = [...store.draftValues.goalObjectIds, id]
  }
}

function removeGoal(id: string): void {
  store.draftValues.goalObjectIds = store.draftValues.goalObjectIds.filter(
    (item) => item !== id,
  )
}

async function resolveGoals(): Promise<void> {
  const missing = store.draftValues.goalObjectIds.filter((id) => !goalNames.value[id])
  if (missing.length === 0) return

  try {
    const found = await listObjectsByIds(missing)
    goalNames.value = {
      ...goalNames.value,
      ...Object.fromEntries(found.map((object) => [String(object.id), object.name])),
    }
  } catch {
    // Без имени цель показывается как «Объект N»: id всё равно фильтрует.
  }
}

async function ensureData(): Promise<void> {
  if (types.value.length === 0) {
    try {
      types.value = (await listTripTypes()).types
    } catch {
      types.value = []
    }
  }

  await Promise.all([resolveGoals(), loadContactGroups()])
}

/** Группы «Контактов»: свежий список на каждое раскрытие редактора. */
async function loadContactGroups(): Promise<void> {
  try {
    contactGroups.value = await listContactGroups()
  } catch {
    contactGroups.value = []
  }
}

/** Все люди группы уже выбраны в «Интересных участниках»? */
function groupApplied(group: ContactGroup): boolean {
  const ids = store.draftValues.interestingUserIds

  return (
    group.members.length > 0 &&
    group.members.every((member) => ids.includes(member.userId))
  )
}

/**
 * Пресет группы: добавить весь состав или убрать его.
 *
 * Повторное нажатие снимает группу целиком — так пресет ведёт себя как
 * переключатель, и человеку не нужно вычищать чипсы по одному. Имена
 * запоминаются в сторе, иначе добавленные люди показались бы
 * «Человек»: чипсы рисуются по `store.people`.
 */
function toggleGroup(group: ContactGroup): void {
  if (group.members.length === 0) return

  const ids = new Set(store.draftValues.interestingUserIds)

  if (groupApplied(group)) {
    for (const member of group.members) ids.delete(member.userId)
  } else {
    for (const member of group.members) ids.add(member.userId)

    store.rememberPeople(
      group.members.map((member) => ({
        id: member.userId,
        displayName: member.displayName,
        avatarUrl: member.avatarUrl,
      })),
    )
  }

  store.draftValues.interestingUserIds = [...ids]
}

/** Живой предпросмотр: один запрос с задержкой на серию правок. */
function schedulePreview(): void {
  if (!store.editorOpen) return
  if (previewTimer) clearTimeout(previewTimer)

  previewTimer = setTimeout(() => void loadPreview(), 250)
}

async function loadPreview(): Promise<void> {
  const id = ++previewId
  previewLoading.value = true

  try {
    const response = await listTrips({
      ...valuesToTripQuery(store.draftValues),
      limit: PREVIEW_LIMIT,
      offset: 0,
    })

    if (id !== previewId) return

    previewTrips.value = response.trips
    previewTotal.value = response.total
  } catch {
    if (id !== previewId) return

    previewTrips.value = []
    previewTotal.value = 0
  } finally {
    if (id === previewId) previewLoading.value = false
  }
}

function previewTitle(trip: Trip): string {
  const parts = [tripStateLabel(trip)]
  const typeLabels = trip.activityTypeIds
    .map((id) => typesById.value.get(id))
    .filter((label): label is string => Boolean(label))

  if (typeLabels.length > 0) parts.push(typeLabels.join(', '))
  if (trip.isCommercial) parts.push('коммерческий')
  if (trip.isOfficial) parts.push('официальный')
  parts.push(trip.openParticipation ? 'открытое участие' : 'участие закрыто')

  return parts.join(' · ')
}

function onApply(): void {
  message.value = null
  store.applyDraft()
}

/** «Сохранить»: пишет в шаблон-исходник; без шаблона предлагает имя. */
async function onSave(): Promise<void> {
  message.value = null

  if (!store.draftBaseId) {
    openSaveAs()
    return
  }

  const saved = await store.save()

  if (saved) message.value = 'Фильтр сохранён'
}

/** «Сохранить как»: новый шаблон с текущими значениями (30.11.2026). */
function openSaveAs(): void {
  store.error = null
  saveAsName.value = ''
  saveAsOpen.value = true
  void nextTick(() => saveAsInput.value?.focus())
}

function closeSaveAs(): void {
  saveAsOpen.value = false
}

async function confirmSaveAs(): Promise<void> {
  message.value = null
  const saved = await store.saveAs(saveAsName.value)

  if (saved) {
    saveAsOpen.value = false
  }
}

async function confirmDelete(): Promise<void> {
  message.value = null
  const removed = await store.remove()

  if (removed) {
    deleteConfirm.value = false
    message.value = 'Фильтр удалён — значения остались'
  }
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key !== 'Escape') return

  if (saveAsOpen.value) closeSaveAs()
  else if (rangeOpen.value) closeRange()
}

watch(
  () => store.editorOpen,
  (open) => {
    if (!open) {
      closeRange()
      closeSaveAs()
      return
    }

    message.value = null
    deleteConfirm.value = false
    void ensureData()
    void loadPreview()
  },
  { immediate: true },
)

/**
 * Живой предпросмотр по SSE ленты (30.11.2026): пока редактор открыт,
 * правка чужого похода в другой вкладке должна обновить «Найдено: N».
 */
watch(
  () => store.liveRevision,
  () => {
    if (store.editorOpen) schedulePreview()
  },
)

watch(
  () => store.currentKey,
  () => {
    schedulePreview()
    void resolveGoals()
  },
)

watch(
  () => store.draftValues.goalObjectIds.join(','),
  () => void resolveGoals(),
)

onMounted(() => {
  document.addEventListener('keydown', onKeydown)
})

onBeforeUnmount(() => {
  if (previewTimer) clearTimeout(previewTimer)
  document.removeEventListener('keydown', onKeydown)
})
</script>

<template>
  <!-- Серая карточка: видно, что на странице открыто редактирование шаблона. -->
  <section
    class="flex flex-col gap-4 rounded-2xl border border-border bg-surface p-4"
    data-test="filter-editor"
  >
    <!--
      Имени шаблона здесь больше нет (30.11.2026): «Фильтр: <имя>» стоит
      прямо над секцией, на кнопке, и повторять его второй строкой значило
      занимать место дважды. Заголовок «Фильтр» оставлен: это подпись
      самой секции, а не название шаблона.
    -->
    <header class="flex flex-wrap items-start justify-between gap-2">
      <h2 class="text-lg font-medium text-text">Фильтр</h2>
      <button
        type="button"
        class="cursor-pointer rounded-xl border border-border bg-field px-3 py-1 text-sm text-text transition-colors hover:border-primary"
        data-test="filter-close"
        @click="onApply"
      >
        Применить и закрыть
      </button>
    </header>

    <!-- Живой предпросмотр: количество и строки «даты · цель · автор». -->
    <section class="flex flex-col gap-2 rounded-xl border border-border bg-field p-3">
      <p class="text-sm text-text" data-test="filter-preview-total">
        <template v-if="previewLoading">Считаем…</template>
        <template v-else>Найдено: {{ previewTotal }}</template>
      </p>

      <ul v-if="previewTrips.length > 0" class="flex flex-col gap-1" data-test="filter-preview">
        <li v-for="trip in previewTrips" :key="trip.id">
          <RouterLink
            :to="{ name: 'trip', params: { id: trip.id } }"
            :title="previewTitle(trip)"
            class="block truncate text-sm text-primary underline-offset-2 hover:underline"
            data-test="filter-preview-row"
          >
            {{ filterTripLine(trip) }}
          </RouterLink>
        </li>
      </ul>

      <p v-else-if="!previewLoading" class="text-sm text-muted" data-test="filter-preview-empty">
        Под эти условия ничего не нашлось.
      </p>

      <p
        v-if="previewTotal > previewTrips.length"
        class="text-xs text-muted"
        data-test="filter-preview-more"
      >
        и ещё {{ previewTotal - previewTrips.length }}
      </p>
    </section>

    <!-- Даты: пресеты и произвольные диапазоны, значения по «ИЛИ». -->
    <details
      open
      class="group flex flex-col gap-2 border-b border-border pb-3"
      data-test="filter-section-dates"
    >
      <summary :class="SUMMARY_CLASS">
        <span>Даты</span>
        <span class="text-muted transition-transform group-open:rotate-180">▾</span>
      </summary>

      <div class="flex flex-col gap-2 pt-3">
        <div class="flex flex-wrap gap-2">
          <button
            v-for="preset in TRIP_FILTER_DATE_PRESETS"
            :key="preset"
            type="button"
            class="cursor-pointer rounded-full border px-3 py-1 text-sm transition-colors"
            :class="
              store.draftValues.dates.some((date) => date.kind === preset)
                ? 'border-primary bg-primary/10 text-primary'
                : 'border-border bg-field text-text hover:border-primary'
            "
            :data-test="`filter-date-${preset}`"
            @click="togglePreset(preset)"
          >
            {{ DATE_LABELS[preset] }}
          </button>
        </div>

        <ul v-if="dateChips.length > 0" class="flex flex-wrap gap-2">
          <li
            v-for="chip in dateChips"
            :key="chip.key"
            class="flex items-center gap-1 rounded-full border border-border bg-surface px-2 py-1 text-sm text-text"
          >
            <span>{{ chip.label }}</span>
            <button
              type="button"
              class="cursor-pointer border-0 bg-transparent px-1 text-muted hover:text-text"
              aria-label="Убрать дату"
              data-test="filter-date-remove"
              @click="removeDate(chip.key)"
            >
              ×
            </button>
          </li>
        </ul>

        <div class="flex flex-wrap items-center gap-2">
          <button
            type="button"
            class="cursor-pointer rounded-xl border border-border bg-field px-3 py-1 text-sm text-text transition-colors hover:border-primary"
            data-test="filter-range-add"
            @click="openRange"
          >
            Добавить диапазон
          </button>
        </div>
      </div>
    </details>

    <details
      open
      class="group flex flex-col gap-2 border-b border-border pb-3"
      data-test="filter-section-statuses"
    >
      <summary :class="SUMMARY_CLASS">
        <span>Готовность</span>
        <span class="text-muted transition-transform group-open:rotate-180">▾</span>
      </summary>

      <div class="flex flex-wrap gap-3 pt-3">
        <label
          v-for="status in TRIP_FILTER_STATUSES"
          :key="status"
          class="flex cursor-pointer items-center gap-2 text-sm text-text"
        >
          <input
            type="checkbox"
            :checked="store.draftValues.statuses.includes(status)"
            :data-test="`filter-status-${status}`"
            @change="toggleStatus(status)"
          />
          {{ TRIP_FILTER_STATUS_LABELS[status] }}
        </label>
      </div>
    </details>

    <details
      open
      class="group flex flex-col gap-2 border-b border-border pb-3"
      data-test="filter-section-types"
    >
      <summary :class="SUMMARY_CLASS">
        <span>Тип активности</span>
        <span class="text-muted transition-transform group-open:rotate-180">▾</span>
      </summary>

      <div class="flex flex-col gap-2 pt-3">
        <div v-if="types.length > 0" class="flex flex-wrap gap-2">
          <button
            v-for="type in types"
            :key="type.id"
            type="button"
            class="cursor-pointer rounded-full border px-3 py-1 text-sm transition-colors"
            :class="
              store.draftValues.activityTypeIds.includes(type.id)
                ? 'border-primary bg-primary/10 text-primary'
                : 'border-border bg-field text-text hover:border-primary'
            "
            :data-test="`filter-type-${type.id}`"
            @click="toggleType(type.id)"
          >
            {{ type.label }}
          </button>
        </div>
        <p v-else class="text-xs text-muted">Справочник типов не загрузился.</p>
      </div>
    </details>

    <details
      open
      class="group flex flex-col gap-2 border-b border-border pb-3"
      data-test="filter-section-goal"
    >
      <summary :class="SUMMARY_CLASS">
        <span>Цель</span>
        <span class="text-muted transition-transform group-open:rotate-180">▾</span>
      </summary>

      <div class="flex flex-col gap-2 pt-3">
        <GeoObjectPicker
          label="Найти объект или маршрут"
          placeholder="Например, Витязь или Большая Байкальская Тропа"
          :include-routes="true"
          :include-deleted="true"
          @select="chooseGoal"
        />
        <p class="text-xs text-muted">Подходит и цель похода, и упоминание в маршруте.</p>

        <ul v-if="store.draftValues.goalObjectIds.length > 0" class="flex flex-wrap gap-2">
          <li
            v-for="id in store.draftValues.goalObjectIds"
            :key="id"
            class="flex items-center gap-1 rounded-full border border-border bg-field px-2 py-1 text-sm text-text"
          >
            <span>{{ goalNames[id] ?? `Объект ${id}` }}</span>
            <button
              type="button"
              class="cursor-pointer border-0 bg-transparent px-1 text-muted hover:text-text"
              aria-label="Убрать цель"
              data-test="filter-goal-remove"
              @click="removeGoal(id)"
            >
              ×
            </button>
          </li>
        </ul>
      </div>
    </details>

    <!-- Четыре селекта заказчик назвал хорошими: содержимое не менялось. -->
    <details
      open
      class="group flex flex-col gap-2 border-b border-border pb-3"
      data-test="filter-section-properties"
    >
      <summary :class="SUMMARY_CLASS">
        <span>Свойства похода</span>
        <span class="text-muted transition-transform group-open:rotate-180">▾</span>
      </summary>

      <div class="grid gap-3 pt-3 sm:grid-cols-2">
        <label class="flex flex-col gap-1">
          <span class="text-sm text-muted">Коммерция</span>
          <select
            :value="booleanValue('isCommercial')"
            class="cursor-pointer rounded-xl border border-border bg-field px-3 py-2 text-base text-text focus:border-primary focus:outline-none"
            data-test="filter-commercial"
            @change="setBoolean('isCommercial', ($event.target as HTMLSelectElement).value)"
          >
            <option value="">Любая</option>
            <option value="false">Некоммерческие</option>
            <option value="true">Коммерческие</option>
          </select>
        </label>

        <label class="flex flex-col gap-1">
          <span class="text-sm text-muted">Официальность</span>
          <select
            :value="booleanValue('isOfficial')"
            class="cursor-pointer rounded-xl border border-border bg-field px-3 py-2 text-base text-text focus:border-primary focus:outline-none"
            data-test="filter-official"
            @change="setBoolean('isOfficial', ($event.target as HTMLSelectElement).value)"
          >
            <option value="">Неважно</option>
            <option value="true">Только официальные</option>
            <option value="false">Без официальных</option>
          </select>
        </label>

        <label class="flex flex-col gap-1">
          <span class="text-sm text-muted">Ночёвка</span>
          <select
            :value="booleanValue('hasOvernight')"
            class="cursor-pointer rounded-xl border border-border bg-field px-3 py-2 text-base text-text focus:border-primary focus:outline-none"
            data-test="filter-overnight"
            @change="setBoolean('hasOvernight', ($event.target as HTMLSelectElement).value)"
          >
            <option value="">Любая</option>
            <option value="true">С ночёвкой</option>
            <option value="false">Без ночёвки</option>
          </select>
        </label>

        <label class="flex flex-col gap-1">
          <span class="text-sm text-muted">Возможность участия</span>
          <select
            :value="booleanValue('openParticipation')"
            class="cursor-pointer rounded-xl border border-border bg-field px-3 py-2 text-base text-text focus:border-primary focus:outline-none"
            data-test="filter-participation"
            @change="setBoolean('openParticipation', ($event.target as HTMLSelectElement).value)"
          >
            <option value="">Любая</option>
            <option value="true">Открытое участие</option>
            <option value="false">Участие закрыто</option>
          </select>
        </label>
      </div>
    </details>

    <details
      open
      class="group flex flex-col gap-2 border-b border-border pb-3"
      data-test="filter-section-interesting"
    >
      <summary :class="SUMMARY_CLASS">
        <span>Интересные участники</span>
        <span class="text-muted transition-transform group-open:rotate-180">▾</span>
      </summary>

      <div class="flex flex-col gap-3 pt-3">
        <!--
          Пресеты «Групп» из «Контактов» (30.11.2026). Только у «Интересных
          участников»: у «Игнорлиста» заказчик пресетов не просил, а группы
          там читались бы как «скрывать всех, с кем хожу».
        -->
        <div
          v-if="contactGroups.length > 0"
          class="flex flex-col gap-1"
          data-test="filter-group-presets"
        >
          <span class="text-xs text-muted">Группы «Контактов»</span>
          <div class="flex flex-wrap gap-2">
            <button
              v-for="group in contactGroups"
              :key="group.id"
              type="button"
              class="cursor-pointer rounded-full border px-3 py-1 text-sm transition-colors disabled:cursor-not-allowed disabled:opacity-50"
              :class="groupApplied(group)
                ? 'border-primary bg-primary text-white'
                : 'border-border bg-field text-text hover:border-primary'"
              :disabled="group.members.length === 0"
              :title="group.members.length === 0 ? 'Группа пуста' : undefined"
              data-test="filter-group-preset"
              @click="toggleGroup(group)"
            >
              {{ group.name }}
              <span class="text-xs opacity-70">· {{ group.members.length }}</span>
            </button>
          </div>
        </div>

        <PersonPicker
          v-model="store.draftValues.interestingUserIds"
          hint="Поход показывается, если кто-то из них идёт."
          :people="store.people"
          @picked="store.rememberPeople([$event])"
        />
      </div>
    </details>

    <!--
      «Игнорлист» вместо длинного объяснения (заказчик, 30.11.2026):
      «текст „Походы с ними скрываются; это сильнее интересных“ замени
      на „Игнорлист“». Заголовок секции и есть это слово.
    -->
    <details
      open
      class="group flex flex-col gap-2 border-b border-border pb-3"
      data-test="filter-section-ignored"
    >
      <summary :class="SUMMARY_CLASS">
        <span>Игнорлист</span>
        <span class="text-muted transition-transform group-open:rotate-180">▾</span>
      </summary>

      <div class="pt-3">
        <PersonPicker
          v-model="store.draftValues.excludedUserIds"
          :people="store.people"
          @picked="store.rememberPeople([$event])"
        />
      </div>
    </details>

    <details
      open
      class="group flex flex-col gap-2 border-b border-border pb-3"
      data-test="filter-section-notify"
    >
      <summary :class="SUMMARY_CLASS">
        <span>Уведомления</span>
        <span class="text-muted transition-transform group-open:rotate-180">▾</span>
      </summary>

      <label class="flex items-start gap-2 pt-3 text-sm text-text">
        <input v-model="store.draftNotify" type="checkbox" data-test="filter-notify" />
        <span>
          Уведомлять о походах по этому фильтру
          <span class="block text-xs text-muted">
            В правой колонке появится, сколько походов подходит под фильтр,
            и первые пять строк. Считается сразу, ещё до «Применить».
          </span>
        </span>
      </label>
    </details>

    <!-- Модалка диапазона: две даты, затем «Добавить». -->
    <div
      v-if="rangeOpen"
      class="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      data-test="filter-range-modal"
      @click.self="closeRange"
    >
      <div
        class="flex w-full max-w-sm flex-col gap-3 rounded-2xl border border-border bg-surface p-4 shadow-lg"
        role="dialog"
        aria-modal="true"
        aria-label="Добавить диапазон дат"
      >
        <h3 class="text-base font-medium text-text">Диапазон дат</h3>

        <label class="flex flex-col gap-1">
          <span class="text-sm text-muted">С</span>
          <input
            v-model="rangeFrom"
            type="date"
            class="rounded-xl border border-border bg-field px-3 py-2 text-base text-text focus:border-primary focus:outline-none"
            data-test="filter-range-from"
            @input="rangeError = ''"
          />
        </label>

        <label class="flex flex-col gap-1">
          <span class="text-sm text-muted">По</span>
          <input
            v-model="rangeTo"
            type="date"
            :min="rangeFrom || undefined"
            class="rounded-xl border border-border bg-field px-3 py-2 text-base text-text focus:border-primary focus:outline-none"
            data-test="filter-range-to"
            @input="rangeError = ''"
          />
        </label>

        <p v-if="rangeError" class="text-sm text-red-600" data-test="filter-range-error">
          {{ rangeError }}
        </p>

        <div class="flex flex-wrap justify-end gap-2">
          <button
            type="button"
            class="cursor-pointer rounded-xl border border-border bg-field px-3 py-2 text-sm text-text"
            data-test="filter-range-cancel"
            @click="closeRange"
          >
            Отмена
          </button>
          <button
            type="button"
            class="cursor-pointer rounded-xl border border-primary bg-primary px-4 py-2 text-sm text-white disabled:opacity-60"
            :disabled="!rangeFrom || !rangeTo"
            data-test="filter-range-confirm"
            @click="confirmRange"
          >
            Добавить
          </button>
        </div>
      </div>
    </div>

    <p v-if="store.error" class="text-sm text-red-600" data-test="filter-error">
      {{ store.error }}
    </p>
    <p v-else-if="message" class="text-sm text-primary" data-test="filter-message">
      {{ message }}
    </p>

    <footer class="flex flex-col gap-2 border-t border-border pt-3">
      <div v-if="deleteConfirm" class="flex flex-wrap items-center gap-2">
        <span class="text-sm text-text">Удалить сохранённый фильтр?</span>
        <button
          type="button"
          class="cursor-pointer rounded-xl border border-red-300 bg-field px-3 py-2 text-sm text-red-600 transition-colors hover:border-red-500 disabled:opacity-60"
          :disabled="store.saving"
          data-test="filter-delete-confirm"
          @click="confirmDelete"
        >
          Да, удалить
        </button>
        <button
          type="button"
          class="cursor-pointer rounded-xl border border-border bg-field px-3 py-2 text-sm text-text"
          @click="deleteConfirm = false"
        >
          Отмена
        </button>
      </div>

      <div class="flex flex-wrap gap-2">
        <button
          type="button"
          class="cursor-pointer rounded-xl border border-primary bg-primary px-4 py-2 text-sm text-white disabled:opacity-60"
          data-test="filter-apply"
          @click="onApply"
        >
          Применить
        </button>

        <button
          type="button"
          class="cursor-pointer rounded-xl border border-border bg-field px-3 py-2 text-sm text-text transition-colors hover:border-primary disabled:opacity-60"
          :disabled="store.saving"
          data-test="filter-save"
          @click="onSave"
        >
          Сохранить
        </button>

        <!-- Явное создание нового шаблона (заказчик, 30.11.2026). -->
        <button
          type="button"
          class="cursor-pointer rounded-xl border border-border bg-field px-3 py-2 text-sm text-text transition-colors hover:border-primary disabled:opacity-60"
          :disabled="store.saving"
          data-test="filter-save-as"
          @click="openSaveAs"
        >
          Сохранить как
        </button>

        <button
          v-if="canReset"
          type="button"
          class="cursor-pointer rounded-xl border border-border bg-field px-3 py-2 text-sm text-text transition-colors hover:border-primary"
          data-test="filter-reset"
          @click="store.resetDraft()"
        >
          Сбросить
        </button>

        <!-- Удаление — последним и красным; подтверждение ниже. -->
        <button
          v-if="store.draftBaseId && !deleteConfirm"
          type="button"
          class="ml-auto cursor-pointer rounded-xl border border-red-300 bg-field px-3 py-2 text-sm text-red-600 transition-colors hover:border-red-500"
          data-test="filter-delete"
          @click="deleteConfirm = true"
        >
          Удалить
        </button>
      </div>
    </footer>

    <!-- «Сохранить как»: имя нового шаблона. -->
    <div
      v-if="saveAsOpen"
      class="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      data-test="filter-save-as-modal"
      @click.self="closeSaveAs"
    >
      <div
        class="flex w-full max-w-sm flex-col gap-3 rounded-2xl border border-border bg-surface p-4 shadow-lg"
        role="dialog"
        aria-modal="true"
        aria-label="Сохранить фильтр как новый шаблон"
      >
        <h3 class="text-base font-medium text-text">Сохранить как новый шаблон</h3>

        <label class="flex flex-col gap-1">
          <span class="text-sm text-muted">Название</span>
          <input
            ref="saveAsInput"
            v-model="saveAsName"
            type="text"
            maxlength="60"
            placeholder="Например, выходные без ночёвки"
            class="rounded-xl border border-border bg-field px-3 py-2 text-base text-text transition-colors hover:border-primary focus:border-primary focus:outline-none"
            data-test="filter-save-as-name"
            @keydown.enter="confirmSaveAs"
          />
        </label>

        <p v-if="store.error" class="text-sm text-red-600" data-test="filter-save-as-error">
          {{ store.error }}
        </p>

        <div class="flex flex-wrap justify-end gap-2">
          <button
            type="button"
            class="cursor-pointer rounded-xl border border-border bg-field px-3 py-2 text-sm text-text"
            data-test="filter-save-as-cancel"
            @click="closeSaveAs"
          >
            Отмена
          </button>
          <button
            type="button"
            class="cursor-pointer rounded-xl border border-primary bg-primary px-4 py-2 text-sm text-white disabled:opacity-60"
            :disabled="!saveAsName.trim() || store.saving"
            data-test="filter-save-as-confirm"
            @click="confirmSaveAs"
          >
            Сохранить
          </button>
        </div>
      </div>
    </div>
  </section>
</template>

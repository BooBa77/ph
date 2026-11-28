<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'

import { listObjectsByIds } from '@/api/objects'
import { listTripTypes, listTrips } from '@/api/trips'
import PersonPicker from '@/components/trips/PersonPicker.vue'
import GeoObjectPicker from '@/components/ui/GeoObjectPicker.vue'
import { useTripFilterStore } from '@/stores/tripFilter'
import {
  TRIP_FILTER_DATE_PRESETS,
  TRIP_STATUSES,
  TRIP_STATUS_LABELS,
  type GeoObject,
  type Trip,
  type TripFilterDatePreset,
  type TripStatus,
  type TripTypeOption,
} from '@/types/trips'
import { tripDatesText, tripStateLabel } from '@/utils/tripDisplay'
import { valuesToTripQuery } from '@/utils/tripFilter'

/**
 * Панель фильтра «Анонсов» (28.11.2026).
 *
 * Заказчик: «Создание (редактирование) фильтра — это задание имени
 * и значений. Значения — не одно, а несколько на каждое свойство».
 * Поэтому панель — не форма с одной кнопкой «найти», а редактор шаблона:
 * значения применяются сразу (лента под панелью перезапрашивается),
 * а шаблон меняется только по «Сохранить».
 *
 * **Предпросмотр на лету** — количество и короткие строки
 * «{даты} · {цель} · {организатор}», каждая ссылка ведёт на поход.
 * Подробности (готовность, тип, коммерция, участие) — в подсказке
 * при наведении: на телефоне её нет, но там строка остаётся ссылкой.
 *
 * Значения живут в сторе: ту же панель открывает кнопка в навигации
 * раздела, а лента читает эти же значения. См. `stores/tripFilter.ts`.
 */
const store = useTripFilterStore()

const TITLE = 'Фильтр'
const PREVIEW_LIMIT = 5

const DATE_LABELS: Record<TripFilterDatePreset, string> = {
  weekend: 'Следующие выходные',
  past_weekend: 'Прошедшие выходные',
  ongoing: 'Сейчас',
}

const types = ref<TripTypeOption[]>([])
const goalNames = ref<Record<string, string>>({})
const message = ref<string | null>(null)

const rangeFrom = ref('')
const rangeTo = ref('')

const saveAsOpen = ref(false)
const newName = ref('')
const deleteConfirm = ref(false)

const previewTrips = ref<Trip[]>([])
const previewTotal = ref(0)
const previewLoading = ref(false)

let previewTimer: ReturnType<typeof setTimeout> | null = null
let previewId = 0

const typesById = computed(() => new Map(types.value.map((type) => [type.id, type.label])))

/**
 * Чипсы только для диапазонов: пресеты — это кнопки-переключатели,
 * и второй чипс тем же словом рядом с активной кнопкой ничего не добавлял.
 */
const dateChips = computed(() =>
  store.values.dates.flatMap((date) =>
    date.kind === 'range'
      ? [
          {
            key: `${date.from}..${date.to}`,
            label: `${date.from} — ${date.to}`,
            date,
          },
        ]
      : [],
  ),
)

const hasValues = computed(() => store.hasValues)
const appliedName = computed(() => store.appliedFilter?.name ?? '')

/** Что показывает кнопка настройки значения: «любое / да / нет». */
function booleanValue(key: 'isCommercial' | 'isOfficial' | 'openParticipation' | 'hasOvernight'): string {
  const value = store.values[key]
  return value === null ? '' : String(value)
}

function setBoolean(
  key: 'isCommercial' | 'isOfficial' | 'openParticipation' | 'hasOvernight',
  raw: string,
): void {
  store.values[key] = raw === '' ? null : raw === 'true'
}

function togglePreset(kind: TripFilterDatePreset): void {
  const exists = store.values.dates.some((date) => date.kind === kind)

  store.values.dates = exists
    ? store.values.dates.filter((date) => date.kind !== kind)
    : [...store.values.dates, { kind }]
}

function addRange(): void {
  if (!rangeFrom.value || !rangeTo.value) return

  store.values.dates = [
    ...store.values.dates,
    { kind: 'range', from: rangeFrom.value, to: rangeTo.value },
  ]
  rangeFrom.value = ''
  rangeTo.value = ''
}

function removeDate(key: string): void {
  store.values.dates = store.values.dates.filter((date) =>
    date.kind === 'range' ? `${date.from}..${date.to}` !== key : date.kind !== key,
  )
}

function toggleStatus(status: TripStatus): void {
  const exists = store.values.statuses.includes(status)

  store.values.statuses = exists
    ? store.values.statuses.filter((item) => item !== status)
    : [...store.values.statuses, status]
}

function toggleType(id: number): void {
  const exists = store.values.activityTypeIds.includes(id)

  store.values.activityTypeIds = exists
    ? store.values.activityTypeIds.filter((item) => item !== id)
    : [...store.values.activityTypeIds, id]
}

function chooseGoal(object: GeoObject): void {
  const id = String(object.id)
  goalNames.value = { ...goalNames.value, [id]: object.name }

  if (!store.values.goalObjectIds.includes(id)) {
    store.values.goalObjectIds = [...store.values.goalObjectIds, id]
  }
}

function removeGoal(id: string): void {
  store.values.goalObjectIds = store.values.goalObjectIds.filter((item) => item !== id)
}

async function resolveGoals(): Promise<void> {
  const missing = store.values.goalObjectIds.filter((id) => !goalNames.value[id])
  if (missing.length === 0) return

  try {
    const found = await listObjectsByIds(missing)
    goalNames.value = {
      ...goalNames.value,
      ...Object.fromEntries(found.map((object) => [String(object.id), object.name])),
    }
  } catch {
    // Без имени цель показывается как «Объект N»: id из адреса всё равно
    // фильтрует, а падать из-за справочника незачем.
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

  await resolveGoals()
}

/** Живой предпросмотр: один запрос с задержкой на серию правок. */
function schedulePreview(): void {
  if (!store.panelOpen) return
  if (previewTimer) clearTimeout(previewTimer)

  previewTimer = setTimeout(() => void loadPreview(), 250)
}

async function loadPreview(): Promise<void> {
  const id = ++previewId
  previewLoading.value = true

  try {
    const response = await listTrips({
      ...valuesToTripQuery(store.values),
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

function previewLine(trip: Trip): string {
  const parts = [tripDatesText(trip), trip.goalObject?.name ?? 'Без цели']
  if (trip.organizerName) parts.push(trip.organizerName)

  return parts.filter(Boolean).join(' · ')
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

function onTemplateChange(event: Event): void {
  const id = (event.target as HTMLSelectElement).value
  message.value = null

  if (!id) {
    store.reset()
    return
  }

  store.applyById(id)
  schedulePreview()
}

async function onSave(): Promise<void> {
  message.value = null
  const saved = await store.save()

  if (saved) {
    message.value = 'Шаблон сохранён'
    schedulePreview()
  }
}

function openSaveAs(): void {
  saveAsOpen.value = true
  deleteConfirm.value = false
  newName.value = store.name ? `${store.name} — копия` : ''
}

async function confirmSaveAs(): Promise<void> {
  const name = newName.value.trim()
  if (name.length === 0) {
    store.error = 'Назови шаблон'
    return
  }

  message.value = null
  const saved = await store.saveAs(name)

  if (saved) {
    saveAsOpen.value = false
    message.value = 'Шаблон сохранён'
  }
}

async function confirmDelete(): Promise<void> {
  message.value = null
  const removed = await store.remove()

  if (removed) {
    deleteConfirm.value = false
    message.value = 'Шаблон удалён'
    schedulePreview()
  }
}

function close(): void {
  store.panelOpen = false
  saveAsOpen.value = false
  deleteConfirm.value = false
  message.value = null
}

watch(
  () => store.panelOpen,
  (open) => {
    if (!open) return

    message.value = null
    saveAsOpen.value = false
    deleteConfirm.value = false
    void ensureData()
    void loadPreview()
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
  () => store.values.goalObjectIds.join(','),
  () => void resolveGoals(),
)

onBeforeUnmount(() => {
  if (previewTimer) clearTimeout(previewTimer)
})
</script>

<template>
  <Teleport to="body">
    <div
      v-if="store.panelOpen"
      class="fixed inset-0 z-50 flex justify-end bg-black/40"
      data-test="filter-panel"
      @click.self="close"
    >
      <aside
        class="flex h-full w-full flex-col gap-4 overflow-y-auto bg-surface p-4 md:max-w-lg"
        aria-label="Фильтр анонсов"
      >
        <header class="flex items-center justify-between gap-2">
          <h2 class="text-lg font-medium text-text">{{ TITLE }}</h2>
          <button
            type="button"
            class="cursor-pointer rounded-xl border border-border bg-field px-3 py-1 text-sm text-text transition-colors hover:border-primary"
            data-test="filter-close"
            @click="close"
          >
            Закрыть
          </button>
        </header>

        <!-- Применённый шаблон: сменить, поправить, сохранить. -->
        <label class="flex flex-col gap-1">
          <span class="text-sm text-muted">Шаблон</span>
          <select
            :value="store.appliedId ?? ''"
            class="cursor-pointer rounded-xl border border-border bg-field px-3 py-2 text-base text-text transition-colors hover:border-primary focus:border-primary focus:outline-none"
            data-test="filter-template"
            @change="onTemplateChange"
          >
            <option value="">Без шаблона</option>
            <option v-for="filter in store.filters" :key="filter.id" :value="filter.id">
              {{ filter.name }}
            </option>
          </select>
        </label>

        <p v-if="store.dirty && appliedName" class="text-xs text-muted" data-test="filter-dirty">
          «{{ appliedName }}» изменён — сохрани шаблон или создай новый.
        </p>

        <label class="flex flex-col gap-1">
          <span class="text-sm text-muted">Название</span>
          <input
            v-model="store.name"
            type="text"
            maxlength="60"
            placeholder="Например, выходные без ночёвки"
            class="rounded-xl border border-border bg-field px-3 py-2 text-base text-text transition-colors hover:border-primary focus:border-primary focus:outline-none"
            data-test="filter-name"
          />
        </label>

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
                {{ previewLine(trip) }}
              </RouterLink>
            </li>
          </ul>

          <p
            v-else-if="!previewLoading"
            class="text-sm text-muted"
            data-test="filter-preview-empty"
          >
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
        <section class="flex flex-col gap-2">
          <span class="text-sm text-muted">Даты</span>

          <div class="flex flex-wrap gap-2">
            <button
              v-for="preset in TRIP_FILTER_DATE_PRESETS"
              :key="preset"
              type="button"
              class="cursor-pointer rounded-full border px-3 py-1 text-sm transition-colors"
              :class="
                store.values.dates.some((date) => date.kind === preset)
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
            <input
              v-model="rangeFrom"
              type="date"
              aria-label="Начало диапазона"
              class="rounded-xl border border-border bg-field px-2 py-1 text-sm text-text focus:border-primary focus:outline-none"
              data-test="filter-range-from"
            />
            <span class="text-sm text-muted">—</span>
            <input
              v-model="rangeTo"
              type="date"
              aria-label="Конец диапазона"
              class="rounded-xl border border-border bg-field px-2 py-1 text-sm text-text focus:border-primary focus:outline-none"
              data-test="filter-range-to"
            />
            <button
              type="button"
              class="cursor-pointer rounded-xl border border-border bg-field px-3 py-1 text-sm text-text transition-colors hover:border-primary"
              data-test="filter-range-add"
              @click="addRange"
            >
              Добавить диапазон
            </button>
          </div>
        </section>

        <!-- Готовность. -->
        <section class="flex flex-col gap-2">
          <span class="text-sm text-muted">Готовность</span>
          <div class="flex flex-wrap gap-3">
            <label
              v-for="status in TRIP_STATUSES"
              :key="status"
              class="flex cursor-pointer items-center gap-2 text-sm text-text"
            >
              <input
                type="checkbox"
                :checked="store.values.statuses.includes(status)"
                :data-test="`filter-status-${status}`"
                @change="toggleStatus(status)"
              />
              {{ TRIP_STATUS_LABELS[status] }}
            </label>
          </div>
        </section>

        <!-- Типы активности. -->
        <section class="flex flex-col gap-2">
          <span class="text-sm text-muted">Тип активности</span>
          <div v-if="types.length > 0" class="flex flex-wrap gap-2">
            <button
              v-for="type in types"
              :key="type.id"
              type="button"
              class="cursor-pointer rounded-full border px-3 py-1 text-sm transition-colors"
              :class="
                store.values.activityTypeIds.includes(type.id)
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
        </section>

        <!-- Цель: объект справочника, цель или упоминание в маршруте. -->
        <section class="flex flex-col gap-2">
          <span class="text-sm text-muted">Цель</span>
          <GeoObjectPicker label="Найти объект" @select="chooseGoal" />
          <p class="text-xs text-muted">
            Подходит и цель похода, и упоминание в маршруте.
          </p>

          <ul v-if="store.values.goalObjectIds.length > 0" class="flex flex-wrap gap-2">
            <li
              v-for="id in store.values.goalObjectIds"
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
        </section>

        <!-- Три булевых свойства: «любое / да / нет». -->
        <div class="grid gap-3 sm:grid-cols-2">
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

        <PersonPicker
          v-model="store.values.interestingUserIds"
          label="Интересные участники"
          hint="Поход показывается, если кто-то из них идёт."
          :people="store.people"
          @picked="store.rememberPeople([$event])"
        />

        <PersonPicker
          v-model="store.values.excludedUserIds"
          label="Участники, с которыми походы не рассматриваются"
          hint="Походы с ними скрываются; это сильнее «интересных»."
          :people="store.people"
          @picked="store.rememberPeople([$event])"
        />

        <label class="flex items-start gap-2 text-sm text-text">
          <input v-model="store.notify" type="checkbox" data-test="filter-notify" />
          <span>
            Уведомлять о походах по этому фильтру
            <span class="block text-xs text-muted">
              Появится позже: сейчас флаг только сохраняется в шаблоне.
            </span>
          </span>
        </label>

        <p v-if="store.error" class="text-sm text-red-600" data-test="filter-error">
          {{ store.error }}
        </p>
        <p v-else-if="message" class="text-sm text-primary" data-test="filter-message">
          {{ message }}
        </p>

        <footer class="mt-auto flex flex-col gap-2 border-t border-border pt-3">
          <div v-if="saveAsOpen" class="flex flex-wrap items-center gap-2">
            <input
              v-model="newName"
              type="text"
              maxlength="60"
              placeholder="Имя нового шаблона"
              class="min-w-0 flex-1 rounded-xl border border-border bg-field px-3 py-2 text-base text-text focus:border-primary focus:outline-none"
              data-test="filter-new-name"
            />
            <button
              type="button"
              class="cursor-pointer rounded-xl border border-primary bg-primary px-3 py-2 text-sm text-white disabled:opacity-60"
              :disabled="store.saving"
              data-test="filter-new-save"
              @click="confirmSaveAs"
            >
              Создать
            </button>
            <button
              type="button"
              class="cursor-pointer rounded-xl border border-border bg-field px-3 py-2 text-sm text-text"
              @click="saveAsOpen = false"
            >
              Отмена
            </button>
          </div>

          <div v-if="deleteConfirm" class="flex flex-wrap items-center gap-2">
            <span class="text-sm text-text">Удалить шаблон «{{ appliedName }}»?</span>
            <button
              type="button"
              class="cursor-pointer rounded-xl border border-border bg-field px-3 py-2 text-sm text-text"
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
              class="cursor-pointer rounded-xl border border-primary bg-primary px-3 py-2 text-sm text-white disabled:opacity-60"
              :disabled="store.saving || !store.dirty"
              data-test="filter-save"
              @click="onSave"
            >
              Сохранить
            </button>

            <button
              type="button"
              class="cursor-pointer rounded-xl border border-border bg-field px-3 py-2 text-sm text-text transition-colors hover:border-primary"
              data-test="filter-save-as"
              @click="openSaveAs"
            >
              Сохранить как новый
            </button>

            <button
              v-if="store.appliedId"
              type="button"
              class="cursor-pointer rounded-xl border border-border bg-field px-3 py-2 text-sm text-text transition-colors hover:border-primary"
              data-test="filter-delete"
              @click="deleteConfirm = true"
            >
              Удалить шаблон
            </button>

            <button
              v-if="hasValues"
              type="button"
              class="cursor-pointer rounded-xl border border-border bg-field px-3 py-2 text-sm text-text transition-colors hover:border-primary"
              data-test="filter-reset"
              @click="store.reset()"
            >
              Сбросить значения
            </button>
          </div>
        </footer>
      </aside>
    </div>
  </Teleport>
</template>

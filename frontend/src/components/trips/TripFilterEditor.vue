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
 * Фильтр «Анонсов», раскрытый на месте ленты (29.11.2026).
 *
 * Заказчик с живой проверки: «Содержимое фильтра не в правой колонке,
 * как модалка. При нажатии на кнопку содержимое фильтра заменяет основной
 * контент. Плашки с походами не отображаются ниже фильтра, быстрые
 * результаты поиска отображаются строчками в самом фильтре, а плашки
 * возвращаются после закрытия фильтра».
 *
 * Поэтому это **не панель поверх**, а режим страницы: пока редактор
 * открыт, плашек нет; предпросмотр — строки внутри; «Применить» и
 * «Закрыть» возвращают ленту.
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

const types = ref<TripTypeOption[]>([])
const goalNames = ref<Record<string, string>>({})
const message = ref<string | null>(null)

const rangeFrom = ref('')
const rangeTo = ref('')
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

function addRange(): void {
  if (!rangeFrom.value || !rangeTo.value) return

  store.draftValues.dates = [
    ...store.draftValues.dates,
    { kind: 'range', from: rangeFrom.value, to: rangeTo.value },
  ]
  rangeFrom.value = ''
  rangeTo.value = ''
}

function removeDate(key: string): void {
  store.draftValues.dates = store.draftValues.dates.filter((date) =>
    date.kind === 'range' ? `${date.from}..${date.to}` !== key : date.kind !== key,
  )
}

function toggleStatus(status: TripStatus): void {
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

  await resolveGoals()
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

function onApply(): void {
  message.value = null
  store.applyDraft()
}

function onClose(): void {
  message.value = null
  store.closeEditor()
}

async function onSave(): Promise<void> {
  message.value = null
  const saved = await store.save()

  if (saved) message.value = 'Фильтр сохранён'
}

async function confirmDelete(): Promise<void> {
  message.value = null
  const removed = await store.remove()

  if (removed) {
    deleteConfirm.value = false
    message.value = 'Фильтр удалён — значения остались'
  }
}

watch(
  () => store.editorOpen,
  (open) => {
    if (!open) return

    message.value = null
    deleteConfirm.value = false
    void ensureData()
    void loadPreview()
  },
  { immediate: true },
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

onBeforeUnmount(() => {
  if (previewTimer) clearTimeout(previewTimer)
})
</script>

<template>
  <section class="flex flex-col gap-4" data-test="filter-editor">
    <header class="flex flex-wrap items-center justify-between gap-2">
      <h2 class="text-lg font-medium text-text">Фильтр</h2>
      <button
        type="button"
        class="cursor-pointer rounded-xl border border-border bg-field px-3 py-1 text-sm text-text transition-colors hover:border-primary"
        data-test="filter-close"
        @click="onClose"
      >
        Закрыть
      </button>
    </header>

    <label class="flex flex-col gap-1">
      <span class="text-sm text-muted">Название фильтра</span>
      <input
        v-model="store.draftName"
        type="text"
        maxlength="60"
        placeholder="Например, выходные без ночёвки"
        class="rounded-xl border border-border bg-field px-3 py-2 text-base text-text transition-colors hover:border-primary focus:border-primary focus:outline-none"
        data-test="filter-name"
      />
      <span class="text-xs text-muted">
        Совпадёт с именем существующего — «Сохранить» обновит его; другое имя
        создаст новый.
      </span>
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
    <section class="flex flex-col gap-2">
      <span class="text-sm text-muted">Даты</span>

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
            :checked="store.draftValues.statuses.includes(status)"
            :data-test="`filter-status-${status}`"
            @change="toggleStatus(status)"
          />
          {{ TRIP_STATUS_LABELS[status] }}
        </label>
      </div>
    </section>

    <section class="flex flex-col gap-2">
      <span class="text-sm text-muted">Тип активности</span>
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
    </section>

    <section class="flex flex-col gap-2">
      <span class="text-sm text-muted">Цель</span>
      <GeoObjectPicker label="Найти объект" @select="chooseGoal" />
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
    </section>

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
      v-model="store.draftValues.interestingUserIds"
      label="Интересные участники"
      hint="Поход показывается, если кто-то из них идёт."
      :people="store.people"
      @picked="store.rememberPeople([$event])"
    />

    <PersonPicker
      v-model="store.draftValues.excludedUserIds"
      label="Участники, с которыми походы не рассматриваются"
      hint="Походы с ними скрываются; это сильнее «интересных»."
      :people="store.people"
      @picked="store.rememberPeople([$event])"
    />

    <label class="flex items-start gap-2 text-sm text-text">
      <input v-model="store.draftNotify" type="checkbox" data-test="filter-notify" />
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

    <footer class="flex flex-col gap-2 border-t border-border pt-3">
      <div v-if="deleteConfirm" class="flex flex-wrap items-center gap-2">
        <span class="text-sm text-text">Удалить сохранённый фильтр?</span>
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

        <button
          v-if="store.draftBaseId"
          type="button"
          class="cursor-pointer rounded-xl border border-border bg-field px-3 py-2 text-sm text-text transition-colors hover:border-primary"
          data-test="filter-delete"
          @click="deleteConfirm = true"
        >
          Удалить фильтр
        </button>

        <button
          v-if="store.hasDraftValues"
          type="button"
          class="cursor-pointer rounded-xl border border-border bg-field px-3 py-2 text-sm text-text transition-colors hover:border-primary"
          data-test="filter-reset"
          @click="store.resetDraft()"
        >
          Сбросить значения
        </button>
      </div>
    </footer>
  </section>
</template>

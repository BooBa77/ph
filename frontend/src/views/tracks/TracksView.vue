<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'

import {
  approveGeoObjectTrack,
  createGeoObjectTrack,
  downloadGeoGpx,
  getGeoObject,
  listGeoObjects,
  listGeoTypes,
  rejectGeoObjectTrack,
  updateGeoObjectTrack,
  type GeoTrackPayload,
} from '@/api/geo'
import GeoMap from '@/components/tracks/GeoMap.vue'
import { useAuthStore } from '@/stores/auth'
import type {
  GeoBbox,
  GeoFeature,
  GeoPhotoItem,
  GeoType,
} from '@/types/geo'

/**
 * «Треки и маршруты» — демостенд и приёмка треков (15.12.2026).
 *
 * Страница под `requiresAuth`: карта Leaflet с объектами текущего bbox,
 * фильтр по типам, карточка по клику (у точки — фото) и экспорт видимых
 * объектов одним GPX. Исследователь (группа `researchers`) добавляет треки
 * и правит их до утверждения; картограф (группа `cartographers`) утверждает
 * назначенный ему трек или снимает с публикации любой трек.
 *
 * **Данные — только по видимому окну.** Карта сообщает bbox при старте и
 * после каждого pan/zoom; страница перечитывает GeoJSON. Устаревшие ответы
 * отбрасываются номером запроса.
 *
 * **Экспорт — с учётом фильтров и всего окна**, даже если на карте что-то
 * не поместилось глазами. Число объектов показано рядом с кнопкой.
 */
const EXPORT_LIMIT = 500

const auth = useAuthStore()
const route = useRoute()

const types = ref<GeoType[]>([])
const selectedTypes = ref<string[]>([])
const typesLoaded = ref(false)
const features = ref<GeoFeature[]>([])
const selectedFeature = ref<GeoFeature | null>(null)
const focusFeature = ref<GeoFeature | null>(null)
const loading = ref(false)
const loadError = ref<string | null>(null)
const exporting = ref(false)
const exportError = ref<string | null>(null)
const actionError = ref<string | null>(null)
const actionBusy = ref(false)

/** Форма добавления/правки трека исследователя. */
const formOpen = ref(false)
const formMode = ref<'create' | 'edit'>('create')
const editingId = ref<string | null>(null)
const formName = ref('')
const formTypeCode = ref('')
const formDescription = ref('')
const formSource = ref<'file' | 'link'>('file')
const formLink = ref('')
const formFile = ref<File | null>(null)
const formPhotos = ref<File[]>([])
const existingPhotos = ref<GeoPhotoItem[]>([])
const removePhotoIds = ref<string[]>([])
const formError = ref<string | null>(null)
const formBusy = ref(false)

let currentBbox: GeoBbox | null = null
let requestSeq = 0

const groups = computed(() => auth.user?.groups ?? [])
const isResearcher = computed(() => groups.value.includes('researchers'))
const isCartographer = computed(() => groups.value.includes('cartographers'))
const lineTypes = computed(() =>
  types.value.filter((type) => type.geometryKind === 'line'),
)
const hasSelectedTypes = computed(() => selectedTypes.value.length > 0)
const tooMany = computed(() => features.value.length > EXPORT_LIMIT)

const canEditSelected = computed(() => {
  const feature = selectedFeature.value
  if (!feature || !isResearcher.value) return false
  if (feature.geometry.type === 'Point') return false
  const review = feature.properties.review
  return (
    review !== null &&
    review.approvedAt === null &&
    feature.properties.author.id === auth.user?.id
  )
})

const canApproveSelected = computed(() => {
  const feature = selectedFeature.value
  if (!feature || !isCartographer.value) return false
  const review = feature.properties.review
  if (review === null || review.approvedAt !== null) return false
  return review.assignees.some((assignee) => assignee.id === auth.user?.id)
})

const canRejectSelected = computed(() => {
  const feature = selectedFeature.value
  if (!feature || !isCartographer.value) return false
  return feature.geometry.type !== 'Point'
})

function formatDate(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return date.toLocaleDateString('ru-RU', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  })
}

/** Перечитать объекты текущего окна с учётом выбранных типов. */
async function loadObjects(): Promise<void> {
  if (!typesLoaded.value || !currentBbox) return

  const bbox = currentBbox
  const codes = [...selectedTypes.value]
  const seq = ++requestSeq

  if (codes.length === 0) {
    features.value = []
    loadError.value = null
    loading.value = false
    return
  }

  loading.value = true
  loadError.value = null

  try {
    const result = await listGeoObjects(bbox, codes)
    if (seq !== requestSeq) return

    features.value = result.features
  } catch (error) {
    if (seq !== requestSeq) return

    features.value = []
    loadError.value =
      error instanceof Error ? error.message : 'Не удалось загрузить объекты'
  } finally {
    if (seq === requestSeq) loading.value = false
  }
}

function onBboxChange(bbox: GeoBbox): void {
  currentBbox = bbox
  void loadObjects()
}

function onSelect(feature: GeoFeature): void {
  selectedFeature.value = feature
  focusFeature.value = null
  actionError.value = null
}

async function loadTypes(): Promise<void> {
  try {
    const list = await listGeoTypes()
    types.value = list
    selectedTypes.value = list.map((type) => type.code)
    typesLoaded.value = true
    if (list.length === 0) await loadObjects()
  } catch (error) {
    loadError.value =
      error instanceof Error
        ? error.message
        : 'Не удалось загрузить типы объектов'
  }
}

async function openFeatureById(id: string): Promise<void> {
  if (!/^\d{1,18}$/.test(id)) return
  try {
    const feature = await getGeoObject(id)
    selectedFeature.value = feature
    focusFeature.value = feature
    actionError.value = null
  } catch {
    // Ссылка из уведомления могла устареть: трек уже снят.
  }
}

onMounted(async () => {
  await loadTypes()
  const queryObject = route.query.object
  if (typeof queryObject === 'string') await openFeatureById(queryObject)
})

watch(
  () => selectedTypes.value.join(','),
  () => {
    if (typesLoaded.value) void loadObjects()
  },
)

watch(
  () => route.query.object,
  (value) => {
    if (typeof value === 'string') void openFeatureById(value)
  },
)

async function exportGpx(): Promise<void> {
  if (
    !currentBbox ||
    selectedTypes.value.length === 0 ||
    tooMany.value ||
    exporting.value
  ) {
    return
  }

  exporting.value = true
  exportError.value = null

  try {
    const blob = await downloadGeoGpx(currentBbox, [...selectedTypes.value])
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = 'peakhunter-geo-objects.gpx'
    document.body.appendChild(link)
    link.click()
    link.remove()
    window.setTimeout(() => URL.revokeObjectURL(url), 0)
  } catch (error) {
    exportError.value =
      error instanceof Error ? error.message : 'Не удалось скачать GPX'
  } finally {
    exporting.value = false
  }
}

function resetForm(): void {
  formName.value = ''
  formTypeCode.value = lineTypes.value[0]?.code ?? ''
  formDescription.value = ''
  formSource.value = 'file'
  formLink.value = ''
  formFile.value = null
  formPhotos.value = []
  existingPhotos.value = []
  removePhotoIds.value = []
  formError.value = null
}

function openCreateForm(): void {
  formMode.value = 'create'
  editingId.value = null
  resetForm()
  formOpen.value = true
}

function openEditForm(feature: GeoFeature): void {
  formMode.value = 'edit'
  editingId.value = feature.id
  resetForm()
  formName.value = feature.properties.name
  formTypeCode.value = feature.properties.type.code
  formDescription.value = feature.properties.description ?? ''
  existingPhotos.value = [...feature.properties.photoItems]
  formOpen.value = true
}

function closeForm(): void {
  formOpen.value = false
  formError.value = null
}

function onFormFile(event: Event): void {
  const input = event.target as HTMLInputElement
  formFile.value = input.files?.[0] ?? null
}

function onFormPhotos(event: Event): void {
  const input = event.target as HTMLInputElement
  formPhotos.value = input.files ? [...input.files] : []
}

function toggleRemovePhoto(id: string): void {
  if (removePhotoIds.value.includes(id)) {
    removePhotoIds.value = removePhotoIds.value.filter((item) => item !== id)
  } else {
    removePhotoIds.value.push(id)
  }
}

async function submitForm(): Promise<void> {
  if (formBusy.value) return
  formError.value = null

  if (formName.value.trim() === '') {
    formError.value = 'Укажите название трека'
    return
  }
  if (formTypeCode.value === '') {
    formError.value = 'Выберите тип трека'
    return
  }
  if (formMode.value === 'create') {
    if (formSource.value === 'file' && !formFile.value) {
      formError.value = 'Выберите GPX-файл'
      return
    }
    if (formSource.value === 'link' && formLink.value.trim() === '') {
      formError.value = 'Вставьте ссылку nakarte'
      return
    }
  }

  const payload: GeoTrackPayload = {
    name: formName.value,
    typeCode: formTypeCode.value,
    description: formDescription.value,
  }
  if (formFile.value) payload.file = formFile.value
  if (formSource.value === 'link' && formLink.value.trim() !== '') {
    payload.nakarteUrl = formLink.value
  }
  if (formPhotos.value.length > 0) payload.photos = [...formPhotos.value]
  if (removePhotoIds.value.length > 0) {
    payload.removePhotoIds = [...removePhotoIds.value]
  }

  formBusy.value = true
  try {
    const saved =
      formMode.value === 'create'
        ? await createGeoObjectTrack(payload)
        : await updateGeoObjectTrack(editingId.value!, payload)
    formOpen.value = false
    selectedFeature.value = saved
    focusFeature.value = saved
    await loadObjects()
  } catch (error) {
    formError.value =
      error instanceof Error ? error.message : 'Не удалось сохранить трек'
  } finally {
    formBusy.value = false
  }
}

async function approveSelected(): Promise<void> {
  const feature = selectedFeature.value
  if (!feature || !canApproveSelected.value || actionBusy.value) return

  actionBusy.value = true
  actionError.value = null
  try {
    const updated = await approveGeoObjectTrack(feature.id)
    selectedFeature.value = updated
    await loadObjects()
  } catch (error) {
    actionError.value =
      error instanceof Error ? error.message : 'Не удалось утвердить трек'
  } finally {
    actionBusy.value = false
  }
}

async function rejectSelected(): Promise<void> {
  const feature = selectedFeature.value
  if (!feature || !canRejectSelected.value || actionBusy.value) return

  actionBusy.value = true
  actionError.value = null
  try {
    await rejectGeoObjectTrack(feature.id)
    selectedFeature.value = null
    if (focusFeature.value?.id === feature.id) focusFeature.value = null
    await loadObjects()
  } catch (error) {
    actionError.value =
      error instanceof Error ? error.message : 'Не удалось снять трек'
  } finally {
    actionBusy.value = false
  }
}

function reviewStatus(feature: GeoFeature): string {
  const review = feature.properties.review
  if (review === null) return ''
  if (review.approvedAt !== null) {
    return `Утверждён картографом${review.approvedBy ? `: ${review.approvedBy.displayName}` : ''}`
  }
  return 'На проверке у картографов'
}
</script>

<template>
  <main class="flex flex-col gap-4" data-test="tracks-page">
    <div class="flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 class="text-2xl font-bold text-text">Треки и маршруты</h1>
        <p class="mt-1 max-w-2xl text-sm text-muted">
          Карта гео-объектов в районе Байкала: точки и линии, карточка и экспорт
          GPX. Исследователь добавляет треки, картографы их проверяют.
        </p>
      </div>

      <div class="flex flex-wrap items-center gap-2">
        <span class="text-sm text-muted" data-test="geo-count">
          Объектов в видимой области: {{ features.length }}
        </span>
        <button
          v-if="isResearcher"
          type="button"
          class="rounded-xl border border-primary px-3 py-2 text-sm font-semibold text-primary transition-colors hover:bg-primary/5"
          data-test="geo-add"
          @click="openCreateForm"
        >
          Добавить трек
        </button>
        <button
          type="button"
          class="rounded-xl bg-primary px-3 py-2 text-sm font-semibold text-white transition-opacity disabled:cursor-not-allowed disabled:opacity-50"
          data-test="geo-export"
          :disabled="exporting || tooMany || !hasSelectedTypes"
          @click="exportGpx"
        >
          {{ exporting ? 'Готовлю GPX…' : 'Скачать GPX' }}
        </button>
      </div>
    </div>

    <fieldset
      v-if="types.length > 0"
      class="flex flex-wrap items-center gap-2 rounded-2xl border border-border bg-surface p-3"
      data-test="geo-types"
    >
      <legend class="sr-only">Типы объектов</legend>
      <label
        v-for="type in types"
        :key="type.code"
        class="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-border px-2.5 py-1 text-sm text-text"
      >
        <input
          v-model="selectedTypes"
          type="checkbox"
          :value="type.code"
          class="accent-primary"
          data-test="geo-type"
        />
        <span
          class="inline-block h-2.5 w-2.5 rounded-full"
          :style="{ backgroundColor: type.color }"
        />
        <span>{{ type.name }}</span>
      </label>
    </fieldset>

    <section
      v-if="formOpen"
      class="flex flex-col gap-3 rounded-2xl border border-border bg-surface p-4"
      data-test="geo-track-form"
    >
      <h2 class="text-lg font-semibold text-text">
        {{ formMode === 'create' ? 'Новый трек' : 'Правка трека' }}
      </h2>

      <div class="grid gap-3 md:grid-cols-2">
        <label class="flex flex-col gap-1 text-sm text-muted">
          Название
          <input
            v-model="formName"
            type="text"
            maxlength="200"
            class="rounded-xl border border-border bg-field px-3 py-2 text-base text-text outline-none focus:border-primary"
            data-test="geo-form-name"
          />
        </label>

        <label class="flex flex-col gap-1 text-sm text-muted">
          Тип трека
          <select
            v-model="formTypeCode"
            class="rounded-xl border border-border bg-field px-3 py-2 text-base text-text outline-none focus:border-primary"
            data-test="geo-form-type"
          >
            <option
              v-for="type in lineTypes"
              :key="type.code"
              :value="type.code"
            >
              {{ type.name }}
            </option>
          </select>
        </label>
      </div>

      <label class="flex flex-col gap-1 text-sm text-muted">
        Описание
        <textarea
          v-model="formDescription"
          rows="3"
          maxlength="5000"
          class="rounded-xl border border-border bg-field px-3 py-2 text-base text-text outline-none focus:border-primary"
          data-test="geo-form-description"
        />
      </label>

      <fieldset class="flex flex-col gap-2 text-sm text-text">
        <legend class="text-muted">
          {{
            formMode === 'create'
              ? 'Источник трека'
              : 'Заменить геометрию (необязательно)'
          }}
        </legend>
        <div class="flex flex-wrap gap-4">
          <label class="inline-flex items-center gap-1.5">
            <input
              v-model="formSource"
              type="radio"
              value="file"
              data-test="geo-form-source-file"
            />
            GPX-файл
          </label>
          <label class="inline-flex items-center gap-1.5">
            <input
              v-model="formSource"
              type="radio"
              value="link"
              data-test="geo-form-source-link"
            />
            Ссылка nakarte
          </label>
        </div>

        <input
          v-if="formSource === 'file'"
          type="file"
          accept=".gpx,application/gpx+xml"
          class="text-sm text-text"
          data-test="geo-form-file"
          @change="onFormFile"
        />
        <input
          v-else
          v-model="formLink"
          type="url"
          placeholder="https://nakarte.me/#m=…&nktl=…"
          class="rounded-xl border border-border bg-field px-3 py-2 text-base text-text outline-none focus:border-primary"
          data-test="geo-form-link"
        />
        <span v-if="formFile" class="text-xs text-muted">
          Файл: {{ formFile.name }}
        </span>
      </fieldset>

      <div class="flex flex-col gap-2 text-sm">
        <span class="text-muted">Фото</span>
        <div
          v-if="existingPhotos.length > 0"
          class="flex flex-wrap gap-2"
          data-test="geo-form-existing-photos"
        >
          <label
            v-for="photo in existingPhotos"
            :key="photo.id"
            class="inline-flex items-center gap-1.5 rounded-lg border border-border px-2 py-1 text-xs"
          >
            <input
              type="checkbox"
              :checked="removePhotoIds.includes(photo.id)"
              :data-test="`geo-form-remove-photo-${photo.id}`"
              @change="toggleRemovePhoto(photo.id)"
            />
            Убрать
          </label>
        </div>
        <input
          type="file"
          accept="image/jpeg,image/png,image/webp"
          multiple
          class="text-sm text-text"
          data-test="geo-form-photos"
          @change="onFormPhotos"
        />
        <span v-if="formPhotos.length > 0" class="text-xs text-muted">
          Новых фото: {{ formPhotos.length }}
        </span>
      </div>

      <p
        v-if="formError"
        class="text-sm text-danger"
        data-test="geo-form-error"
      >
        {{ formError }}
      </p>

      <div class="flex flex-wrap gap-2">
        <button
          type="button"
          class="rounded-xl bg-primary px-3 py-2 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50"
          data-test="geo-form-submit"
          :disabled="formBusy"
          @click="submitForm"
        >
          {{
            formBusy
              ? 'Сохраняю…'
              : formMode === 'create'
                ? 'Опубликовать'
                : 'Сохранить'
          }}
        </button>
        <button
          type="button"
          class="rounded-xl border border-border px-3 py-2 text-sm text-text"
          data-test="geo-form-cancel"
          @click="closeForm"
        >
          Отмена
        </button>
      </div>
    </section>

    <p
      v-if="loadError"
      class="rounded-xl border border-danger/40 bg-danger/10 p-3 text-sm text-danger"
      data-test="geo-error"
    >
      {{ loadError }}
    </p>

    <p
      v-if="exportError"
      class="rounded-xl border border-danger/40 bg-danger/10 p-3 text-sm text-danger"
      data-test="geo-export-error"
    >
      {{ exportError }}
    </p>

    <p
      v-if="actionError"
      class="rounded-xl border border-danger/40 bg-danger/10 p-3 text-sm text-danger"
      data-test="geo-action-error"
    >
      {{ actionError }}
    </p>

    <p
      v-if="tooMany"
      class="rounded-xl border border-amber-400/60 bg-amber-50 p-3 text-sm text-amber-900"
      data-test="geo-export-warning"
    >
      В видимой области {{ features.length }} объектов — больше предела
      {{ EXPORT_LIMIT }} для одного GPX. Приблизьте карту или снимите часть
      фильтров.
    </p>

    <div class="grid gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
      <div class="relative min-w-0">
        <GeoMap
          :features="features"
          :focus="focusFeature"
          @bbox-change="onBboxChange"
          @select="onSelect"
        />
        <p
          v-if="loading"
          class="absolute left-3 top-3 z-[1000] rounded-lg bg-surface/90 px-2 py-1 text-xs text-muted shadow"
          data-test="geo-loading"
        >
          Загружаю объекты…
        </p>
      </div>

      <aside
        v-if="selectedFeature"
        class="h-fit rounded-2xl border border-border bg-surface p-4"
        data-test="geo-card"
      >
        <div class="flex items-start justify-between gap-2">
          <h2 class="text-lg font-semibold text-text" data-test="geo-card-name">
            {{ selectedFeature.properties.name }}
          </h2>
          <button
            type="button"
            class="shrink-0 rounded-lg px-2 py-0.5 text-lg text-muted hover:text-text"
            aria-label="Закрыть карточку"
            data-test="geo-card-close"
            @click="selectedFeature = null"
          >
            ×
          </button>
        </div>

        <dl class="mt-3 space-y-1 text-sm">
          <div class="flex gap-2">
            <dt class="text-muted">Тип:</dt>
            <dd class="text-text" data-test="geo-card-type">
              {{ selectedFeature.properties.type.name }}
            </dd>
          </div>
          <div class="flex gap-2">
            <dt class="text-muted">Автор:</dt>
            <dd class="text-text" data-test="geo-card-author">
              {{ selectedFeature.properties.author.displayName }}
            </dd>
          </div>
          <div class="flex gap-2">
            <dt class="text-muted">Дата:</dt>
            <dd class="text-text" data-test="geo-card-date">
              {{ formatDate(selectedFeature.properties.createdAt) }}
            </dd>
          </div>
        </dl>

        <p
          v-if="selectedFeature.properties.description"
          class="mt-3 whitespace-pre-line text-sm text-text"
          data-test="geo-card-description"
        >
          {{ selectedFeature.properties.description }}
        </p>
        <p
          v-else
          class="mt-3 text-sm text-muted"
          data-test="geo-card-no-description"
        >
          Описания нет.
        </p>

        <div
          v-if="selectedFeature.properties.review"
          class="mt-3 rounded-xl border border-border bg-bg p-2 text-xs text-muted"
          data-test="geo-card-review"
        >
          <p class="font-medium text-text">
            {{ reviewStatus(selectedFeature) }}
          </p>
          <p
            v-if="
              selectedFeature.properties.review.approvedAt === null &&
              selectedFeature.properties.review.assignees.length > 0
            "
            class="mt-1"
            data-test="geo-card-reviewers"
          >
            Проверяют:
            {{
              selectedFeature.properties.review.assignees
                .map((assignee) => assignee.displayName)
                .join(', ')
            }}
          </p>
          <p
            v-if="selectedFeature.properties.review.dueAt"
            class="mt-1"
            data-test="geo-card-review-due"
          >
            Срок проверки: {{ formatDate(selectedFeature.properties.review.dueAt) }}
          </p>
        </div>

        <div
          v-if="canEditSelected || canApproveSelected || canRejectSelected"
          class="mt-3 flex flex-wrap gap-2"
          data-test="geo-card-actions"
        >
          <button
            v-if="canEditSelected"
            type="button"
            class="rounded-xl border border-border px-3 py-1.5 text-sm text-text"
            data-test="geo-edit"
            @click="openEditForm(selectedFeature)"
          >
            Редактировать
          </button>
          <button
            v-if="canApproveSelected"
            type="button"
            class="rounded-xl bg-primary px-3 py-1.5 text-sm font-medium text-white disabled:opacity-50"
            data-test="geo-approve"
            :disabled="actionBusy"
            @click="approveSelected"
          >
            Утвердить
          </button>
          <button
            v-if="canRejectSelected"
            type="button"
            class="rounded-xl border border-danger px-3 py-1.5 text-sm text-danger disabled:opacity-50"
            data-test="geo-reject"
            :disabled="actionBusy"
            @click="rejectSelected"
          >
            Снять с публикации
          </button>
        </div>

        <div
          v-if="selectedFeature.properties.photos.length > 0"
          class="mt-3 flex flex-col gap-2"
          data-test="geo-card-photos"
        >
          <img
            v-for="(photo, index) in selectedFeature.properties.photos"
            :key="photo"
            :src="photo"
            :alt="`Фото: ${selectedFeature.properties.name} — ${index + 1}`"
            class="w-full rounded-lg border border-border object-cover"
          />
        </div>
      </aside>
    </div>

    <p
      v-if="!selectedFeature && !loading && features.length === 0 && typesLoaded"
      class="text-sm text-muted"
      data-test="geo-empty"
    >
      {{
        hasSelectedTypes
          ? 'В видимой области объектов нет.'
          : 'Выберите хотя бы один тип объектов.'
      }}
    </p>
  </main>
</template>

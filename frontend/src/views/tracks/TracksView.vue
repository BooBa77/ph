<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'

import { downloadGeoGpx, listGeoObjects, listGeoTypes } from '@/api/geo'
import GeoMap from '@/components/tracks/GeoMap.vue'
import type { GeoBbox, GeoFeature, GeoType } from '@/types/geo'

/**
 * «Треки и маршруты» — демостенд гео-объектов (15.12.2026).
 *
 * Страница под `requiresAuth`: карта Leaflet с объектами текущего bbox,
 * фильтр по типам, карточка по клику (у точки — фото) и экспорт видимых
 * объектов одним GPX. Редактирования и рисования на этом шаге нет.
 *
 * **Данные — только по видимому окну.** Карта сообщает bbox при старте и
 * после каждого pan/zoom; страница перечитывает GeoJSON. Устаревшие ответы
 * отбрасываются номером запроса: при быстром перетаскивании карты старый
 * ответ не должен перетереть новый.
 *
 * **Экспорт — с учётом фильтров и всего окна**, даже если на карте что-то
 * не поместилось глазами. Число объектов показано рядом с кнопкой. Если их
 * больше предела бэкенда (500), кнопка блокируется и показывается
 * предупреждение с просьбой сузить окно — сервер тоже ответит 413.
 */
const EXPORT_LIMIT = 500

const types = ref<GeoType[]>([])
const selectedTypes = ref<string[]>([])
const typesLoaded = ref(false)
const features = ref<GeoFeature[]>([])
const selectedFeature = ref<GeoFeature | null>(null)
const loading = ref(false)
const loadError = ref<string | null>(null)
const exporting = ref(false)
const exportError = ref<string | null>(null)

/** Текущее окно карты: приходит от GeoMap, живёт вне реактивности. */
let currentBbox: GeoBbox | null = null
/** Номер последнего запроса: старые ответы не перетирают новые. */
let requestSeq = 0

const hasSelectedTypes = computed(() => selectedTypes.value.length > 0)
const tooMany = computed(() => features.value.length > EXPORT_LIMIT)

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
    selectedFeature.value = null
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
    if (
      selectedFeature.value &&
      !result.features.some((feature) => feature.id === selectedFeature.value?.id)
    ) {
      selectedFeature.value = null
    }
  } catch (error) {
    if (seq !== requestSeq) return

    features.value = []
    selectedFeature.value = null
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
}

async function loadTypes(): Promise<void> {
  try {
    const list = await listGeoTypes()
    types.value = list
    selectedTypes.value = list.map((type) => type.code)
    typesLoaded.value = true
    // Первый запрос запустит наблюдатель за selectedTypes: он же
    // перечитывает объекты при каждой смене фильтра.
    if (list.length === 0) await loadObjects()
  } catch (error) {
    loadError.value =
      error instanceof Error
        ? error.message
        : 'Не удалось загрузить типы объектов'
  }
}

onMounted(() => {
  void loadTypes()
})

// Чекбокс типа меняет массив на месте, поэтому следим за строкой кодов.
watch(
  () => selectedTypes.value.join(','),
  () => {
    if (typesLoaded.value) void loadObjects()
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
</script>

<template>
  <main class="flex flex-col gap-4" data-test="tracks-page">
    <div class="flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 class="text-2xl font-bold text-text">Треки и маршруты</h1>
        <p class="mt-1 max-w-2xl text-sm text-muted">
          Демостенд гео-объектов: точки и линии в районе Байкала. Пока без
          добавления и редактирования — только карта, карточка и экспорт GPX.
        </p>
      </div>

      <div class="flex flex-wrap items-center gap-2">
        <span class="text-sm text-muted" data-test="geo-count">
          Объектов в видимой области: {{ features.length }}
        </span>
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
          v-if="
            selectedFeature.geometry.type === 'Point' &&
            selectedFeature.properties.photos.length > 0
          "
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

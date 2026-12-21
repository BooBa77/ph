<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'

import { ApiError } from '@/api/errors'
import { listObjectsByIds } from '@/api/objects'
import {
  createRouteTrack,
  createRouteTrackFromGpx,
  deleteRouteTrack,
  downloadRouteTrackGpx,
  getRouteTracks,
  updateRouteTrack,
} from '@/api/routes'
import GeoObjectPicker from '@/components/ui/GeoObjectPicker.vue'
import UserAvatar from '@/components/ui/UserAvatar.vue'
import {
  ROUTE_TRACK_NAME_MAX,
  type RouteTrackDto,
  type RouteTrackPatch,
  type RouteTracksDto,
} from '@/types/routes'
import {
  TRACK_MOVEMENT_LABELS,
  TRACK_MOVEMENT_OPTIONS,
  type TrackMovementType,
} from '@/types/tracks'
import type { GeoObject } from '@/types/trips'
import {
  extractObjectIds,
  markdownToHtml,
  objectToken,
  type MentionLinks,
  type MentionNames,
} from '@/utils/markdown'
import { formatTripDate } from '@/utils/tripDisplay'

/**
 * GPS-треки маршрута (21.12.2026).
 *
 * Механика та же, что у треков похода: ссылка nakarte или файл
 * GPX/KML/KMZ, карта nakarte по всей геометрии и несколько треков. Права
 * приходят с сервера: добавлять, править и удалять может только автор
 * маршрута, смотреть и скачивать — все зарегистрированные.
 */
const props = defineProps<{ routeId: string; refreshToken?: number }>()

const emit = defineEmits<{ (event: 'changed'): void }>()

const data = ref<RouteTracksDto | null>(null)
const isLoading = ref(false)
const error = ref<string | null>(null)
const actionError = ref<string | null>(null)

const tracks = computed(() => data.value?.tracks ?? [])

/** Имена и адреса объектов: токены `[[object:N]]` должны стать ссылками. */
const names = ref<MentionNames>({})
const links = ref<MentionLinks>({})

const name = ref('')
const url = ref('')
const source = ref<'file' | 'link'>('file')
const gpxInput = ref<HTMLInputElement | null>(null)
const gpxFile = ref<File | null>(null)
const addMovement = ref<TrackMovementType | ''>('')
const addObjects = ref<string[]>([])
const isSaving = ref(false)

const editingId = ref<string | null>(null)
const draftName = ref('')
const draftMovement = ref<TrackMovementType | ''>('')
const draftObjects = ref<string[]>([])
const isTrackSaving = ref(false)
const confirmingDeleteId = ref<string | null>(null)

const sourceChosen = computed(() =>
  source.value === 'file' ? gpxFile.value !== null : url.value.trim().length > 0,
)

const canSubmit = computed(
  () => name.value.trim().length > 0 && sourceChosen.value && !isSaving.value,
)

async function load(): Promise<void> {
  isLoading.value = true
  error.value = null

  try {
    data.value = await getRouteTracks(props.routeId)
    await resolveObjects()
  } catch (problem) {
    error.value =
      problem instanceof ApiError
        ? problem.message
        : 'Не удалось загрузить треки. Попробуй ещё раз.'
  } finally {
    isLoading.value = false
  }
}

/**
 * Подтянуть объекты из описаний существующих треков.
 *
 * Если справочник не ответил, секция остаётся читаемой: вместо имени
 * покажется токен, но список, карта и скачивание не пропадут.
 */
async function resolveObjects(): Promise<void> {
  const ids = extractObjectIds(
    tracks.value.map((track) => track.description ?? '').join('\n'),
  )
  if (ids.length === 0) return

  try {
    const objects = await listObjectsByIds(ids)
    names.value = {
      ...names.value,
      ...Object.fromEntries(
        objects.map((object) => [objectToken(object.id), object.name]),
      ),
    }
    links.value = {
      ...links.value,
      ...Object.fromEntries(
        objects
          .filter((object) => object.url)
          .map((object) => [objectToken(object.id), object.url as string]),
      ),
    }
  } catch {
    // См. комментарий выше: без имён объектов секция всё равно работает.
  }
}

function objectLabel(id: string): string {
  return names.value[objectToken(id)] ?? `объект ${id}`
}

function rememberObject(object: GeoObject): void {
  names.value = { ...names.value, [objectToken(object.id)]: object.name }
  if (object.url) {
    links.value = { ...links.value, [objectToken(object.id)]: object.url }
  }
}

function addFormObject(object: GeoObject): void {
  if (addObjects.value.includes(object.id)) return
  addObjects.value = [...addObjects.value, object.id]
  rememberObject(object)
}

function removeFormObject(id: string): void {
  addObjects.value = addObjects.value.filter((item) => item !== id)
}

function addDraftObject(object: GeoObject): void {
  if (draftObjects.value.includes(object.id)) return
  draftObjects.value = [...draftObjects.value, object.id]
  rememberObject(object)
}

function removeDraftObject(id: string): void {
  draftObjects.value = draftObjects.value.filter((item) => item !== id)
}

function pickGpx(): void {
  actionError.value = null
  gpxInput.value?.click()
}

function onGpxPicked(event: Event): void {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return

  actionError.value = null
  source.value = 'file'
  gpxFile.value = file
  url.value = ''
}

function clearGpx(): void {
  gpxFile.value = null
}

watch(source, (value) => {
  if (value === 'file') url.value = ''
  else gpxFile.value = null
})

function resetForm(): void {
  name.value = ''
  url.value = ''
  gpxFile.value = null
  source.value = 'file'
  addMovement.value = ''
  addObjects.value = []
}

async function addTrack(): Promise<void> {
  if (!canSubmit.value) return

  actionError.value = null
  isSaving.value = true

  const trackName = name.value.trim()
  const movement = addMovement.value === '' ? undefined : addMovement.value
  const knownIds = new Set(tracks.value.map((track) => track.id))

  try {
    const created =
      source.value === 'file' && gpxFile.value
        ? await createRouteTrackFromGpx(
            props.routeId,
            trackName,
            gpxFile.value,
            movement,
          )
        : await createRouteTrack(props.routeId, {
            name: trackName,
            nakarteUrl: url.value.trim(),
            movementType: movement,
          })

    data.value = created

    // Объекты добавляются вторым запросом: ручка создания ссылки/файла
    // описание не принимает. Новый трек ищем по id, а не по имени.
    const added = created.tracks.find((track) => !knownIds.has(track.id))
    if (added && addObjects.value.length > 0) {
      data.value = await updateRouteTrack(props.routeId, added.id, {
        description: addObjects.value.map(objectToken).join(' '),
      })
    }

    resetForm()
    await resolveObjects()
    emit('changed')
  } catch (problem) {
    actionError.value =
      problem instanceof ApiError
        ? problem.message
        : 'Не удалось добавить трек. Попробуй ещё раз.'
  } finally {
    isSaving.value = false
  }
}

function movementLabel(track: RouteTrackDto): string | null {
  return track.movementType === null
    ? null
    : TRACK_MOVEMENT_LABELS[track.movementType]
}

function descriptionHtml(track: RouteTrackDto): string {
  return markdownToHtml(track.description ?? '', names.value, links.value)
}

async function downloadTrack(track: RouteTrackDto): Promise<void> {
  actionError.value = null

  try {
    const blob = await downloadRouteTrackGpx(props.routeId, track.id)
    const href = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = href
    link.download = `${track.name.replace(/[\\/:*?"<>|]+/g, '-')}.gpx`
    link.click()
    URL.revokeObjectURL(href)
  } catch (problem) {
    actionError.value =
      problem instanceof ApiError
        ? problem.message
        : 'Не удалось скачать GPX. Попробуй ещё раз.'
  }
}

function startEdit(track: RouteTrackDto): void {
  editingId.value = track.id
  draftName.value = track.name
  draftMovement.value = track.movementType ?? ''
  draftObjects.value = extractObjectIds(track.description ?? '')
  actionError.value = null
}

function cancelEdit(): void {
  editingId.value = null
  draftName.value = ''
  draftMovement.value = ''
  draftObjects.value = []
}

async function saveEdit(track: RouteTrackDto): Promise<void> {
  if (isTrackSaving.value) return

  const trackName = draftName.value.trim()
  if (trackName.length === 0) {
    actionError.value = 'Укажи имя трека'
    return
  }

  actionError.value = null
  isTrackSaving.value = true

  const patch: RouteTrackPatch = {
    name: trackName,
    movementType: draftMovement.value === '' ? null : draftMovement.value,
    description:
      draftObjects.value.length === 0
        ? null
        : draftObjects.value.map(objectToken).join(' '),
  }

  try {
    data.value = await updateRouteTrack(props.routeId, track.id, patch)
    cancelEdit()
    await resolveObjects()
    emit('changed')
  } catch (problem) {
    actionError.value =
      problem instanceof ApiError
        ? problem.message
        : 'Не удалось сохранить трек. Попробуй ещё раз.'
  } finally {
    isTrackSaving.value = false
  }
}

async function removeTrack(track: RouteTrackDto): Promise<void> {
  if (confirmingDeleteId.value !== track.id) {
    confirmingDeleteId.value = track.id
    return
  }

  actionError.value = null

  try {
    await deleteRouteTrack(props.routeId, track.id)
    data.value = await getRouteTracks(props.routeId)
    confirmingDeleteId.value = null
    emit('changed')
  } catch (problem) {
    actionError.value =
      problem instanceof ApiError
        ? problem.message
        : 'Не удалось удалить трек. Попробуй ещё раз.'
  }
}

onMounted(() => {
  void load()
})

watch(
  () => props.refreshToken,
  () => {
    void load()
  },
)

watch(
  () => props.routeId,
  () => {
    data.value = null
    actionError.value = null
    editingId.value = null
    void load()
  },
)
</script>

<template>
  <details
    open
    class="rounded-2xl border border-border bg-surface"
    data-test="route-tracks-section"
  >
    <summary class="cursor-pointer select-none px-4 py-3 text-sm font-semibold text-text">
      GPS-треки
      <span v-if="data" class="font-normal text-muted" data-test="route-tracks-count">
        · {{ tracks.length }}
      </span>
    </summary>

    <div class="flex flex-col gap-4 border-t border-border px-4 py-4">
      <p v-if="isLoading && data === null" class="text-sm text-muted" data-test="route-tracks-loading">
        Открываем треки…
      </p>
      <p v-else-if="error" class="text-sm text-red-600" data-test="route-tracks-error">
        {{ error }}
      </p>

      <template v-else-if="data">
        <div v-if="data.mapUrl" class="flex flex-col gap-2" data-test="route-tracks-map">
          <div class="overflow-hidden rounded-xl border border-border bg-white">
            <iframe
              :key="data.mapUrl"
              :src="data.mapUrl"
              title="Карта с треками маршрута"
              class="block h-64 w-full border-0 md:h-96"
              loading="lazy"
              referrerpolicy="no-referrer"
              data-test="route-tracks-map-frame"
            />
          </div>
          <p>
            <a
              :href="data.mapUrl"
              target="_blank"
              rel="noopener noreferrer"
              class="text-sm text-primary underline decoration-primary/40 underline-offset-2"
              data-test="route-tracks-map-link"
            >
              Открыть треки на nakarte.me
            </a>
          </p>
        </div>

        <details
          v-if="data.canAdd"
          class="rounded-xl border border-border bg-field/40"
          data-test="route-tracks-add-section"
        >
          <summary class="cursor-pointer select-none px-4 py-3 text-sm font-medium text-text">
            Добавить трек
          </summary>

          <form
            class="flex flex-col gap-3 border-t border-border p-3"
            data-test="route-tracks-add"
            @submit.prevent="addTrack"
          >
            <label class="flex flex-col gap-1 text-xs text-muted">
              Имя трека
              <input
                v-model="name"
                type="text"
                :maxlength="ROUTE_TRACK_NAME_MAX"
                placeholder="«Пешая часть»"
                class="w-full rounded-xl border border-border bg-surface px-3 py-2 text-base text-text focus:border-primary focus:outline-none"
                data-test="route-track-add-name"
              />
            </label>

            <div class="flex flex-col gap-2 rounded-xl border border-border bg-surface p-3">
              <span class="text-xs text-muted">Трек</span>
              <div class="flex flex-wrap gap-4 text-sm text-text">
                <label class="inline-flex cursor-pointer items-center gap-1.5">
                  <input
                    v-model="source"
                    type="radio"
                    value="file"
                    class="accent-primary"
                    data-test="route-track-add-source-file"
                  />
                  GPX/KMZ-файл
                </label>
                <label class="inline-flex cursor-pointer items-center gap-1.5">
                  <input
                    v-model="source"
                    type="radio"
                    value="link"
                    class="accent-primary"
                    data-test="route-track-add-source-link"
                  />
                  Ссылка nakarte
                </label>
              </div>

              <div v-if="source === 'file'" class="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  class="cursor-pointer rounded-xl border border-primary bg-surface px-4 py-2 text-sm font-medium text-primary transition-colors hover:bg-primary hover:text-white disabled:opacity-50"
                  :disabled="isSaving"
                  data-test="route-track-add-gpx"
                  @click="pickGpx"
                >
                  Выбрать GPX/KMZ-файл
                </button>
                <input
                  ref="gpxInput"
                  type="file"
                  accept=".gpx,.kml,.kmz,application/gpx+xml,application/vnd.google-earth.kml+xml,application/vnd.google-earth.kmz,text/xml"
                  class="hidden"
                  data-test="route-track-add-gpx-input"
                  @change="onGpxPicked"
                />
                <span
                  v-if="gpxFile"
                  class="inline-flex max-w-full items-center gap-2 rounded-full border border-border bg-surface px-2 py-0.5 text-[11px] text-text"
                  data-test="route-track-add-gpx-selected"
                >
                  <span class="min-w-0 truncate">{{ gpxFile.name }}</span>
                  <button
                    type="button"
                    class="cursor-pointer text-muted hover:text-red-600"
                    aria-label="Убрать выбранный файл"
                    @click="clearGpx"
                  >
                    ×
                  </button>
                </span>
              </div>

              <div v-else class="flex flex-col gap-2">
                <label class="flex flex-col gap-1 text-xs text-muted">
                  Ссылка nakarte.me
                  <input
                    v-model="url"
                    type="url"
                    maxlength="2000"
                    placeholder="https://nakarte.me/#m=…&nktl=…"
                    class="w-full rounded-xl border border-border bg-surface px-3 py-2 text-base text-text focus:border-primary focus:outline-none"
                    data-test="route-track-add-url"
                  />
                </label>
                <p class="text-[11px] text-muted">
                  В nakarte загрузи файл трека, затем Menu → «Copy link for visible
                  track» и вставь ссылку сюда. Перед загрузкой убери старые треки,
                  чтобы они не попали в ссылку.
                </p>
              </div>
            </div>

            <div class="flex flex-col gap-2 rounded-xl border border-border bg-surface p-3">
              <span class="text-xs text-muted">Объекты на треке</span>
              <div class="flex flex-wrap items-center gap-1.5">
                <span
                  v-for="id in addObjects"
                  :key="id"
                  class="inline-flex items-center gap-1 rounded-full border border-border bg-field px-2 py-0.5 text-xs text-text"
                  data-test="route-track-add-object"
                >
                  {{ objectLabel(id) }}
                  <button
                    type="button"
                    class="cursor-pointer px-0.5 text-muted hover:text-red-600"
                    :aria-label="`Убрать объект ${objectLabel(id)}`"
                    data-test="route-track-add-object-remove"
                    @click="removeFormObject(id)"
                  >
                    ×
                  </button>
                </span>
                <span v-if="addObjects.length === 0" class="text-xs text-muted">
                  Объектов пока нет.
                </span>
              </div>
              <GeoObjectPicker
                placeholder="Укажи объекты на треке"
                data-test="route-track-add-objects-picker"
                @select="addFormObject"
              />
            </div>

            <label class="flex flex-wrap items-center gap-2 text-xs text-muted">
              Способ перемещения
              <select
                v-model="addMovement"
                class="rounded-xl border border-border bg-surface px-3 py-1.5 text-sm text-text focus:border-primary focus:outline-none"
                data-test="route-track-add-movement"
              >
                <option value="">не выбран</option>
                <option
                  v-for="option in TRACK_MOVEMENT_OPTIONS"
                  :key="option.value"
                  :value="option.value"
                >
                  {{ option.label }}
                </option>
              </select>
            </label>

            <div class="flex flex-wrap items-center gap-2">
              <button
                type="submit"
                class="cursor-pointer rounded-xl bg-primary px-4 py-2 text-sm font-medium text-white transition-opacity disabled:cursor-not-allowed disabled:opacity-50"
                :disabled="!canSubmit"
                data-test="route-track-add-submit"
              >
                {{ isSaving ? 'Добавляем…' : 'ОК' }}
              </button>
            </div>
          </form>
        </details>

        <p v-if="tracks.length === 0" class="text-sm text-muted" data-test="route-tracks-empty">
          Треков пока нет.
        </p>

        <ul v-else class="flex flex-col gap-3" data-test="route-tracks-list">
          <li
            v-for="track in tracks"
            :key="track.id"
            class="flex min-w-0 flex-col gap-2 rounded-xl border border-border bg-field/40 p-3"
            data-test="route-track"
          >
            <div class="flex min-w-0 flex-wrap items-start justify-between gap-2">
              <div class="flex min-w-0 flex-col gap-1">
                <a
                  v-if="track.nakarteUrl"
                  :href="track.nakarteUrl"
                  target="_blank"
                  rel="noopener noreferrer"
                  class="min-w-0 break-words text-base font-medium text-text underline decoration-border underline-offset-2 transition-colors hover:text-primary"
                  data-test="route-track-name"
                >
                  {{ track.name }}
                </a>
                <span
                  v-else
                  class="min-w-0 break-words text-base font-medium text-text"
                  data-test="route-track-name"
                >
                  {{ track.name }}
                </span>

                <div class="flex flex-wrap items-center gap-1.5 text-[11px] text-muted">
                  <span
                    v-if="movementLabel(track)"
                    class="rounded-full border border-border bg-surface px-2 py-0.5"
                    data-test="route-track-movement"
                  >
                    {{ movementLabel(track) }}
                  </span>
                  <span class="inline-flex items-center gap-1" data-test="route-track-author">
                    <UserAvatar
                      :src="track.author.avatarUrl"
                      :alt="track.author.displayName"
                      :size="16"
                    />
                    {{ track.author.displayName }}
                  </span>
                  <span data-test="route-track-created">
                    {{ formatTripDate(track.createdAt) }}
                  </span>
                </div>
              </div>

              <div
                v-if="data.canManage || track.hasGpx"
                class="flex flex-wrap items-center gap-2"
              >
                <button
                  v-if="data.canManage"
                  type="button"
                  class="cursor-pointer rounded-xl border border-border bg-surface px-3 py-1.5 text-xs text-text transition-colors hover:border-primary"
                  data-test="route-track-edit"
                  @click="startEdit(track)"
                >
                  Править
                </button>
                <button
                  v-if="track.hasGpx"
                  type="button"
                  class="cursor-pointer rounded-xl border border-border bg-surface px-3 py-1.5 text-xs text-text transition-colors hover:border-primary"
                  data-test="route-track-gpx"
                  @click="downloadTrack(track)"
                >
                  Скачать GPX
                </button>
                <button
                  v-if="data.canManage"
                  type="button"
                  class="cursor-pointer text-xs text-muted underline transition-colors hover:text-red-600"
                  data-test="route-track-delete"
                  @click="removeTrack(track)"
                >
                  {{ confirmingDeleteId === track.id ? 'Точно удалить?' : 'Удалить' }}
                </button>
              </div>
            </div>

            <div
              v-if="track.description"
              class="markdown min-w-0 break-words text-sm text-text"
              data-test="route-track-description"
              v-html="descriptionHtml(track)"
            />

            <div
              v-if="data.canManage && editingId === track.id"
              class="flex min-w-0 flex-col gap-2 border-t border-border pt-2"
              data-test="route-track-editor"
            >
              <label class="flex flex-col gap-1 text-xs text-muted">
                Имя трека
                <input
                  v-model="draftName"
                  type="text"
                  :maxlength="ROUTE_TRACK_NAME_MAX"
                  class="w-full rounded-xl border border-border bg-surface px-3 py-2 text-base text-text focus:border-primary focus:outline-none"
                  data-test="route-track-editor-name"
                />
              </label>

              <div class="flex flex-wrap items-center gap-1.5">
                <span
                  v-for="id in draftObjects"
                  :key="id"
                  class="inline-flex items-center gap-1 rounded-full border border-border bg-surface px-2 py-0.5 text-xs text-text"
                  data-test="route-track-editor-object"
                >
                  {{ objectLabel(id) }}
                  <button
                    type="button"
                    class="cursor-pointer px-0.5 text-muted hover:text-red-600"
                    :aria-label="`Убрать объект ${objectLabel(id)}`"
                    data-test="route-track-editor-object-remove"
                    @click="removeDraftObject(id)"
                  >
                    ×
                  </button>
                </span>
                <span v-if="draftObjects.length === 0" class="text-xs text-muted">
                  Объектов пока нет.
                </span>
              </div>
              <GeoObjectPicker
                placeholder="Укажи объекты на треке"
                data-test="route-track-editor-objects-picker"
                @select="addDraftObject"
              />

              <label class="flex flex-wrap items-center gap-2 text-xs text-muted">
                Способ перемещения
                <select
                  v-model="draftMovement"
                  class="rounded-xl border border-border bg-surface px-3 py-1.5 text-sm text-text focus:border-primary focus:outline-none"
                  data-test="route-track-editor-movement"
                >
                  <option value="">не выбран</option>
                  <option
                    v-for="option in TRACK_MOVEMENT_OPTIONS"
                    :key="option.value"
                    :value="option.value"
                  >
                    {{ option.label }}
                  </option>
                </select>
              </label>

              <div class="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  class="cursor-pointer rounded-xl bg-primary px-3 py-1.5 text-xs font-medium text-white disabled:opacity-50"
                  :disabled="isTrackSaving"
                  data-test="route-track-editor-save"
                  @click="saveEdit(track)"
                >
                  {{ isTrackSaving ? 'Сохраняем…' : 'Сохранить' }}
                </button>
                <button
                  type="button"
                  class="cursor-pointer text-xs text-muted underline"
                  data-test="route-track-editor-cancel"
                  @click="cancelEdit"
                >
                  Отмена
                </button>
              </div>
            </div>
          </li>
        </ul>

        <p v-if="actionError" class="text-sm text-red-600" data-test="route-tracks-action-error">
          {{ actionError }}
        </p>
      </template>
    </div>
  </details>
</template>

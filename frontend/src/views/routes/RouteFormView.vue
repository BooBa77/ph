<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'

import { ApiError } from '@/api/errors'
import { listObjectsByIds } from '@/api/objects'
import {
  createRoute,
  createRouteTrack,
  createRouteTrackFromGpx,
  getRoute,
  updateRoute,
} from '@/api/routes'
import MarkdownEditor from '@/components/ui/MarkdownEditor.vue'
import {
  ROUTE_DESCRIPTION_MAX,
  ROUTE_NAME_MAX,
  ROUTE_PACE_OPTIONS,
  ROUTE_SEASON_OPTIONS,
  type RouteDto,
  type RouteFormPayload,
  type RouteFormState,
} from '@/types/routes'
import {
  TRACK_MOVEMENT_LABELS,
  TRACK_MOVEMENT_OPTIONS,
  type TrackMovementType,
} from '@/types/tracks'
import {
  extractObjectIds,
  objectToken,
  type MentionLinks,
  type MentionNames,
} from '@/utils/markdown'
import {
  validateRouteForm,
  type RouteFormErrors,
} from '@/utils/routes'

/**
 * Форма создания и правки маршрута (21.12.2026).
 *
 * Поля — ровно то, что принимает API: название, описание с объектами
 * (редактор тот же, что в чатах и дневнике), несколько типов движения,
 * число ходовых дней, темп и сезон. GPS-треки можно добавить прямо в форме:
 * маршрут сначала создаётся, затем каждый черновик уходит в ручку треков.
 * Если трек не сохранился, маршрут уже существует — переходим в карточку с
 * сообщением и добавляем трек там, а не создаём второй маршрут.
 */
interface NewTrackDraft {
  key: string
  name: string
  source: 'file' | 'link'
  url: string
  file: File | null
  movementType: TrackMovementType | null
}

const pageRoute = useRoute()
const router = useRouter()

const editingId = computed(() =>
  typeof pageRoute.params.id === 'string' ? pageRoute.params.id : null,
)
const isEdit = computed(() => editingId.value !== null)

const form = ref<RouteFormState>({
  name: '',
  description: '',
  movementTypes: [],
  daysCount: '3',
  pace: 'average',
  season: 'summer',
  hasTents: false,
})
const errors = ref<RouteFormErrors>({})
const isLoading = ref(false)
const isSaving = ref(false)
const loadError = ref<string | null>(null)
const generalError = ref<string | null>(null)
const loadedRoute = ref<RouteDto | null>(null)

const names = ref<MentionNames>({})
const links = ref<MentionLinks>({})

const drafts = ref<NewTrackDraft[]>([])
let draftSeq = 0
const draftOpen = ref(false)
const draftName = ref('')
const draftSource = ref<'file' | 'link'>('file')
const draftUrl = ref('')
const draftFile = ref<File | null>(null)
const draftMovement = ref<TrackMovementType | ''>('')
const draftError = ref<string | null>(null)
const draftFileInput = ref<HTMLInputElement | null>(null)

const draftSourceChosen = computed(() =>
  draftSource.value === 'file'
    ? draftFile.value !== null
    : draftUrl.value.trim().length > 0,
)

function resetFormState(): void {
  form.value = {
    name: '',
    description: '',
    movementTypes: [],
    daysCount: '3',
    pace: 'average',
    season: 'summer',
    hasTents: false,
  }
  errors.value = {}
  generalError.value = null
  loadError.value = null
  loadedRoute.value = null
  names.value = {}
  links.value = {}
  drafts.value = []
  draftSeq = 0
  closeDraft()
}

async function resolveObjects(description: string): Promise<void> {
  const ids = extractObjectIds(description)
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
    // Редактор покажет токен вместо имени, но не сломает форму.
  }
}

async function loadRouteForEdit(): Promise<void> {
  const id = editingId.value
  if (id === null) return

  isLoading.value = true
  loadError.value = null

  try {
    const found = await getRoute(id)
    if (!found.canEdit) {
      loadError.value = 'Менять маршрут может только его автор.'
      return
    }

    loadedRoute.value = found
    form.value = {
      name: found.name,
      description: found.description,
      movementTypes: [...found.movementTypes],
      daysCount: String(found.daysCount),
      pace: found.pace,
      season: found.season,
      hasTents: found.hasTents,
    }
    await resolveObjects(found.description)
  } catch (problem) {
    loadError.value =
      problem instanceof ApiError
        ? problem.message
        : 'Не удалось открыть маршрут для правки.'
  } finally {
    isLoading.value = false
  }
}

watch(
  editingId,
  () => {
    resetFormState()
    if (editingId.value !== null) void loadRouteForEdit()
  },
  { immediate: true },
)

function toggleMovement(type: TrackMovementType): void {
  form.value.movementTypes = form.value.movementTypes.includes(type)
    ? form.value.movementTypes.filter((item) => item !== type)
    : [...form.value.movementTypes, type]
}

function payload(): RouteFormPayload {
  return {
    name: form.value.name.trim(),
    description: form.value.description.trim(),
    movementTypes: [...form.value.movementTypes],
    daysCount: Number(form.value.daysCount),
    pace: form.value.pace,
    season: form.value.season,
    hasTents: form.value.hasTents,
  }
}

function closeDraft(): void {
  draftOpen.value = false
  draftName.value = ''
  draftSource.value = 'file'
  draftUrl.value = ''
  draftFile.value = null
  draftMovement.value = ''
  draftError.value = null
}

function openDraft(): void {
  draftError.value = null
  draftOpen.value = true
}

function pickDraftFile(): void {
  draftError.value = null
  draftFileInput.value?.click()
}

function onDraftFilePicked(event: Event): void {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return

  draftError.value = null
  draftSource.value = 'file'
  draftFile.value = file
  draftUrl.value = ''
}

watch(draftSource, (value) => {
  if (value === 'file') draftUrl.value = ''
  else draftFile.value = null
})

function addDraft(): void {
  const name = draftName.value.trim()
  if (name.length === 0) {
    draftError.value = 'Укажи имя трека'
    return
  }
  if (!draftSourceChosen.value) {
    draftError.value = 'Выбери файл или вставь ссылку'
    return
  }

  const movement = draftMovement.value === '' ? null : draftMovement.value
  drafts.value = [
    ...drafts.value,
    {
      key: `track-${++draftSeq}`,
      name,
      source: draftSource.value,
      url: draftUrl.value.trim(),
      file: draftFile.value,
      movementType: movement,
    },
  ]
  closeDraft()
}

function removeDraft(key: string): void {
  drafts.value = drafts.value.filter((draft) => draft.key !== key)
}

function trackSourceLabel(draft: NewTrackDraft): string {
  if (draft.movementType !== null) {
    return `${TRACK_MOVEMENT_LABELS[draft.movementType]} · ${draft.source === 'file' ? 'файл' : 'ссылка'}`
  }
  return draft.source === 'file' ? 'файл' : 'ссылка nakarte'
}

/** Сохранить маршрут, затем добавить подготовленные GPS-треки. */
async function submit(): Promise<void> {
  if (isSaving.value) return

  const found = validateRouteForm(form.value)
  errors.value = found
  if (Object.keys(found).length > 0) return

  isSaving.value = true
  generalError.value = null

  const body = payload()
  const editing = isEdit.value

  try {
    const saved = editing
      ? await updateRoute(editingId.value as string, body)
      : await createRoute(body)

    let trackError: string | null = null

    for (const draft of drafts.value) {
      try {
        const patch =
          draft.movementType === null ? undefined : draft.movementType

        if (draft.source === 'file' && draft.file) {
          await createRouteTrackFromGpx(saved.id, draft.name, draft.file, patch)
        } else {
          await createRouteTrack(saved.id, {
            name: draft.name,
            nakarteUrl: draft.url,
            movementType: patch,
          })
        }
      } catch (problem) {
        if (trackError === null) {
          const message =
            problem instanceof ApiError
              ? problem.message
              : 'не удалось сохранить трек'
          trackError = `Маршрут сохранён, но трек «${draft.name}» не добавлен: ${message}`
        }
      }
    }

    await router.replace({
      name: 'route-detail',
      params: { id: saved.id },
      query: trackError === null ? {} : { trackError },
    })
  } catch (problem) {
    generalError.value =
      problem instanceof ApiError
        ? problem.message
        : 'Не удалось сохранить маршрут. Попробуй ещё раз.'
  } finally {
    isSaving.value = false
  }
}
</script>

<template>
  <section class="flex min-w-0 max-w-4xl flex-col gap-4" data-test="route-form">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <h1 class="min-w-0 break-words text-2xl font-bold text-text">
        {{ isEdit ? 'Править маршрут' : 'Создать маршрут' }}
      </h1>
      <RouterLink
        :to="isEdit && editingId ? { name: 'route-detail', params: { id: editingId } } : { name: 'routes' }"
        class="text-sm text-primary underline decoration-primary/40 underline-offset-2"
        data-test="route-form-cancel"
      >
        {{ isEdit ? '← К маршруту' : '← Все маршруты' }}
      </RouterLink>
    </div>

    <p v-if="isLoading" class="text-sm text-muted" data-test="route-form-loading">
      Загружаем маршрут…
    </p>

    <div v-else-if="loadError" class="flex flex-col items-start gap-2" data-test="route-form-error">
      <p class="text-sm text-red-600">{{ loadError }}</p>
      <RouterLink
        v-if="editingId"
        :to="{ name: 'route-detail', params: { id: editingId } }"
        class="rounded-xl border border-border bg-field px-3 py-2 text-sm text-text no-underline transition-colors hover:border-primary"
      >
        Открыть маршрут
      </RouterLink>
    </div>

    <form
      v-else
      class="flex min-w-0 flex-col gap-4 rounded-2xl border border-border bg-surface p-4"
      data-test="route-form-body"
      @submit.prevent="submit"
    >
      <label class="flex min-w-0 flex-col gap-1 text-xs text-muted">
        Название маршрута
        <input
          v-model="form.name"
          type="text"
          :maxlength="ROUTE_NAME_MAX"
          required
          placeholder="Например, трёхдневка на Витязь"
          class="w-full rounded-xl border bg-surface px-3 py-2 text-base text-text transition-colors focus:outline-none"
          :class="errors.name ? 'border-red-400 focus:border-red-500' : 'border-border focus:border-primary'"
          :aria-invalid="errors.name !== undefined"
          data-test="route-form-name"
        />
        <span v-if="errors.name" class="text-[11px] text-red-600" data-test="route-form-name-error">
          {{ errors.name }}
        </span>
      </label>

      <fieldset class="flex min-w-0 flex-col gap-2">
        <legend class="text-xs text-muted">Тип движения</legend>
        <div class="flex flex-wrap gap-2">
          <label
            v-for="option in TRACK_MOVEMENT_OPTIONS"
            :key="option.value"
            class="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-border px-2.5 py-1 text-sm text-text"
          >
            <input
              type="checkbox"
              class="accent-primary"
              :checked="form.movementTypes.includes(option.value)"
              :data-test="`route-form-movement-${option.value}`"
              @change="toggleMovement(option.value)"
            />
            {{ option.label }}
          </label>
        </div>
        <span
          v-if="errors.movementTypes"
          class="text-[11px] text-red-600"
          data-test="route-form-movement-error"
        >
          {{ errors.movementTypes }}
        </span>
      </fieldset>

      <div class="flex min-w-0 flex-col gap-1 text-xs text-muted">
        Описание маршрута
        <MarkdownEditor
          v-model="form.description"
          placeholder="Куда идём, где ночуем, что важно знать…"
          :objects="true"
          :mentions="names"
          :links="links"
          :min-height="'10rem'"
          data-test="route-form-description"
        />
        <span
          v-if="errors.description"
          class="text-[11px] text-red-600"
          data-test="route-form-description-error"
        >
          {{ errors.description }}
        </span>
        <span class="text-[11px] text-muted">
          Объекты вставляются кнопкой с горой; до {{ ROUTE_DESCRIPTION_MAX }} символов.
        </span>
      </div>

      <div class="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-3">
        <label class="flex min-w-0 flex-col gap-1 text-xs text-muted">
          Число ходовых дней
          <input
            v-model="form.daysCount"
            type="number"
            min="1"
            max="365"
            inputmode="numeric"
            required
            class="w-full rounded-xl border bg-surface px-3 py-2 text-base text-text transition-colors focus:outline-none"
            :class="errors.daysCount ? 'border-red-400 focus:border-red-500' : 'border-border focus:border-primary'"
            :aria-invalid="errors.daysCount !== undefined"
            data-test="route-form-days"
          />
          <span v-if="errors.daysCount" class="text-[11px] text-red-600" data-test="route-form-days-error">
            {{ errors.daysCount }}
          </span>
        </label>

        <label class="flex min-w-0 flex-col gap-1 text-xs text-muted">
          Темп движения
          <select
            v-model="form.pace"
            class="w-full rounded-xl border border-border bg-surface px-3 py-2 text-base text-text focus:border-primary focus:outline-none"
            data-test="route-form-pace"
          >
            <option
              v-for="option in ROUTE_PACE_OPTIONS"
              :key="option.value"
              :value="option.value"
            >
              {{ option.label }}
            </option>
          </select>
        </label>

        <label class="flex min-w-0 flex-col gap-1 text-xs text-muted">
          Сезон
          <select
            v-model="form.season"
            class="w-full rounded-xl border border-border bg-surface px-3 py-2 text-base text-text focus:border-primary focus:outline-none"
            data-test="route-form-season"
          >
            <option
              v-for="option in ROUTE_SEASON_OPTIONS"
              :key="option.value"
              :value="option.value"
            >
              {{ option.label }}
            </option>
          </select>
        </label>
      </div>

      <label class="flex cursor-pointer items-center gap-3">
        <input
          v-model="form.hasTents"
          type="checkbox"
          class="h-5 w-5 cursor-pointer accent-[var(--theme-primary)]"
          data-test="route-form-tents"
        />
        <span class="flex flex-col gap-0.5">
          <span class="text-sm text-text">С палатками</span>
          <span class="text-xs text-muted">на маршруте ночуют в палатках</span>
        </span>
      </label>

      <section class="flex min-w-0 flex-col gap-3 rounded-xl border border-border bg-field/40 p-3">
        <div class="flex flex-wrap items-baseline justify-between gap-2">
          <h2 class="text-base font-semibold text-text">GPS-треки</h2>
          <p class="text-xs text-muted">Добавятся после сохранения маршрута.</p>
        </div>

        <ul v-if="drafts.length > 0" class="flex flex-col gap-2" data-test="route-form-track-drafts">
          <li
            v-for="draft in drafts"
            :key="draft.key"
            class="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-surface px-3 py-2"
            data-test="route-form-track-draft-item"
          >
            <div class="flex min-w-0 flex-col">
              <span class="min-w-0 break-words text-sm text-text" data-test="route-form-track-draft-name">
                {{ draft.name }}
              </span>
              <span class="text-[11px] text-muted">{{ trackSourceLabel(draft) }}</span>
            </div>
            <button
              type="button"
              class="cursor-pointer text-xs text-muted underline transition-colors hover:text-red-600"
              data-test="route-form-track-draft-remove"
              @click="removeDraft(draft.key)"
            >
              Убрать
            </button>
          </li>
        </ul>

        <button
          v-if="!draftOpen"
          type="button"
          class="cursor-pointer self-start rounded-xl border border-primary bg-surface px-3 py-2 text-sm font-medium text-primary transition-colors hover:bg-primary hover:text-white"
          data-test="route-form-track-add-start"
          @click="openDraft"
        >
          Добавить трек
        </button>

        <div
          v-else
          class="flex min-w-0 flex-col gap-3 rounded-xl border border-border bg-surface p-3"
          data-test="route-form-track-draft"
        >
          <label class="flex min-w-0 flex-col gap-1 text-xs text-muted">
            Имя трека
            <input
              v-model="draftName"
              type="text"
              maxlength="120"
              placeholder="«Пешая часть»"
              class="w-full rounded-xl border border-border bg-surface px-3 py-2 text-base text-text focus:border-primary focus:outline-none"
              data-test="route-form-track-draft-name-input"
            />
          </label>

          <div class="flex flex-wrap gap-4 text-sm text-text">
            <label class="inline-flex cursor-pointer items-center gap-1.5">
              <input
                v-model="draftSource"
                type="radio"
                value="file"
                class="accent-primary"
                data-test="route-form-track-draft-source-file"
              />
              GPX/KMZ-файл
            </label>
            <label class="inline-flex cursor-pointer items-center gap-1.5">
              <input
                v-model="draftSource"
                type="radio"
                value="link"
                class="accent-primary"
                data-test="route-form-track-draft-source-link"
              />
              Ссылка nakarte
            </label>
          </div>

          <div v-if="draftSource === 'file'" class="flex flex-wrap items-center gap-2">
            <button
              type="button"
              class="cursor-pointer rounded-xl border border-primary bg-surface px-3 py-1.5 text-sm font-medium text-primary transition-colors hover:bg-primary hover:text-white"
              data-test="route-form-track-draft-gpx"
              @click="pickDraftFile"
            >
              Выбрать файл
            </button>
            <input
              ref="draftFileInput"
              type="file"
              accept=".gpx,.kml,.kmz,application/gpx+xml,application/vnd.google-earth.kml+xml,application/vnd.google-earth.kmz,text/xml"
              class="hidden"
              data-test="route-form-track-draft-gpx-input"
              @change="onDraftFilePicked"
            />
            <span v-if="draftFile" class="min-w-0 break-words text-xs text-muted">
              {{ draftFile.name }}
            </span>
          </div>

          <div v-else class="flex flex-col gap-2">
            <input
              v-model="draftUrl"
              type="url"
              maxlength="2000"
              placeholder="https://nakarte.me/#m=…&nktl=…"
              class="w-full rounded-xl border border-border bg-surface px-3 py-2 text-base text-text focus:border-primary focus:outline-none"
              data-test="route-form-track-draft-url"
            />
            <p class="text-[11px] text-muted">
              В nakarte загрузи трек, затем Menu → «Copy link for visible track».
            </p>
          </div>

          <label class="flex flex-wrap items-center gap-2 text-xs text-muted">
            Способ перемещения
            <select
              v-model="draftMovement"
              class="rounded-xl border border-border bg-surface px-3 py-1.5 text-sm text-text focus:border-primary focus:outline-none"
              data-test="route-form-track-draft-movement"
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

          <p v-if="draftError" class="text-sm text-red-600" data-test="route-form-track-draft-error">
            {{ draftError }}
          </p>

          <div class="flex flex-wrap items-center gap-2">
            <button
              type="button"
              class="cursor-pointer rounded-xl bg-primary px-3 py-1.5 text-sm font-medium text-white disabled:opacity-50"
              :disabled="!draftSourceChosen || draftName.trim().length === 0"
              data-test="route-form-track-draft-add"
              @click="addDraft"
            >
              Добавить в список
            </button>
            <button
              type="button"
              class="cursor-pointer text-sm text-muted underline"
              data-test="route-form-track-draft-cancel"
              @click="closeDraft"
            >
              Отмена
            </button>
          </div>
        </div>
      </section>

      <p v-if="generalError" class="text-sm text-red-600" data-test="route-form-general-error">
        {{ generalError }}
      </p>

      <div class="flex flex-wrap items-center gap-2">
        <button
          type="submit"
          class="cursor-pointer rounded-xl bg-primary px-4 py-2 text-sm font-medium text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
          :disabled="isSaving"
          data-test="route-form-submit"
        >
          {{ isSaving ? 'Сохраняем…' : isEdit ? 'Сохранить' : 'Создать маршрут' }}
        </button>
      </div>
    </form>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'

import { ApiError } from '@/api/errors'
import { listObjectsByIds } from '@/api/objects'
import {
  approveTripTrack,
  createTripTrack,
  deleteTripTrack,
  getTripTracks,
  updateTripTrack,
} from '@/api/tracks'
import MarkdownEditor from '@/components/ui/MarkdownEditor.vue'
import UserAvatar from '@/components/ui/UserAvatar.vue'
import {
  extractObjectIds,
  markdownToHtml,
  objectToken,
  type MentionLinks,
  type MentionNames,
} from '@/utils/markdown'
import {
  TRACK_MOVEMENT_LABELS,
  TRACK_MOVEMENT_OPTIONS,
  type TrackMovementType,
  type TripTrack,
  type TripTracks,
} from '@/types/tracks'

/**
 * «Треки» — секция «Гостевой» (12.12.2026).
 *
 * Заказчик 07.12.2026: треков у похода несколько (пешая часть, сплав),
 * добавляет любой участник формой «имя + ссылка nakarte.me», а автор
 * похода удаляет трек или оставляет его. Оставленный — одобрен.
 *
 * Права приходят с сервера: `canAdd` — участник может добавить (кроме
 * приглашённого и отказавшегося), `canManage` — смотрящий автор похода,
 * он же одобряет, пишет описание и ставит способ перемещения. Экран
 * правила не повторяет: кнопку, которая ответит 403, не показываем.
 *
 * Карта — один фрейм nakarte со всеми одобренными треками: `mapUrl`
 * собирает сервер, потому что разбор `nktl` и склейка списка — его работа,
 * а не шаблона. Неодобренные треки на карту не попадают.
 */
const props = defineProps<{
  tripId: string
  /**
   * Счётчик живых обновлений секции.
   *
   * «Гостевая» получает кадры `scope = 'tracks'` и увеличивает его;
   * секция перечитывает `GET /tracks`. Своё действие не перечитываем:
   * ответ ручки уже вернул свежую секцию.
   */
  liveVersion?: number
}>()

const data = ref<TripTracks | null>(null)
const isLoading = ref(false)
const error = ref<string | null>(null)
const actionError = ref<string | null>(null)

/** Пока идёт запрос, второй сигнал не должен его обогнать. */
let pendingReload = false

const name = ref('')
const url = ref('')
const isSaving = ref(false)
const nameInput = ref<HTMLInputElement | null>(null)

/** Правка описания и способа перемещения — только автор похода. */
const editingId = ref<string | null>(null)
const draftDescription = ref('')
const draftMovement = ref<TrackMovementType | ''>('')
const isTrackSaving = ref(false)

/** Удаление в два шага: первый клик спрашивает, второй удаляет. */
const confirmingDeleteId = ref<string | null>(null)

/** Имена и адреса объектов для описаний: токены `[[object:N]]`. */
const names = ref<MentionNames>({})
const links = ref<MentionLinks>({})

const tracks = computed<TripTrack[]>(() => data.value?.tracks ?? [])

const approvedCount = computed(
  () => tracks.value.filter((track) => track.approvedAt !== null).length,
)

async function load(): Promise<void> {
  if (isLoading.value) {
    pendingReload = true
    return
  }

  isLoading.value = true

  try {
    data.value = await getTripTracks(props.tripId)
    error.value = null
    await resolveObjects()
  } catch (problem) {
    error.value =
      problem instanceof ApiError
        ? problem.message
        : 'Не удалось открыть треки. Попробуй ещё раз.'
  } finally {
    isLoading.value = false
  }

  if (pendingReload) {
    pendingReload = false
    void load()
  }
}

/**
 * Разобрать описания: объект вставляется токеном и должен стать ссылкой.
 *
 * Ошибка справочника не мешает читать секцию: остаётся текст токена, а не
 * пустая карточка.
 */
async function resolveObjects(): Promise<void> {
  const text = tracks.value
    .map((track) => track.description ?? '')
    .join('\n')
  const ids = extractObjectIds(text)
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
    // см. комментарий выше: секция читается и без подписей объектов.
  }
}

function descriptionHtml(track: TripTrack): string {
  return markdownToHtml(track.description ?? '', names.value, links.value)
}

function movementLabel(track: TripTrack): string | null {
  return track.movementType === null
    ? null
    : TRACK_MOVEMENT_LABELS[track.movementType]
}

/** Добавить трек. После успеха форма очищается и остаётся открытой. */
async function addTrack(): Promise<void> {
  if (isSaving.value) return

  actionError.value = null
  isSaving.value = true

  try {
    data.value = await createTripTrack(props.tripId, {
      name: name.value,
      nakarteUrl: url.value,
    })
    name.value = ''
    url.value = ''
    await resolveObjects()
    nameInput.value?.focus()
  } catch (problem) {
    actionError.value =
      problem instanceof ApiError
        ? problem.message
        : 'Не удалось добавить трек. Попробуй ещё раз.'
  } finally {
    isSaving.value = false
  }
}

/** Оставить трек — одобрить. Сервер идемпотентен, повтор безопасен. */
async function approveTrack(track: TripTrack): Promise<void> {
  actionError.value = null

  try {
    data.value = await approveTripTrack(props.tripId, track.id)
  } catch (problem) {
    actionError.value =
      problem instanceof ApiError
        ? problem.message
        : 'Не удалось оставить трек. Попробуй ещё раз.'
  }
}

/** Удаление в два шага: первый клик — вопрос, второй — запрос. */
async function removeTrack(track: TripTrack): Promise<void> {
  if (confirmingDeleteId.value !== track.id) {
    confirmingDeleteId.value = track.id
    return
  }

  actionError.value = null

  try {
    await deleteTripTrack(props.tripId, track.id)
    data.value = await getTripTracks(props.tripId)
    confirmingDeleteId.value = null
  } catch (problem) {
    actionError.value =
      problem instanceof ApiError
        ? problem.message
        : 'Не удалось удалить трек. Попробуй ещё раз.'
  }
}

/** Открыть правку: черновик с текущими значениями трека. */
function startEdit(track: TripTrack): void {
  editingId.value = track.id
  draftDescription.value = track.description ?? ''
  draftMovement.value = track.movementType ?? ''
  actionError.value = null
}

function cancelEdit(): void {
  editingId.value = null
  draftDescription.value = ''
  draftMovement.value = ''
}

/** Сохранить описание и способ перемещения. Пустое описание — убрать. */
async function saveEdit(track: TripTrack): Promise<void> {
  if (isTrackSaving.value) return

  actionError.value = null
  isTrackSaving.value = true

  try {
    const description = draftDescription.value.trim()

    data.value = await updateTripTrack(props.tripId, track.id, {
      description: description === '' ? null : description,
      movementType: draftMovement.value === '' ? null : draftMovement.value,
    })
    cancelEdit()
    await resolveObjects()
  } catch (problem) {
    actionError.value =
      problem instanceof ApiError
        ? problem.message
        : 'Не удалось сохранить трек. Попробуй ещё раз.'
  } finally {
    isTrackSaving.value = false
  }
}

onMounted(() => {
  void load()
})

watch(
  () => props.liveVersion,
  (version, previous) => {
    if (version === previous) return
    void load()
  },
)

watch(
  () => props.tripId,
  () => {
    data.value = null
    void load()
  },
)
</script>

<template>
  <section
    class="flex flex-col gap-4 rounded-2xl border border-border bg-surface px-4 py-4"
    data-test="tracks-section"
  >
    <div class="flex flex-wrap items-baseline justify-between gap-2">
      <h2 class="text-sm font-medium text-text">Треки</h2>
      <span class="text-[11px] text-muted" data-test="tracks-count">
        {{ approvedCount }} {{ approvedCount === 1 ? 'одобрен' : 'одобрено' }}
      </span>
    </div>

    <p v-if="isLoading && data === null" class="text-sm text-muted" data-test="tracks-loading">
      Открываем треки…
    </p>

    <p v-else-if="error" class="text-sm text-muted" data-test="tracks-error">{{ error }}</p>

    <template v-else-if="data">
      <!--
        Карта похода: один фрейм nakarte со всеми одобренными треками.
        Неодобренные на карту не попадают, поэтому у участника карта
        появляется после решения автора похода.
      -->
      <div v-if="data.mapUrl" class="flex flex-col gap-2" data-test="tracks-map">
        <div class="overflow-hidden rounded-xl border border-border bg-white">
          <iframe
            :src="data.mapUrl"
            title="Карта с треками похода"
            class="block h-64 w-full border-0 md:h-96"
            loading="lazy"
            referrerpolicy="no-referrer"
            data-test="tracks-map-frame"
          />
        </div>
        <p>
          <a
            :href="data.mapUrl"
            target="_blank"
            rel="noopener noreferrer"
            class="text-sm text-primary underline decoration-primary/40 underline-offset-2"
            data-test="tracks-map-link"
          >
            Открыть треки на nakarte.me
          </a>
        </p>
      </div>

      <p
        v-else-if="approvedCount === 0 && !data.canAdd"
        class="text-sm text-muted"
        data-test="tracks-map-empty"
      >
        Автор похода ещё не оставил треки.
      </p>

      <!--
        Форма добавления: имя и ссылка. Принимаются только http(s)
        и домены nakarte.me / tracks.nakarte.me; текст ошибки приходит
        с сервера и показывается как есть.
      -->
      <form
        v-if="data.canAdd"
        class="flex flex-col gap-2 rounded-xl border border-border bg-field/40 p-3"
        data-test="tracks-add"
        @submit.prevent="addTrack"
      >
        <div class="grid gap-2 md:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_auto]">
          <input
            ref="nameInput"
            v-model="name"
            type="text"
            maxlength="120"
            placeholder="Имя трека — «Пешая часть»"
            class="w-full rounded-xl border border-border bg-surface px-3 py-2 text-base text-text transition-colors focus:border-primary focus:outline-none"
            data-test="tracks-add-name"
          />
          <input
            v-model="url"
            type="url"
            maxlength="2000"
            placeholder="https://nakarte.me/#m=…&nktl=…"
            class="w-full rounded-xl border border-border bg-surface px-3 py-2 text-base text-text transition-colors focus:border-primary focus:outline-none"
            data-test="tracks-add-url"
          />
          <button
            type="submit"
            class="cursor-pointer rounded-xl bg-primary px-4 py-2 text-sm font-medium text-white transition-opacity disabled:cursor-not-allowed disabled:opacity-50"
            :disabled="isSaving"
            data-test="tracks-add-submit"
          >
            {{ isSaving ? 'Добавляем…' : 'Добавить трек' }}
          </button>
        </div>

        <p class="text-[11px] text-muted">
          Ссылка — «Copy link for tracks» из nakarte.me. После добавления
          можно сразу добавить ещё: автор похода оставит нужные.
        </p>

        <p v-if="actionError" class="text-sm text-red-600" data-test="tracks-add-error">
          {{ actionError }}
        </p>
      </form>

      <p
        v-else-if="actionError"
        class="text-sm text-red-600"
        data-test="tracks-add-error"
      >
        {{ actionError }}
      </p>

      <p
        v-if="tracks.length === 0"
        class="text-sm text-muted"
        data-test="tracks-empty"
      >
        Треков пока нет.
      </p>

      <ul v-else class="flex flex-col gap-3" data-test="tracks-list">
        <li
          v-for="track in tracks"
          :key="track.id"
          class="flex flex-col gap-2 rounded-xl border border-border bg-field/40 p-3"
          data-test="track-item"
        >
          <div class="flex flex-wrap items-start justify-between gap-2">
            <div class="flex min-w-0 flex-col gap-1">
              <a
                :href="track.nakarteUrl"
                target="_blank"
                rel="noopener noreferrer"
                class="text-base font-medium text-text underline decoration-border underline-offset-2 transition-colors hover:text-primary"
                data-test="track-name"
              >
                {{ track.name }}
              </a>

              <div class="flex flex-wrap items-center gap-1.5 text-[11px] text-muted">
                <span
                  v-if="movementLabel(track)"
                  class="rounded-full border border-border bg-surface px-2 py-0.5"
                  data-test="track-movement"
                >
                  {{ movementLabel(track) }}
                </span>

                <span
                  v-if="track.approvedAt === null"
                  class="rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-amber-800"
                  data-test="track-pending"
                >
                  ждёт решения автора
                </span>
                <span
                  v-else
                  class="rounded-full border border-emerald-300 bg-emerald-50 px-2 py-0.5 text-emerald-800"
                  data-test="track-approved"
                >
                  оставлен
                </span>

                <span class="inline-flex items-center gap-1" data-test="track-author">
                  <UserAvatar
                    :src="track.author.avatarUrl"
                    :alt="track.author.displayName"
                    :size="16"
                  />
                  {{ track.author.displayName }}
                </span>
              </div>
            </div>

            <div v-if="data.canManage" class="flex flex-wrap items-center gap-2">
              <button
                v-if="track.approvedAt === null"
                type="button"
                class="cursor-pointer rounded-xl bg-primary px-3 py-1.5 text-xs font-medium text-white transition-opacity"
                data-test="track-approve"
                @click="approveTrack(track)"
              >
                Оставить
              </button>

              <button
                type="button"
                class="cursor-pointer rounded-xl border border-border bg-surface px-3 py-1.5 text-xs text-text transition-colors hover:border-primary"
                data-test="track-edit"
                @click="startEdit(track)"
              >
                {{ track.description === null ? 'Описание' : 'Править' }}
              </button>

              <button
                type="button"
                class="cursor-pointer text-xs text-muted underline transition-colors hover:text-red-600"
                data-test="track-delete"
                @click="removeTrack(track)"
              >
                {{ confirmingDeleteId === track.id ? 'Точно удалить?' : 'Удалить' }}
              </button>
            </div>
          </div>

          <div
            v-if="track.description"
            class="markdown text-sm text-text"
            data-test="track-description"
            v-html="descriptionHtml(track)"
          />

          <!--
            Правка автора похода: описание — чат с объектами, без дат,
            изображений и смайликов. Способ перемещения — фиксированный
            список; пустое значение — «ещё не выбран».
          -->
          <div
            v-if="data.canManage && editingId === track.id"
            class="flex flex-col gap-2 border-t border-border pt-2"
            data-test="track-editor"
          >
            <MarkdownEditor
              v-model="draftDescription"
              placeholder="Как прошли: перевалы, броды, объекты"
              label="Описание трека"
              :min-height="'7rem'"
              data-test="track-editor-body"
            />

            <label class="flex flex-wrap items-center gap-2 text-xs text-muted">
              Способ перемещения
              <select
                v-model="draftMovement"
                class="rounded-xl border border-border bg-surface px-3 py-1.5 text-sm text-text focus:border-primary focus:outline-none"
                data-test="track-editor-movement"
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
                class="cursor-pointer rounded-xl bg-primary px-3 py-1.5 text-xs font-medium text-white transition-opacity disabled:opacity-50"
                :disabled="isTrackSaving"
                data-test="track-editor-save"
                @click="saveEdit(track)"
              >
                {{ isTrackSaving ? 'Сохраняем…' : 'Сохранить' }}
              </button>
              <button
                type="button"
                class="cursor-pointer text-xs text-muted underline"
                data-test="track-editor-cancel"
                @click="cancelEdit"
              >
                Отмена
              </button>
            </div>
          </div>
        </li>
      </ul>
    </template>
  </section>
</template>

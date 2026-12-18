<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'

import { ApiError } from '@/api/errors'
import { apiDownload } from '@/api/client'
import { listObjectsByIds } from '@/api/objects'
import {
  approveTripTrack,
  createTripTrack,
  createTripTrackFromGpx,
  deleteTripTrack,
  getTripTracks,
  updateTripTrack,
} from '@/api/tracks'
import GeoObjectPicker from '@/components/ui/GeoObjectPicker.vue'
import UserAvatar from '@/components/ui/UserAvatar.vue'
import {
  extractObjectIds,
  markdownToHtml,
  objectToken,
  type MentionLinks,
  type MentionNames,
} from '@/utils/markdown'
import type { GeoObject } from '@/types/trips'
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
 * похода принимает трек или удаляет его. Принятый — на карте.
 *
 * С 14.12.2026 тот же экран показывает треки планируемого похода:
 * `phase` приходит с сервера. У `planned` фазу публикует только
 * организатор (`canAdd`/`canManage`), гости и участники видят список,
 * карту и скачивают GPX; подпись «как скачать» (`showDownloadHint`) —
 * только участникам. После завершения сервер отдаёт `result`, и экран
 * снова прячет список от гостя, как 12.12.2026.
 *
 * Уточнения владельца 12.12.2026:
 *
 * - секция **сворачиваемая**, как «Альманах», и без счётчика в заголовке;
 * - статусы: «на рассмотрении» и «принят», кнопка — «Принимаем»;
 * - **трек автора похода принимается сразу**: он сам решает;
 * - **объекты на треке** — не рассказ, а список объектов: поле добавления
 *   и крестик удаления, без свободного текста. Указывает и автор трека,
 *   и автор похода; способ перемещения ставит только автор похода;
 * - карта открывается со свёрнутой панелью слоёв (`min` в ссылке).
 *
 * Права приходят с сервера: `canAdd` — участник может добавить (кроме
 * приглашённого и отказавшегося), `canManage` — смотрящий автор похода,
 * `canEdit` у строки — можно указать объекты (автор трека или автор похода).
 * Экран правила не повторяет: кнопку, которая ответит 403, не показываем.
 *
 * Карта — один фрейм nakarte со всеми принятыми треками: `mapUrl` собирает
 * сервер, потому что разбор `nktl` и склейка списка — его работа, а не
 * шаблона. Непринятые треки на карту не попадают.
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
  /**
   * Цель похода — чтобы «Открыть nakarte.me» открывался на ней (12.12.2026).
   *
   * У объекта есть координаты и масштаб карточки; если их нет, кнопка
   * открывает nakarte как раньше.
   */
  goalObjectId?: string | null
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

/**
 * Добавление файлом GPX/KML/KMZ (12.12.2026; KML/KMZ с 16.12.2026).
 *
 * Файл сначала **выбирается**, а не уходит сразу: имя трека, объекты
 * и способ перемещения задаются в той же форме, и только ОК заводит трек
 * (`uploadGpx` → `addTrack`). Имя берётся из поля, а не из файла, — решение
 * заказчика 12.12.2026.
 */
const gpxInput = ref<HTMLInputElement | null>(null)
const gpxFile = ref<File | null>(null)
/** Источник нового трека: файл или ссылка — как радиокнопки в «Тропах». */
const source = ref<'file' | 'link'>('file')

/**
 * Объекты и способ перемещения нового трека (12.12.2026).
 *
 * Блок появляется, как только выбран способ добавления — файл или ссылка.
 * Объекты указывает автор трека (права `canEdit` появятся у него после
 * создания), способ перемещения — только автор похода (`canManage`).
 */
const addObjects = ref<string[]>([])
const addMovement = ref<TrackMovementType | ''>('')

/** Правка объектов на треке и способа перемещения. */
const editingId = ref<string | null>(null)
const draftObjects = ref<string[]>([])
const draftMovement = ref<TrackMovementType | ''>('')
const isTrackSaving = ref(false)

/**
 * Секция сворачиваемая (12.12.2026). Состояние — в том же ключе
 * `localStorage`, что у «Гостевого чата» и «Альманаха»; пишем только своё
 * значение `tracks`, объединяя с прочитанным, — секции не затирают
 * состояние друг друга.
 */
const isOpen = ref(false)
const storageKey = `ph.tripGuestView.open.${props.tripId}`

/** Удаление в два шага: первый клик спрашивает, второй удаляет. */
const confirmingDeleteId = ref<string | null>(null)

/** Имена и адреса объектов для описаний: токены `[[object:N]]`. */
const names = ref<MentionNames>({})
const links = ref<MentionLinks>({})

const tracks = computed<TripTrack[]>(() => data.value?.tracks ?? [])

/**
 * Гость итоговых треков — не участник и не автор похода (12.12.2026):
 * он видит только миникарту, без формы и списка. У планируемого похода
 * гость видит и список, и скачивание (14.12.2026): треки публичны,
 * а подпись «как скачать» — только участникам.
 */
const isResultGuest = computed(
  () =>
    data.value !== null &&
    data.value.phase === 'result' &&
    !data.value.canAdd &&
    !data.value.canManage,
)

/**
 * Пустая секция «Треки» у незавершённого похода (15.12.2026).
 *
 * Заказчик: если организатор ещё не добавил ни одного планируемого трека,
 * гостям и участникам секция не нужна — смотреть в ней нечего. Организатору
 * её оставляем: в ней его форма «Добавить трек», иначе первый трек некуда
 * добавить. Признак организатора — `canManage` от сервера: права экран
 * не повторяет. Завершённый поход живёт по прежним правилам: там секция
 * показывает итоговые треки и прячется только у гостя без карты.
 */
const hideEmptyPlanned = computed(
  () =>
    data.value?.phase === 'planned' &&
    tracks.value.length === 0 &&
    data.value.canManage !== true,
)

/** «⋯» скрывает всё, кроме миникарты, — как у Альманаха. */
const toolsHidden = ref(false)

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

/**
 * Трек добавлен «любым способом» — есть файл или ссылка (12.12.2026).
 *
 * С 15.12.2026 форма не прячет объекты, способ и ОК до выбора источника:
 * все поля живут в корне секции, а ошибки подсвечиваются, как только
 * человек начал заполнение. Источник при этом один из двух: выбран файл
 * или введена ссылка.
 */
const sourceChosen = computed(() =>
  source.value === 'file'
    ? gpxFile.value !== null
    : url.value.trim().length > 0,
)

/**
 * Объекты нужны итоговым трекам — по ним ищут; у планируемого трека
 * организатор задаёт линию и способ перемещения (решение 15.12.2026).
 */
const showObjects = computed(() => data.value?.phase === 'result')

/** Заполнение началось: показать незаполненные обязательные поля. */
const formStarted = computed(
  () =>
    sourceChosen.value ||
    name.value.trim().length > 0 ||
    addObjects.value.length > 0 ||
    addMovement.value !== '',
)

const nameMissing = computed(
  () => formStarted.value && name.value.trim().length === 0,
)

const sourceMissing = computed(
  () => formStarted.value && !sourceChosen.value,
)

/**
 * Пустые объекты и способ перемещения — не запрет: по модели они
 * необязательны. Но после начала заполнения их пустота видна, чтобы
 * человек решал осознанно (подсветка мягче, чем у обязательных полей).
 */
const objectsMissing = computed(
  () =>
    formStarted.value &&
    showObjects.value &&
    addObjects.value.length === 0,
)

const movementMissing = computed(
  () =>
    formStarted.value &&
    data.value?.canManage === true &&
    addMovement.value === '',
)

/**
 * ОК активна, только когда заполнено имя и выбран один из способов
 * (заказчик 12.12.2026). Имя — обязательное поле и для файла: трек
 * заводится под ним, а не под именем `.gpx`.
 */
const canSubmit = computed(
  () => name.value.trim().length > 0 && sourceChosen.value && !isSaving.value,
)

/**
 * Добавить трек — ОК формы (12.12.2026).
 *
 * Порядок: создать одним из двух способов, затем дописать объекты
 * и (автору похода) способ перемещения. `updateTripTrack` — тот же путь,
 * что у правки готового трека, поэтому правила прав не дублируются.
 */
async function addTrack(): Promise<void> {
  if (!canSubmit.value) return

  actionError.value = null
  isSaving.value = true

  const trackName = name.value.trim()
  const knownIds = new Set(tracks.value.map((track) => track.id))

  try {
    const created =
      source.value === 'file' && gpxFile.value
        ? await createTripTrackFromGpx(props.tripId, trackName, gpxFile.value)
        : await createTripTrack(props.tripId, {
            name: trackName,
            nakarteUrl: url.value.trim(),
          })

    data.value = created

    // Новый трек — тот, которого не было до создания: сервер возвращает
    // список целиком, и сравнивать по имени нельзя (две «Пеших части» —
    // законная ситуация).
    const added = created.tracks.find((track) => !knownIds.has(track.id))
    const patch: {
      description?: string | null
      movementType?: TrackMovementType | null
    } = {}

    // У планируемого трека объектов нет — поле скрыто и не отправляется.
    if (showObjects.value && addObjects.value.length > 0) {
      patch.description = addObjects.value.map(objectToken).join(' ')
    }

    if (data.value.canManage && addMovement.value !== '') {
      patch.movementType = addMovement.value
    }

    if (added && Object.keys(patch).length > 0) {
      data.value = await updateTripTrack(props.tripId, added.id, patch)
    }

    resetForm()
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

/** Очистить форму после ОК: следующий трек начинается с чистого листа. */
function resetForm(): void {
  name.value = ''
  url.value = ''
  gpxFile.value = null
  source.value = 'file'
  addObjects.value = []
  addMovement.value = ''
}

/** Открыть выбор файла GPX/KML: имя уже введено, дальше — сам файл. */
function pickGpx(): void {
  actionError.value = null
  gpxInput.value?.click()
}

/**
 * Выбрать файл GPX/KML/KMZ (12.12.2026; KML/KMZ с 16.12.2026).
 *
 * Файл **не отправляется сразу**: сначала имя, объекты и способ, потом ОК.
 * Выбор ссылки и файла взаимоисключающий — иначе непонятно, что именно
 * заводить.
 */
function onGpxPicked(event: Event): void {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  // input чистим сразу: повторный выбор того же файла должен работать.
  input.value = ''
  if (!file) return

  actionError.value = null
  source.value = 'file'
  gpxFile.value = file
  url.value = ''
}

/** Убрать выбранный файл, не отправляя форму. */
function clearGpx(): void {
  gpxFile.value = null
}

/** Источник один: переключение радиокнопки очищает поле другого способа. */
watch(source, (value) => {
  if (value === 'file') url.value = ''
  else gpxFile.value = null
})

/** Объект в новый трек: имя из справочника запоминаем сразу. */
function addFormObject(object: GeoObject): void {
  if (addObjects.value.includes(object.id)) return

  addObjects.value = [...addObjects.value, object.id]
  names.value = { ...names.value, [objectToken(object.id)]: object.name }
  if (object.url) {
    links.value = { ...links.value, [objectToken(object.id)]: object.url }
  }
}

function removeFormObject(id: string): void {
  addObjects.value = addObjects.value.filter((item) => item !== id)
}

/** Принять трек — одобрить. Сервер идемпотентен, повтор безопасен. */
async function approveTrack(track: TripTrack): Promise<void> {
  actionError.value = null

  try {
    data.value = await approveTripTrack(props.tripId, track.id)
  } catch (problem) {
    actionError.value =
      problem instanceof ApiError
        ? problem.message
        : 'Не удалось принять трек. Попробуй ещё раз.'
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

/**
 * Скачать сохранённый GPX трека (12.12.2026).
 *
 * Файл лежит у нас в хранилище, поэтому скачивание не зависит от nakarte.
 * Имя для сохранения — наше имя трека: в самом файле оно тоже наше.
 */
async function downloadTrack(track: TripTrack): Promise<void> {
  actionError.value = null

  try {
    const blob = await apiDownload(`/trips/${props.tripId}/tracks/${track.id}/gpx`)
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

/** Открыть правку объектов: черновик из токенов текущего трека. */
function startEdit(track: TripTrack): void {
  editingId.value = track.id
  draftObjects.value = extractObjectIds(track.description ?? '')
  draftMovement.value = track.movementType ?? ''
  actionError.value = null
}

function cancelEdit(): void {
  editingId.value = null
  draftObjects.value = []
  draftMovement.value = ''
}

/**
 * Добавить объект в черновик: тот же токен, что у остальных описаний
 * в проекте. Имя запоминаем сразу — иначе чип показывал бы «объект 49»
 * до следующего чтения справочника.
 */
function addDraftObject(object: GeoObject): void {
  if (draftObjects.value.includes(object.id)) return

  draftObjects.value = [...draftObjects.value, object.id]
  names.value = { ...names.value, [objectToken(object.id)]: object.name }
  if (object.url) {
    links.value = { ...links.value, [objectToken(object.id)]: object.url }
  }
}

/** Убрать объект из черновика: крестик на чипе. */
function removeDraftObject(id: string): void {
  draftObjects.value = draftObjects.value.filter((item) => item !== id)
}

/** Подпись объекта в редакторе: из справочника, а не «объект 49». */
function objectLabel(id: string): string {
  return names.value[objectToken(id)] ?? `объект ${id}`
}

/**
 * Сохранить объекты на треке.
 *
 * Текст не пишем вовсе: описание — это только список объектов, как решил
 * владелец 12.12.2026. Пустой список — `null`. Способ перемещения
 * отправляем только автор похода: участнику сервер ответит 403.
 */
async function saveEdit(track: TripTrack): Promise<void> {
  if (isTrackSaving.value) return

  actionError.value = null
  isTrackSaving.value = true

  try {
    const patch: {
      description?: string | null
      movementType?: TrackMovementType | null
    } = {}

    if (showObjects.value) {
      const description = draftObjects.value.map(objectToken).join(' ')
      patch.description = description === '' ? null : description
    }

    if (data.value?.canManage) {
      patch.movementType =
        draftMovement.value === '' ? null : draftMovement.value
    }

    data.value = await updateTripTrack(props.tripId, track.id, patch)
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

/**
 * «Открыть nakarte.me» — на цели похода (12.12.2026). Масштаб и координаты
 * берём из карточки объекта; если их нет — nakarte с раскрытой панелью
 * треков. `min=2/1/1/1` оставляет открытым только список треков.
 */
const goalCenter = ref<{ lat: number; lng: number; zoom: number } | null>(null)

const nakarteLoadUrl = computed(() => {
  const center = goalCenter.value
  const hash = center
    ? `m=${center.zoom}/${center.lat}/${center.lng}&min=2/1/1/1`
    : 'min=2/1/1/1'

  return `https://nakarte.me/#${hash}`
})

async function resolveGoalCenter(): Promise<void> {
  const id = props.goalObjectId
  if (!id) return

  try {
    const [object] = await listObjectsByIds([id])
    if (object?.latitude == null || object.longitude == null) return

    goalCenter.value = {
      lat: object.latitude,
      lng: object.longitude,
      zoom: object.mapScale ?? (object.coordSource === 'scheme' ? 12 : 13),
    }
  } catch {
    // Нет справочника — откроем nakarte без центра: это подсказка, не данные.
  }
}

function readOpenState(): boolean {
  try {
    const raw = window.localStorage.getItem(storageKey)
    if (!raw) return false

    const parsed = JSON.parse(raw) as Record<string, unknown>
    return parsed.tracks === true
  } catch {
    return false
  }
}

function writeOpenState(open: boolean): void {
  try {
    const raw = window.localStorage.getItem(storageKey)
    const parsed = raw ? (JSON.parse(raw) as Record<string, unknown>) : {}
    window.localStorage.setItem(
      storageKey,
      JSON.stringify({ ...parsed, tracks: open }),
    )
  } catch {
    // Приватный режим или переполненное хранилище: свёрнутость — удобство.
  }
}

function onToggle(event: Event): void {
  const details = event.target as HTMLDetailsElement
  isOpen.value = details.open
  writeOpenState(details.open)
}

onMounted(() => {
  isOpen.value = readOpenState()
  void load()
  void resolveGoalCenter()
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
    void resolveGoalCenter()
  },
)
</script>

<template>
  <details
    v-if="(data === null || !isResultGuest || data.mapUrl) && !hideEmptyPlanned"
    :open="isResultGuest ? true : isOpen"
    class="rounded-2xl border border-border bg-surface"
    data-test="tracks-section"
    @toggle="onToggle"
  >
    <summary
      class="relative cursor-pointer select-none px-4 py-3 text-sm font-medium text-text"
    >
      <span class="inline-block max-w-full truncate align-bottom">Треки</span>

      <!--
        «⋯» как у Альманаха (12.12.2026): скрывает форму и список, оставляя
        только миникарту. Гостю кнопка не нужна — у него и так только карта.
      -->
      <button
        v-if="data && !isResultGuest"
        type="button"
        class="absolute right-3 top-1/2 -translate-y-1/2 cursor-pointer rounded-lg border border-border bg-white px-1.5 py-0.5 text-xs text-muted transition-colors hover:border-primary hover:text-text"
        :aria-expanded="!toolsHidden"
        :aria-label="toolsHidden ? 'Показать треки' : 'Скрыть всё, кроме карты'"
        :title="toolsHidden ? 'Показать треки' : 'Скрыть всё, кроме карты'"
        data-test="tracks-tools-toggle"
        @click.prevent.stop="toolsHidden = !toolsHidden"
      >
        ⋯
      </button>
    </summary>

    <div class="flex flex-col gap-4 border-t border-border px-4 py-4">

    <p v-if="isLoading && data === null" class="text-sm text-muted" data-test="tracks-loading">
      Открываем треки…
    </p>

    <p v-else-if="error" class="text-sm text-muted" data-test="tracks-error">{{ error }}</p>

    <template v-else-if="data">
      <!--
        Карта похода: один фрейм nakarte со всеми принятыми треками.
        Непринятые на карту не попадают, поэтому у участника карта
        появляется после решения автора похода; панель слоёв свёрнута
        параметром `min` в ссылке.

        `:key` обязателен (12.12.2026): смена одного только hash — это
        переход внутри того же документа, и nakarte не перезагружается,
        а **добавляет** новые треки к уже загруженным. Отсюда были дубли
        при принятии второго трека. Новый key пересоздаёт iframe, документ
        загружается с нуля и показывает ровно принятые треки.
      -->
      <div v-if="data.mapUrl" class="flex flex-col gap-2" data-test="tracks-map">
        <div class="overflow-hidden rounded-xl border border-border bg-white">
          <iframe
            :key="data.mapUrl"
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

      <!--
        Всё, кроме карты, видят только участники и автор похода; «⋯»
        скрывает и это. Гость видит только миникарту (12.12.2026).
      -->
      <template v-if="!isResultGuest && !toolsHidden">
      <!--
        «Добавить трек» — сворачиваемая секция (15.12.2026): внутри формы
        имя, выбор трека (GPX-файл или ссылка — два взаимоисключающих
        способа), способ перемещения и ОК. Объекты есть только у итоговых
        треков. После начала заполнения пустые поля подсвечиваются: имя и
        источник — красным, способ — мягким янтарным. ОК активна только при
        заполненном имени и выбранном источнике.
      -->
      <details
        v-if="data.canAdd"
        class="rounded-xl border border-border bg-field/40"
        data-test="tracks-add-section"
      >
        <summary
          class="cursor-pointer select-none px-4 py-3 text-sm font-medium text-text"
        >
          Добавить трек
        </summary>

        <form
          class="flex flex-col gap-3 border-t border-border p-3"
          data-test="tracks-add"
          @submit.prevent="addTrack"
        >
        <label class="flex flex-col gap-1 text-xs text-muted">
          Имя трека
          <input
            ref="nameInput"
            v-model="name"
            type="text"
            maxlength="120"
            placeholder="«Пешая часть»"
            class="w-full rounded-xl border bg-surface px-3 py-2 text-base text-text transition-colors focus:outline-none"
            :class="nameMissing ? 'border-red-400 focus:border-red-500' : 'border-border focus:border-primary'"
            :aria-invalid="nameMissing"
            data-test="tracks-add-name"
          />
          <span
            v-if="nameMissing"
            class="text-[11px] text-red-600"
            data-test="tracks-add-name-missing"
          >
            Укажи имя трека
          </span>
        </label>

        <!--
          Файл или ссылка — одна операция выбора трека (15.12.2026):
          способы взаимоисключающие, внутри один блок «Трек».
        -->
        <div
          class="flex flex-col gap-2 rounded-xl border bg-surface p-3 transition-colors"
          :class="sourceMissing ? 'border-red-400' : 'border-border'"
          data-test="tracks-add-source"
        >
          <span class="text-xs text-muted">Трек</span>

          <p
            v-if="sourceMissing"
            class="text-[11px] text-red-600"
            data-test="tracks-source-missing"
          >
            Выбери файл или вставь ссылку
          </p>

          <div
            class="flex flex-wrap gap-4 text-sm text-text"
            data-test="tracks-add-source-options"
          >
            <label class="inline-flex cursor-pointer items-center gap-1.5">
              <input
                v-model="source"
                type="radio"
                value="file"
                class="accent-primary"
                data-test="tracks-add-source-file"
              />
              GPX/KMZ-файл
            </label>
            <label class="inline-flex cursor-pointer items-center gap-1.5">
              <input
                v-model="source"
                type="radio"
                value="link"
                class="accent-primary"
                data-test="tracks-add-source-link"
              />
              Ссылка nakarte
            </label>
          </div>

          <div
            v-if="source === 'file'"
            class="flex flex-wrap items-center gap-2"
            data-test="tracks-add-file"
          >
            <button
              type="button"
              class="cursor-pointer rounded-xl border border-primary bg-surface px-4 py-2 text-sm font-medium text-primary transition-colors hover:bg-primary hover:text-white disabled:cursor-not-allowed disabled:opacity-50"
              :disabled="isSaving"
              data-test="tracks-add-gpx"
              @click="pickGpx"
            >
              Выбрать GPX/KMZ-файл
            </button>
            <input
              ref="gpxInput"
              type="file"
              accept=".gpx,.kml,.kmz,application/gpx+xml,application/vnd.google-earth.kml+xml,application/vnd.google-earth.kmz,text/xml"
              class="hidden"
              data-test="tracks-gpx-input"
              @change="onGpxPicked"
            />
            <span
              v-if="gpxFile"
              class="inline-flex max-w-full items-center gap-2 rounded-full border border-border bg-surface px-2 py-0.5 text-[11px] text-text"
              data-test="tracks-gpx-selected"
            >
              <span class="min-w-0 truncate">{{ gpxFile.name }}</span>
              <button
                type="button"
                class="cursor-pointer text-muted transition-colors hover:text-red-600"
                aria-label="Убрать выбранный файл"
                data-test="tracks-gpx-clear"
                @click="clearGpx"
              >
                ×
              </button>
            </span>
          </div>

          <div
            v-if="source === 'link'"
            class="flex flex-col gap-2"
            data-test="tracks-add-link"
          >
            <label class="flex flex-col gap-1 text-xs text-muted">
              Ссылка nakarte.me
              <input
                v-model="url"
                type="url"
                maxlength="2000"
                placeholder="https://nakarte.me/#m=…&nktl=…"
                class="w-full rounded-xl border border-border bg-surface px-3 py-2 text-base text-text transition-colors focus:border-primary focus:outline-none"
                data-test="tracks-add-url"
              />
            </label>

            <div class="flex flex-col gap-2 text-[11px] text-muted" data-test="tracks-hint">
              <a
                :href="nakarteLoadUrl"
                target="_blank"
                rel="noopener noreferrer"
                class="self-start rounded-xl border border-primary bg-surface px-3 py-1.5 text-xs font-medium text-primary transition-colors hover:bg-primary hover:text-white"
                data-test="tracks-nakarte"
              >
                Открыть nakarte.me
              </a>
              <p>
                На панели в правом нижнем углу выбери «Open file» (значок папки),
                загрузи файл с треком. Далее через Menu (гамбургер) «Copy link for
                visible track» — ссылка скопирована в буфер обмена. Возвращайся
                на сайт и вставляй ссылку в поле для ссылки (Ctrl+V).
              </p>
              <p>
                Перед загрузкой нового трека удали старые из списка: иначе они
                попадут в ссылку, и на общей карте трек задвоится.
              </p>
            </div>
          </div>
        </div>

        <!--
          Объекты нужны только итоговым трекам: по ним ищут. У планируемого
          трека организатор задаёт линию и способ перемещения (15.12.2026).
          Пустые объекты и способ подсвечиваются мягко: по модели они
          необязательны.
        -->
        <div
          v-if="showObjects"
          class="flex flex-col gap-2 rounded-xl border bg-surface p-3 transition-colors"
          :class="objectsMissing ? 'border-amber-300 bg-amber-50/40' : 'border-border'"
          data-test="tracks-add-details"
        >
          <span class="text-xs text-muted">Объекты на треке</span>

          <div class="flex flex-wrap items-center gap-1.5">
            <span
              v-for="id in addObjects"
              :key="id"
              class="inline-flex items-center gap-1 rounded-full border border-border bg-field px-2 py-0.5 text-xs text-text"
              data-test="tracks-add-object"
            >
              {{ objectLabel(id) }}
              <button
                type="button"
                class="cursor-pointer px-0.5 text-muted transition-colors hover:text-red-600"
                :aria-label="`Убрать объект ${objectLabel(id)}`"
                data-test="tracks-add-object-remove"
                @click="removeFormObject(id)"
              >
                ×
              </button>
            </span>

            <span
              v-if="addObjects.length === 0"
              class="text-xs text-muted"
              data-test="tracks-add-objects-empty"
            >
              Объектов пока нет.
            </span>
          </div>

          <div data-test="tracks-add-objects-picker">
            <GeoObjectPicker
              placeholder="Укажи объекты на треке"
              @select="addFormObject"
            />
          </div>
        </div>

        <label
          v-if="data.canManage"
          class="flex flex-wrap items-center gap-2 text-xs text-muted"
        >
          Способ перемещения
          <select
            v-model="addMovement"
            class="rounded-xl border bg-surface px-3 py-1.5 text-sm text-text focus:outline-none"
            :class="movementMissing ? 'border-amber-300 focus:border-amber-400' : 'border-border focus:border-primary'"
            data-test="tracks-add-movement"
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

        <div>
          <button
            type="submit"
            class="cursor-pointer rounded-xl bg-primary px-4 py-2 text-sm font-medium text-white transition-opacity disabled:cursor-not-allowed disabled:opacity-50"
            :disabled="!canSubmit"
            data-test="tracks-add-submit"
          >
            {{ isSaving ? 'Добавляем…' : 'ОК' }}
          </button>
        </div>

          <p v-if="actionError" class="text-sm text-red-600" data-test="tracks-add-error">
            {{ actionError }}
          </p>
        </form>
      </details>

      <p
        v-if="!data.canAdd && actionError"
        class="text-sm text-red-600"
        data-test="tracks-add-error"
      >
        {{ actionError }}
      </p>

      <!--
        Подпись «как скачать трек» (14.12.2026): только участникам
        планируемого похода. Гость тоже может скачать GPX, но подписи
        ему не показываем.
      -->
      <p
        v-if="data.showDownloadHint"
        class="text-xs text-muted"
        data-test="tracks-download-hint"
      >
        Как скачать трек: нажми «Скачать GPX» у нужного трека — файл .gpx
        откроется в навигаторе или на карте.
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
                v-if="track.nakarteUrl"
                :href="track.nakarteUrl"
                target="_blank"
                rel="noopener noreferrer"
                class="text-base font-medium text-text underline decoration-border underline-offset-2 transition-colors hover:text-primary"
                data-test="track-name"
              >
                {{ track.name }}
              </a>
              <span
                v-else
                class="text-base font-medium text-text"
                data-test="track-name"
              >
                {{ track.name }}
              </span>

              <div class="flex flex-wrap items-center gap-1.5 text-[11px] text-muted">
                <span
                  v-if="movementLabel(track)"
                  class="rounded-full border border-border bg-surface px-2 py-0.5"
                  data-test="track-movement"
                >
                  {{ movementLabel(track) }}
                </span>

                <!--
                  Статусы решения — только у итоговых треков: планируемый
                  публикует сам организатор, «на рассмотрении» у него быть
                  не может (14.12.2026).
                -->
                <span
                  v-if="data.phase === 'result' && track.approvedAt === null"
                  class="rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-amber-800"
                  data-test="track-pending"
                >
                  на рассмотрении
                </span>
                <span
                  v-else-if="data.phase === 'result'"
                  class="rounded-full border border-emerald-300 bg-emerald-50 px-2 py-0.5 text-emerald-800"
                  data-test="track-approved"
                >
                  принят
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

            <div
              v-if="data.canManage || track.canEdit || track.hasGpx"
              class="flex flex-wrap items-center gap-2"
            >
              <button
                v-if="data.phase === 'result' && data.canManage && track.approvedAt === null"
                type="button"
                class="cursor-pointer rounded-xl bg-primary px-3 py-1.5 text-xs font-medium text-white transition-opacity"
                data-test="track-approve"
                @click="approveTrack(track)"
              >
                Принимаем
              </button>

              <button
                v-if="track.canEdit"
                type="button"
                class="cursor-pointer rounded-xl border border-border bg-surface px-3 py-1.5 text-xs text-text transition-colors hover:border-primary"
                data-test="track-edit"
                @click="startEdit(track)"
              >
                {{
                  data.phase === 'planned'
                    ? 'Способ'
                    : track.description === null
                      ? 'Объекты'
                      : 'Править объекты'
                }}
              </button>

              <button
                v-if="track.hasGpx"
                type="button"
                class="cursor-pointer rounded-xl border border-border bg-surface px-3 py-1.5 text-xs text-text transition-colors hover:border-primary"
                data-test="track-gpx"
                @click="downloadTrack(track)"
              >
                Скачать GPX
              </button>

              <button
                v-if="data.canManage"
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
            v-if="showObjects && track.description"
            class="markdown text-sm text-text"
            data-test="track-description"
            v-html="descriptionHtml(track)"
          />

          <!--
            Правка объектов на треке (12.12.2026): только список объектов —
            поле поиска и крестик. Текста здесь нет: описание трека — это
            «какие объекты на нём», а не рассказ. Способ перемещения видит
            и меняет только автор похода. У планируемого трека объектов нет
            (15.12.2026) — в редакторе остаётся только способ.
          -->
          <div
            v-if="track.canEdit && editingId === track.id"
            class="flex flex-col gap-2 border-t border-border pt-2"
            data-test="track-editor"
          >
            <template v-if="showObjects">
              <div class="flex flex-wrap items-center gap-1.5" data-test="track-editor-objects">
                <span
                  v-for="id in draftObjects"
                  :key="id"
                  class="inline-flex items-center gap-1 rounded-full border border-border bg-surface px-2 py-0.5 text-xs text-text"
                  data-test="track-editor-object"
                >
                  {{ objectLabel(id) }}
                  <button
                    type="button"
                    class="cursor-pointer px-0.5 text-muted transition-colors hover:text-red-600"
                    :aria-label="`Убрать объект ${objectLabel(id)}`"
                    data-test="track-editor-object-remove"
                    @click="removeDraftObject(id)"
                  >
                    ×
                  </button>
                </span>

                <span
                  v-if="draftObjects.length === 0"
                  class="text-xs text-muted"
                  data-test="track-editor-empty"
                >
                  Объектов пока нет.
                </span>
              </div>

              <div data-test="track-editor-picker">
                <GeoObjectPicker
                  placeholder="Укажи объекты на треке"
                  @select="addDraftObject"
                />
              </div>
            </template>

            <label
              v-if="data.canManage"
              class="flex flex-wrap items-center gap-2 text-xs text-muted"
            >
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
    </template>
    </div>
  </details>
</template>

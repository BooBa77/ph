<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { RouterLink, useRoute } from 'vue-router'

import {
  acceptGeoPhotoProposal,
  addGeoMessage,
  approveGeoObjectTrack,
  clearGeoChatPresence,
  closeGeoRiddle,
  createGeoObjectPoint,
  createGeoObjectTrack,
  declineGeoPhotoProposal,
  deleteGeoObjectOwn,
  downloadGeoGpx,
  downloadGeoKmz,
  downloadGeoLayered,
  editGeoObject,
  getGeoObject,
  getGeoStatus,
  listGeoForks,
  listGeoMessages,
  listGeoObjects,
  listGeoTypes,
  markGeoChatPresence,
  proposeGeoPhoto,
  rejectGeoObjectTrack,
  requestGeoDeletion,
  updateGeoObjectTrack,
  type GeoObjectEditPayload,
  type GeoTrackPayload,
} from '@/api/geo'
import { subscribeGeoEvents } from '@/api/events'
import GeoMap from '@/components/tracks/GeoMap.vue'
import GeoFilterPanel from '@/components/tracks/GeoFilterPanel.vue'
import GeoExportPanel from '@/components/tracks/GeoExportPanel.vue'
import GeoPointCreateForm from '@/components/tracks/GeoPointCreateForm.vue'
import GeoTrackPointsForm from '@/components/tracks/GeoTrackPointsForm.vue'
import GeoTrackNodesForm from '@/components/tracks/GeoTrackNodesForm.vue'
import { useGeoPointCreateForm } from '@/components/tracks/useGeoPointCreateForm'
import { useGeoTrackNodesForm } from '@/components/tracks/useGeoTrackNodesForm'
import { useGeoTrackPointsForm } from '@/components/tracks/useGeoTrackPointsForm'
import PhotoLightbox from '@/components/ui/PhotoLightbox.vue'
import UserAvatar from '@/components/ui/UserAvatar.vue'
import { useAuthStore } from '@/stores/auth'
import {
  NON_CREATABLE_LINE_TYPE_CODES,
  NON_CREATABLE_POINT_TYPE_CODES,
  defaultSelectedTypeCodes,
} from '@/utils/geo-tracks'
import { toSquarePhoto } from '@/utils/photo'
import {
  existingTrackSourcesFromFeatures,
  segmentsBBox,
  trackNetworkForTypeCode,
  type TrackForkSource,
  type TrackNetwork,
} from '@/utils/geo-track-merge'
import {
  buildPointKml,
  buildTrackKml,
  isZipFile,
  parseKmlFile,
  parseKmzFile,
  readKmzAttachment,
  type KmzPoint,
  type KmzPointEntry,
  type ParsedLocalTrack,
} from '@/utils/kmz'
import type {
  GeoBbox,
  GeoFeature,
  GeoForkMarker,
  GeoMessage,
  GeoSeason,
  GeoType,
} from '@/types/geo'

/** Кандидат в единственное фото объекта на форме. */
interface PhotoCandidate {
  key: string
  kind: 'existing' | 'manual' | 'file'
  name: string
  src: string
  /** Готовый квадрат (manual) или исходник из KMZ (file). */
  file?: File
  existingId?: string
  /** Ручное фото уже приведено к 400×400 на клиенте. */
  prepared: boolean
  /** `src` — временный object URL, его надо освободить. */
  revokeUrl: boolean
}

/** Геометрия, разобранная в браузере: на сервер уедет только она. */
interface ParsedFileGeometry {
  format: 'kmz' | 'kml'
  segments: KmzPoint[][]
  points: KmzPoint[]
}

/** Воспроизводимое аудио/видео выбранной точки (временный object URL). */
interface PointMediaItem {
  key: string
  kind: 'audio' | 'video'
  name: string
  src: string
}

/**
 * «Тропы» (15.12.2026; переименованы 16.12.2026) — карта и приёмка треков.
 *
 * Страница под `requiresAuth`: карта Leaflet с объектами текущего bbox,
 * скрываемый фильтр (линейные типы, точечные типы, «опубликовано»:
 * «Мною» и выбранные люди), карточка по клику (фото — в модалке, у трека —
 * длина, чат и флаг несоответствия треугольником), экспорт под картой
 * (один GPX/KMZ или послойный ZIP с чекбоксом «выгружать с фото»). Трек может добавить
 * любой участник и править его до утверждения; топограф утверждает трек,
 * отклоняет на проверке, правит семантику утверждённого и запрашивает его
 * удаление троим случайным топографам. В полноэкранном режиме те же инструменты —
 * фильтр, сворачиваемая секция добавления/правки объекта, «Скачать карту»
 * и карточка — доступны поверх карты и закрываются.
 *
 * **Данные — только по видимому окну.** Карта сообщает bbox при старте и
 * после каждого pan/zoom; страница перечитывает GeoJSON. Устаревшие ответы
 * отбрасываются номером запроса.
 *
 * **Семантика фильтра (17.12.2026)**: отмеченный тип показывается, снятый
 * скрыт; пустой набор типов значит «не показывать ничего». Пустой набор
 * авторов по-прежнему значит «все авторы». У «Лыжни» сезон: эта зима,
 * прошлая или все. Если сохранённого состояния нет — включаются все типы,
 * кроме «Лыжни» в межсезонье 01.06–07.11 (Иркутск).
 *
 * **Состояние** (центр/зум, фильтры, выбранный объект, полный экран)
 * хранится в sessionStorage с версией ключа и восстанавливается после
 * возврата и F5. Исчезнувший объект карточку не открывает.
 */
const EXPORT_LIMIT = 500
const STORAGE_KEY = 'ph.tracks.state.v1'

interface TracksMapView {
  bbox: GeoBbox
  center: [number, number]
  zoom: number
}

interface TracksState {
  version: 1
  view: TracksMapView | null
  types: string[]
  authors: string[]
  skiSeason: GeoSeason
  selectedObjectId: string | null
  fullscreen: boolean
}

function isBbox(value: unknown): value is GeoBbox {
  if (typeof value !== 'object' || value === null) return false
  const box = value as Record<string, unknown>
  return ['minLon', 'minLat', 'maxLon', 'maxLat'].every(
    (key) => typeof box[key] === 'number',
  )
}

function readTracksState(): TracksState | null {
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<TracksState>
    if (parsed.version !== 1) return null
    const view = parsed.view
    const validView =
      view !== null &&
      view !== undefined &&
      isBbox(view.bbox) &&
      Array.isArray(view.center) &&
      view.center.length === 2 &&
      view.center.every((item) => typeof item === 'number') &&
      typeof view.zoom === 'number'
        ? view
        : null
    const skiSeason: GeoSeason =
      parsed.skiSeason === 'previous' ||
      parsed.skiSeason === 'all' ||
      parsed.skiSeason === 'current'
        ? parsed.skiSeason
        : 'current'
    return {
      version: 1,
      view: validView,
      types: Array.isArray(parsed.types)
        ? parsed.types.filter((item): item is string => typeof item === 'string')
        : [],
      authors: Array.isArray(parsed.authors)
        ? parsed.authors.filter(
            (item): item is string => typeof item === 'string',
          )
        : [],
      skiSeason,
      selectedObjectId:
        typeof parsed.selectedObjectId === 'string'
          ? parsed.selectedObjectId
          : null,
      fullscreen: parsed.fullscreen === true,
    }
  } catch {
    return null
  }
}

/** Размер файла в баннере загрузки большого KMZ. */
function fileSizeLabel(size: number): string {
  if (size >= 1024 * 1024) return `${(size / 1024 / 1024).toFixed(1)} МБ`
  return `${Math.max(1, Math.round(size / 1024))} КБ`
}

/** Склонение «луча/лучей» после числа лучей развилки. */
function forkArmsWord(arms: number): string {
  return arms === 5 || arms === 6 ? 'лучей' : 'луча'
}

/** Склонение существительного после числительного: 1 точка, 2 точки, 5 точек. */
function pluralize(count: number, one: string, few: string, many: string): string {
  const mod10 = count % 10
  const mod100 = count % 100
  if (mod10 === 1 && mod100 !== 11) return one
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 10 || mod100 >= 20)) return few
  return many
}
/** Строка «На треке N точек» для секции точек трека. */
const trackPointsLabel = computed(() => {
  const count = trackPointsForm.drafts.length
  return `На треке ${count} ${pluralize(count, 'точка', 'точки', 'точек')}`
})

const auth = useAuthStore()
const route = useRoute()
const savedState = readTracksState()
const hasSavedState = savedState !== null
const restoredObjectId = savedState?.selectedObjectId ?? null

const types = ref<GeoType[]>([])
/** Выбранные коды типов; пусто — не показывать ничего. */
const selectedTypes = ref<string[]>(savedState?.types ?? [])
/** Пусто — все авторы. */
const selectedAuthors = ref<string[]>(savedState?.authors ?? [])
/** Сезон «Лыжни»: по умолчанию «эта зима». */
const skiSeason = ref<GeoSeason>(savedState?.skiSeason ?? 'current')
const typesLoaded = ref(false)
const features = ref<GeoFeature[]>([])
/** Развилки треков в окне карты (25.12.2026): X в круге поверх карты. */
const forkMarkers = ref<GeoForkMarker[]>([])
const selectedFork = ref<GeoForkMarker | null>(null)
const selectedFeature = ref<GeoFeature | null>(null)
const focusFeature = ref<GeoFeature | null>(null)
const loading = ref(false)
const loadError = ref<string | null>(null)
const exporting = ref(false)
const exportError = ref<string | null>(null)
const exportWithPhotos = ref(false)
const actionError = ref<string | null>(null)
const actionNotice = ref<string | null>(null)
const actionBusy = ref(false)

/** Карта на весь экран: состояние поднято сюда, чтобы фильтр и карточка были поверх. */
const fullscreen = ref(savedState?.fullscreen ?? false)
/** Цель Teleport формы существует только после монтирования страницы. */
const teleportReady = ref(false)
let previousBodyOverflow = ''

/** Модалка фото карточки. */
const lightboxSrc = ref<string | null>(null)
const lightboxAlt = ref('Фото')

/** Чат трека: только текст, новые сообщения сверху. */
const messages = ref<GeoMessage[]>([])
const messagesLoading = ref(false)
const messagesError = ref<string | null>(null)
const messageText = ref('')
const messageBusy = ref(false)
/** Флаг несоответствия следующего сообщения: топографам недоступен. */
const messageFlag = ref(false)
/** Запреты смотрящего: после 38 дизлайков чаты и предложение фото закрыты. */
const geoStatus = ref<{ banned: boolean; dislikes: number } | null>(null)
const photoProposalBusy = ref(false)
const proposalInput = ref<HTMLInputElement | null>(null)
const proposalActionId = ref<string | null>(null)
/** Редактор поля карточки, открытый шестерёнкой (только топограф). */
const fieldEditor = ref<'type' | 'description' | 'photo' | null>(null)
const editTypeCode = ref('')
const editDescription = ref('')
const editBusy = ref(false)
const editError = ref<string | null>(null)
/** Вопрос при отклонении: автор адекватный или конченый. */
const rejectQuestionOpen = ref(false)

/** Форма добавления/правки трека или точки. */
const formOpen = ref(false)
/** Сворачиваемая секция «Добавить или изменить объект» в полном экране. */
const objectSectionOpen = ref(true)
/** Секция формы: при открытии правки подкручиваем её в видимую область. */
const formSectionRef = ref<HTMLElement | null>(null)
/** Редактор поля карточки: к нему тоже привлекаем внимание при открытии. */
const fieldEditorRef = ref<HTMLElement | null>(null)
/** Секции фильтра и экспорта: при правке сворачиваем, чтобы не мешали. */
const filterOpen = ref(true)
const exportOpen = ref(true)
/** Подсветка открытой формы/редактора до первого наведения или фокуса. */
const formHighlighted = ref(false)
/** Форма только что открыта: секция один раз вспыхивает жёлтым. */
const openFormAttention = ref(false)
const fieldHighlighted = ref(false)
/** Сворачиваемые секции «Фото» и «Точки на треке» формы трека. */
const photosOpen = ref(true)
const trackPointsOpen = ref(true)
const trackNodesOpen = ref(true)
/** Трек уже создан при частичном сбое: осталось опубликовать точки. */
const publishedTrackFeature = ref<GeoFeature | null>(null)
const trackPublishedPoints = ref(0)
const trackPublishedForks = ref(0)
const formKind = ref<'track' | 'point'>('track')
const formMode = ref<'create' | 'edit'>('create')
const editingId = ref<string | null>(null)
const formSemanticOnly = ref(false)
const formTypeCode = ref('')
const formDescription = ref('')
const formDescriptionFromPoint = ref(false)
const formSource = ref<'file' | 'link'>('file')
const formLink = ref('')
const formFile = ref<File | null>(null)
const parsedFileGeometry = ref<ParsedFileGeometry | null>(null)
const parsedPointEntries = ref<KmzPointEntry[]>([])
/** Временные превью фото всех точек файла: индекс точки -> index фото -> URL. */
const pointEntryPreviews = ref<string[][]>([])
const selectedPointIndex = ref<number | null>(null)
const pointFocus = ref<KmzPoint | null>(null)
const pointMedia = ref<PointMediaItem[]>([])
const pointMediaLoading = ref(false)
const pointMediaError = ref<string | null>(null)
const photoCandidates = ref<PhotoCandidate[]>([])
const selectedPhotoKey = ref<string | null>(null)
const formFileParsing = ref(false)
const formFileError = ref<string | null>(null)
const formFileHasLine = ref(true)
const formError = ref<string | null>(null)
const formBusy = ref(false)
let photoKeySeq = 0
let localParseSeq = 0
let pointMediaSeq = 0
let pointMediaKeySeq = 0
let trackNodesSeq = 0

const mapView = ref<TracksMapView | null>(savedState?.view ?? null)
let currentBbox: GeoBbox | null = savedState?.view?.bbox ?? null
let requestSeq = 0
let messagesSeq = 0

const initialView = savedState?.view
  ? {
      center: savedState.view.center,
      zoom: savedState.view.zoom,
    }
  : null

const groups = computed(() => auth.user?.groups ?? [])
const isTopographer = computed(() => groups.value.includes('topographers'))
const isGeoBanned = computed(() => geoStatus.value?.banned === true)
const currentUser = computed(() =>
  auth.user
    ? {
        id: auth.user.id,
        displayName: auth.user.displayName ?? 'Я',
        avatarUrl: auth.user.avatarUrl ?? null,
      }
    : null,
)
/** Типы для формы создания линии: без «Маршрута» и «Похода». */
const lineTypes = computed(() =>
  types.value.filter(
    (type) =>
      type.geometryKind === 'line' &&
      !NON_CREATABLE_LINE_TYPE_CODES.includes(type.code),
  ),
)
/** Типы для шестерёнки типа: точка — точечные, линия — линейные. */
const editTypeOptions = computed(() =>
  selectedFeature.value?.geometry.type === 'Point'
    ? pointTypes.value
    : lineTypes.value,
)
/**
 * Типы для формы точки — все точечные, включая «Загадку», кроме служебных.
 * «Развилка» — объект трека, а не самостоятельная точка, и не предлагается.
 */
const pointTypes = computed(() =>
  types.value.filter(
    (type) =>
      type.geometryKind === 'point' &&
      !NON_CREATABLE_POINT_TYPE_CODES.includes(type.code),
  ),
)
const selectedPointEntry = computed(() =>
  selectedPointIndex.value === null
    ? null
    : parsedPointEntries.value[selectedPointIndex.value] ?? null,
)
const pointHasAudioVideo = computed(
  () =>
    formKind.value === 'point' &&
    selectedPointEntry.value !== null &&
    selectedPointEntry.value.audio.length + selectedPointEntry.value.video.length >
      0,
)
const canCloseRiddle = computed(
  () =>
    selectedFeature.value?.properties.type.code === 'riddle' &&
    selectedFeature.value.properties.author.id === auth.user?.id,
)
const selectedChatTitle = computed(() => {
  const feature = selectedFeature.value
  if (!feature) return 'Чат трека'
  if (feature.properties.type.code === 'riddle') return 'Чат загадки'
  return feature.geometry.type === 'Point' ? 'Чат точки' : 'Чат трека'
})
/**
 * «Поход» в «Тропах» (18.12.2026, шаг 7) — read-only представление
 * итогового трека завершённого похода. Своей проверки, чата, правки и
 * фото-предложений у него нет: карточка показывает имя похода, обложку,
 * даты, состав и ссылку на альманах.
 */
const selectedTrip = computed(
  () => selectedFeature.value?.properties.trip ?? null,
)
const isTripSelected = computed(() => selectedTrip.value !== null)
const selectedTripDates = computed(() => {
  const trip = selectedTrip.value
  if (!trip) return ''
  const start = trip.startsAt ? formatDate(trip.startsAt) : null
  const end = trip.endsAt ? formatDate(trip.endsAt) : null
  if (start && end) return start === end ? start : `${start} — ${end}`
  return start ?? end ?? 'даты не указаны'
})
const tooMany = computed(() => features.value.length > EXPORT_LIMIT)

const canEditSelected = computed(() => {
  const feature = selectedFeature.value
  if (!feature) return false
  if (feature.properties.trip) return false
  const review = feature.properties.review
  if (review === null) return false
  // Автор — только до утверждения; это касается и трека, и точки.
  // Топограф правит поля и фото шестерёнками карточки (18.12.2026,
  // шаг 6), а не общей формой.
  return (
    review.approvedAt === null &&
    feature.properties.author.id === auth.user?.id
  )
})

const canApproveSelected = computed(() => {
  const feature = selectedFeature.value
  if (!feature || !isTopographer.value) return false
  if (feature.properties.trip) return false
  const review = feature.properties.review
  return review !== null && review.approvedAt === null
})

/** Отклонить можно объект на проверке — и трек, и точку. */
const canRejectSelected = computed(() => {
  const feature = selectedFeature.value
  if (!feature || !isTopographer.value) return false
  if (feature.properties.trip) return false
  const review = feature.properties.review
  return review !== null && review.approvedAt === null
})

/** Утверждённый объект топограф помечает на удаление запросом троим. */
const canDeleteSelected = computed(() => {
  const feature = selectedFeature.value
  if (!feature || !isTopographer.value) return false
  if (feature.properties.trip) return false
  const review = feature.properties.review
  return review !== null && review.approvedAt !== null
})

/** Автор удаляет свой ещё не утверждённый объект без согласования. */
const canDeleteOwnSelected = computed(() => {
  const feature = selectedFeature.value
  if (!feature) return false
  if (feature.properties.trip) return false
  if (feature.properties.author.id !== auth.user?.id) return false
  const review = feature.properties.review
  return review === null || review.approvedAt === null
})

const selectedApproved = computed(
  () => selectedFeature.value?.properties.review?.approvedAt != null,
)
const selectedApprovedBy = computed(
  () => selectedFeature.value?.properties.review?.approvedBy ?? null,
)

/** Длина линии: только у не-точки; строка «840 м» / «1,2 км». */
const selectedLength = computed(() => {
  const feature = selectedFeature.value
  if (!feature || feature.geometry.type === 'Point') return null
  const meters = feature.properties.lengthMeters
  if (meters === null || meters === undefined) return null
  return formatLength(meters)
})

function formatLength(meters: number): string {
  if (meters < 1000) return `${Math.round(meters)} м`
  const km = meters / 1000
  const rounded = Math.round(km * 10) / 10
  return `${rounded.toFixed(1).replace('.', ',')} км`
}

function formatDate(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return date.toLocaleDateString('ru-RU', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  })
}

function formatDateTime(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return date.toLocaleString('ru-RU', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

const exportFormat = computed(() => (exportWithPhotos.value ? 'kmz' : 'gpx'))

function persistState(): void {
  try {
    const state: TracksState = {
      version: 1,
      view: mapView.value,
      types: [...selectedTypes.value],
      authors: [...selectedAuthors.value],
      skiSeason: skiSeason.value,
      selectedObjectId: selectedFeature.value?.id ?? null,
      fullscreen: fullscreen.value,
    }
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(state))
  } catch {
    // Приватный режим или переполненное хранилище: состояние — удобство.
  }
}

function openLightbox(url: string, alt: string): void {
  lightboxSrc.value = url
  lightboxAlt.value = alt
}

/** Добавить сообщение в открытый чат без дубля (API и SSE приносят одно). */
function addChatMessage(message: GeoMessage): void {
  if (messages.value.some((existing) => existing.id === message.id)) return
  messages.value = [message, ...messages.value].sort(
    (left, right) =>
      Date.parse(right.createdAt) - Date.parse(left.createdAt) ||
      Number(right.id) - Number(left.id),
  )
}

/** Загрузить чат выбранного трека; устаревший ответ отбрасываем. */
async function loadMessages(objectId: string): Promise<void> {
  const seq = ++messagesSeq
  const arrived = messages.value
  messages.value = []
  messagesError.value = null
  messagesLoading.value = true
  try {
    const list = await listGeoMessages(objectId)
    if (seq !== messagesSeq) return
    // Сообщения, пришедшие по SSE, пока грузился список, не теряем.
    const merged = [...list]
    for (const message of arrived) {
      if (!merged.some((existing) => existing.id === message.id)) {
        merged.push(message)
      }
    }
    messages.value = merged.sort(
      (left, right) =>
        Date.parse(right.createdAt) - Date.parse(left.createdAt) ||
        Number(right.id) - Number(left.id),
    )
  } catch (error) {
    if (seq !== messagesSeq) return
    messagesError.value =
      error instanceof Error ? error.message : 'Не удалось загрузить сообщения'
  } finally {
    if (seq === messagesSeq) messagesLoading.value = false
  }
}

async function sendMessage(): Promise<void> {
  const feature = selectedFeature.value
  const text = messageText.value.trim()
  if (
    !feature ||
    feature.properties.trip ||
    text === '' ||
    messageBusy.value ||
    isGeoBanned.value
  ) {
    return
  }

  messageBusy.value = true
  messagesError.value = null
  try {
    const created = messageFlag.value
      ? await addGeoMessage(feature.id, text, true)
      : await addGeoMessage(feature.id, text)
    if (selectedFeature.value?.id === feature.id) {
      addChatMessage(created)
      messageText.value = ''
      messageFlag.value = false
    }
  } catch (error) {
    messagesError.value =
      error instanceof Error ? error.message : 'Не удалось отправить сообщение'
  } finally {
    messageBusy.value = false
  }
}

/** Запреты смотрящего: после 38 дизлайков чаты и предложение фото закрыты. */
async function loadGeoStatus(): Promise<void> {
  try {
    geoStatus.value = await getGeoStatus()
  } catch {
    // Без ответа не закрываем интерфейс: сервер всё равно проверит запрет.
  }
}

/** Шестерёнка поля: открыть нужный редактор карточки (только топограф). */
function openFieldEditor(field: 'type' | 'description' | 'photo'): void {
  const feature = selectedFeature.value
  if (!feature || !isTopographer.value || feature.properties.trip) return
  if (fieldEditor.value === field) {
    closeFieldEditor()
    return
  }
  fieldEditor.value = field
  editError.value = null
  filterOpen.value = false
  exportOpen.value = false
  if (field === 'type') editTypeCode.value = feature.properties.type.code
  if (field === 'description') {
    editDescription.value = feature.properties.description ?? ''
  }
  revealFieldEditor()
}

function closeFieldEditor(): void {
  fieldEditor.value = null
  fieldHighlighted.value = false
  editError.value = null
}

/** Применить правку топографа и обновить карточку, карту и чат. */
async function applyObjectEdit(
  payload: GeoObjectEditPayload,
  close = true,
): Promise<void> {
  const feature = selectedFeature.value
  if (!feature || editBusy.value) return

  editBusy.value = true
  editError.value = null
  try {
    const updated = await editGeoObject(feature.id, payload)
    if (selectedFeature.value?.id === feature.id) {
      selectedFeature.value = updated
    }
    if (close) closeFieldEditor()
    await loadObjects()
    if (selectedFeature.value?.id === feature.id) {
      void loadMessages(feature.id)
    }
  } catch (error) {
    editError.value =
      error instanceof Error ? error.message : 'Не удалось сохранить правку'
  } finally {
    editBusy.value = false
  }
}

async function saveFieldEdit(): Promise<void> {
  const feature = selectedFeature.value
  if (!feature) return
  if (fieldEditor.value === 'type') {
    if (editTypeCode.value === '') return
    await applyObjectEdit({ typeCode: editTypeCode.value })
    return
  }
  if (fieldEditor.value === 'description') {
    await applyObjectEdit({ description: editDescription.value })
  }
}

async function onEditPhotoFile(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  await applyObjectEdit({ photo: file })
}

async function removePhotoByEdit(): Promise<void> {
  if (!selectedFeature.value?.properties.photos.length) return
  await applyObjectEdit({ removePhoto: true })
}

/** Пользователь предложил новое фото: одно фото и сообщение в чат. */
async function onProposalFileChange(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  const feature = selectedFeature.value
  if (!file || !feature || photoProposalBusy.value || isGeoBanned.value) return

  photoProposalBusy.value = true
  messagesError.value = null
  try {
    const created = await proposeGeoPhoto(feature.id, file)
    if (selectedFeature.value?.id === feature.id) addChatMessage(created)
  } catch (error) {
    messagesError.value =
      error instanceof Error ? error.message : 'Не удалось предложить фото'
  } finally {
    photoProposalBusy.value = false
  }
}

function triggerPhotoProposal(): void {
  if (isGeoBanned.value || photoProposalBusy.value) return
  proposalInput.value?.click()
}

/** Топограф выбрал «Выбрать эту» или «Нет» у предложения в чате. */
async function decideProposal(
  message: GeoMessage,
  accept: boolean,
): Promise<void> {
  const feature = selectedFeature.value
  const proposal = message.photoProposal
  if (!feature || !proposal || !proposal.canDecide || proposalActionId.value) {
    return
  }

  proposalActionId.value = proposal.id
  messagesError.value = null
  try {
    if (accept) {
      const updated = await acceptGeoPhotoProposal(feature.id, proposal.id)
      if (selectedFeature.value?.id === feature.id) {
        selectedFeature.value = updated
      }
      await loadObjects()
    } else {
      await declineGeoPhotoProposal(feature.id, proposal.id)
    }
    if (selectedFeature.value?.id === feature.id) {
      await loadMessages(feature.id)
    }
  } catch (error) {
    messagesError.value =
      error instanceof Error
        ? error.message
        : 'Не удалось обработать предложение'
  } finally {
    proposalActionId.value = null
  }
}

/** Перечитать объекты окна: выбранные типы, авторы и сезон «Лыжни». */
async function loadObjects(): Promise<void> {
  if (!typesLoaded.value || !currentBbox) return

  const bbox = currentBbox
  const codes = [...selectedTypes.value]
  const authors = [...selectedAuthors.value]
  const season = skiSeason.value
  const seq = ++requestSeq

  loading.value = true
  loadError.value = null

  try {
    // Развилки — отдельный слой: их сбой не должен ломать карту объектов.
    const [result, forks] = await Promise.all([
      listGeoObjects(bbox, codes, authors, season),
      listGeoForks(bbox).catch(() => []),
    ])
    if (seq !== requestSeq) return

    features.value = result.features
    forkMarkers.value = forks
    if (selectedFork.value !== null) {
      const found = forks.find((fork) => fork.id === selectedFork.value?.id)
      selectedFork.value = found ?? null
    }
  } catch (error) {
    if (seq !== requestSeq) return

    features.value = []
    forkMarkers.value = []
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

function onViewChange(view: TracksMapView): void {
  mapView.value = view
  currentBbox = view.bbox
}

function onSelect(feature: GeoFeature): void {
  selectedFeature.value = feature
  selectedFork.value = null
  focusFeature.value = null
  actionError.value = null
  actionNotice.value = null
  fieldEditor.value = null
  rejectQuestionOpen.value = false
  // У «Похода» своего чата нет (18.12.2026, шаг 7).
  if (!feature.properties.trip) void loadMessages(feature.id)
}

function closeCard(): void {
  selectedFeature.value = null
  selectedFork.value = null
  messagesSeq += 1
  messages.value = []
  messagesError.value = null
}

/**
 * Клик по развилке на карте или мини-карте: показываем её карточку.
 * Развилка — не гео-объект (`geo_track_forks`), поэтому карточку открываем
 * отдельно от карточки GeoFeature.
 */
function onSelectFork(fork: GeoForkMarker): void {
  selectedFeature.value = null
  selectedFork.value = fork
  focusFeature.value = null
  actionError.value = null
  actionNotice.value = null
  fieldEditor.value = null
  rejectQuestionOpen.value = false
  messagesSeq += 1
  messages.value = []
  messagesError.value = null
}

/**
 * Автор открыл чат своей загадки: пока карточка на экране, уведомление
 * «разгадка» не создаётся, а уже созданное снимается. Отметка продлевается
 * раз в десять секунд и живёт на сервере полминуты.
 */
let presenceTimer: ReturnType<typeof setInterval> | null = null
let presenceObjectId: string | null = null
/** Поток чата открытого объекта: SSE и, для сервера, присутствие смотрящего. */
let geoEventsStop: (() => void) | null = null

function stopChatPresence(): void {
  if (presenceTimer !== null) {
    clearInterval(presenceTimer)
    presenceTimer = null
  }
  if (presenceObjectId !== null) {
    const id = presenceObjectId
    presenceObjectId = null
    void clearGeoChatPresence(id).catch(() => undefined)
  }
}

function startChatPresence(id: string): void {
  stopChatPresence()
  presenceObjectId = id
  void markGeoChatPresence(id).catch(() => undefined)
  presenceTimer = setInterval(() => {
    if (document.visibilityState === 'visible') {
      void markGeoChatPresence(id).catch(() => undefined)
    }
  }, 10_000)
}

function stopGeoEvents(): void {
  if (geoEventsStop !== null) {
    geoEventsStop()
    geoEventsStop = null
  }
}

/** Перечитать выбранный объект: фото или поля изменил другой человек. */
async function refreshSelectedObject(id: string): Promise<void> {
  try {
    const feature = await getGeoObject(id)
    if (selectedFeature.value?.id === id) selectedFeature.value = feature
  } catch {
    // Объект уже удалён — карточку закроет другой путь; не шумим.
  }
}

function startGeoEvents(id: string): void {
  stopGeoEvents()
  geoEventsStop = subscribeGeoEvents(id, (event) => {
    if (event.geoObjectId !== selectedFeature.value?.id) return
    if (event.kind === 'message' && event.message) {
      addChatMessage(event.message as GeoMessage)
      return
    }
    if (event.kind === 'chat') {
      void loadMessages(id)
      return
    }
    if (event.kind === 'object') {
      void refreshSelectedObject(id)
    }
    if (event.kind === 'removed') {
      removeObjectFromScreen(id)
    }
  })
}

/**
 * Объект удалён другим человеком (отклонён на проверке, снят по запросу
 * и т.п.): убираем его с карты и закрываем открытую карточку. Карточка
 * исчезает и у того, кто отклонил трек из уведомления, а не только у
 * остальных смотрящих (20.12.2026).
 */
function removeObjectFromScreen(id: string): void {
  features.value = features.value.filter((feature) => feature.id !== id)
  if (focusFeature.value?.id === id) focusFeature.value = null
  if (selectedFeature.value?.id === id) {
    selectedFeature.value = null
    messagesSeq += 1
    messages.value = []
    messagesError.value = null
  }
}

watch(
  () => selectedFeature.value,
  (feature) => {
    stopChatPresence()
    stopGeoEvents()
    messageFlag.value = false
    fieldEditor.value = null
    editError.value = null
    rejectQuestionOpen.value = false
    if (feature && !feature.properties.trip) {
      // Открытие карточки — это и есть «человек видит объект»: поток
      // сообщает серверу присутствие и приносит чужие сообщения чата.
      startGeoEvents(feature.id)
    }
    if (
      feature &&
      feature.properties.type.code === 'riddle' &&
      feature.properties.author.id === auth.user?.id
    ) {
      startChatPresence(feature.id)
    }
  },
)

/**
 * Неотправленный текст чата принадлежит открытому объекту. При переходе
 * на другой объект (и при закрытии карточки) поле очищается, чтобы
 * сообщение не ушло не в тот чат (20.12.2026).
 */
watch(
  () => selectedFeature.value?.id ?? null,
  () => {
    messageText.value = ''
  },
)

/**
 * Автор потерял право правки (объект утвердили) — «Редактировать»
 * исчезает, а открытая форма правки закрывается. Объект приходит по SSE
 * из `startGeoEvents` (19.12.2026).
 */
watch(canEditSelected, (canEdit) => {
  if (canEdit) return
  if (
    !formOpen.value ||
    formMode.value !== 'edit' ||
    editingId.value === null ||
    editingId.value !== selectedFeature.value?.id
  ) {
    return
  }
  closeForm()
})

function toggleFullscreen(): void {
  fullscreen.value = !fullscreen.value
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key !== 'Escape' || !fullscreen.value) return
  // Модалка фото закрывается сама и не должна заодно сворачивать карту.
  if (lightboxSrc.value !== null) return
  toggleFullscreen()
}

async function loadTypes(): Promise<void> {
  try {
    const list = await listGeoTypes()
    types.value = list
    typesLoaded.value = true
    if (!hasSavedState) {
      selectedTypes.value = defaultSelectedTypeCodes(list)
    } else {
      // Удалённый из справочника тип в состоянии не оставляем.
      const known = new Set(list.map((type) => type.code))
      selectedTypes.value = selectedTypes.value.filter((code) =>
        known.has(code),
      )
    }
    if (currentBbox) await loadObjects()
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
    actionNotice.value = null
    void loadMessages(feature.id)
  } catch {
    // Ссылка из уведомления могла устареть: трек уже снят.
  }
}

/** Восстановить выбранный объект без перелёта карты и без ошибки, если его уже нет. */
async function restoreFeatureById(id: string): Promise<void> {
  if (!/^\d{1,18}$/.test(id)) return
  try {
    const feature = await getGeoObject(id)
    selectedFeature.value = feature
    actionError.value = null
    actionNotice.value = null
    void loadMessages(feature.id)
  } catch {
    // Объекта больше нет — карточку не открываем.
    if (selectedFeature.value?.id === id) selectedFeature.value = null
    persistState()
  }
}

onMounted(async () => {
  window.addEventListener('keydown', onKeydown)
  // После монтирования цель Teleport уже в документе: если страница
  // восстановилась сразу в полном экране, форма переедет в левую панель.
  teleportReady.value = true
  void loadGeoStatus()
  await loadTypes()
  const queryObject = route.query.object
  if (typeof queryObject === 'string') await openFeatureById(queryObject)
  else if (restoredObjectId !== null) {
    await restoreFeatureById(restoredObjectId)
  }
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown)
  document.body.style.overflow = previousBodyOverflow
  clearAllPhotoCandidates()
  stopChatPresence()
  stopGeoEvents()
  clearPointMedia()
  trackPointsForm.reset()
})

watch(fullscreen, (value) => {
  if (value) {
    previousBodyOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
  } else {
    document.body.style.overflow = previousBodyOverflow
  }
  // Полный экран пересоздаёт форму через `Teleport`: вспышку открытия
  // заново не запускаем, даже если анимация ещё не успела закончиться.
  openFormAttention.value = false
})

watch(
  [
    () => selectedTypes.value.join(','),
    () => selectedAuthors.value.join(','),
    skiSeason,
  ],
  () => {
    if (typesLoaded.value) void loadObjects()
    persistState()
  },
)

watch(
  [
    selectedTypes,
    selectedAuthors,
    skiSeason,
    fullscreen,
    mapView,
    () => selectedFeature.value?.id ?? null,
  ],
  () => persistState(),
  { deep: true },
)

watch(
  () => route.query.object,
  (value) => {
    if (typeof value === 'string') void openFeatureById(value)
  },
)

// Фото из файла привязано к источнику: при смене файла/ссылки оно
// очищается, а добавленные вручную фото остаются.
watch(formSource, () => {
  clearFileSource()
})

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 0)
}

function stampNow(): string {
  const now = new Date()
  const pad = (value: number): string => String(value).padStart(2, '0')
  return (
    `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}` +
    `${pad(now.getHours())}${pad(now.getMinutes())}`
  )
}

async function exportSingle(): Promise<void> {
  if (
    !currentBbox ||
    tooMany.value ||
    exporting.value ||
    !typesLoaded.value
  ) {
    return
  }

  exporting.value = true
  exportError.value = null

  try {
    const bbox = currentBbox
    const codes = [...selectedTypes.value]
    const authors = [...selectedAuthors.value]
    const season = skiSeason.value
    if (exportWithPhotos.value) {
      const blob = await downloadGeoKmz(bbox, codes, authors, true, season)
      triggerDownload(blob, 'peakhunter-geo-objects.kmz')
    } else {
      const blob = await downloadGeoGpx(bbox, codes, authors, season)
      triggerDownload(blob, 'peakhunter-geo-objects.gpx')
    }
  } catch (error) {
    exportError.value =
      error instanceof Error
        ? error.message
        : 'Не удалось скачать файл'
  } finally {
    exporting.value = false
  }
}

async function exportLayered(): Promise<void> {
  if (
    !currentBbox ||
    tooMany.value ||
    exporting.value ||
    !typesLoaded.value
  ) {
    return
  }

  exporting.value = true
  exportError.value = null

  try {
    const blob = await downloadGeoLayered(
      currentBbox,
      [...selectedTypes.value],
      [...selectedAuthors.value],
      exportFormat.value,
      exportWithPhotos.value,
      skiSeason.value,
    )
    triggerDownload(blob, `ph_${stampNow()}.zip`)
  } catch (error) {
    exportError.value =
      error instanceof Error
        ? error.message
        : 'Не удалось скачать архив'
  } finally {
    exporting.value = false
  }
}

function addPhotoCandidate(candidate: Omit<PhotoCandidate, 'key'>): string {
  const key = `photo-${++photoKeySeq}`
  photoCandidates.value.push({ ...candidate, key })
  return key
}

function releaseCandidateUrl(candidate: PhotoCandidate): void {
  if (candidate.revokeUrl) URL.revokeObjectURL(candidate.src)
}

/** Освободить все временные превью и забыть кандидатов. */
function clearAllPhotoCandidates(): void {
  for (const candidate of photoCandidates.value) {
    releaseCandidateUrl(candidate)
  }
  photoCandidates.value = []
  selectedPhotoKey.value = null
}

/** Убрать только фото из файла; ручные и текущее фото остаются. */
function clearFilePhotoCandidates(): void {
  for (const candidate of photoCandidates.value) {
    if (candidate.kind === 'file') releaseCandidateUrl(candidate)
  }
  photoCandidates.value = photoCandidates.value.filter(
    (candidate) => candidate.kind !== 'file',
  )
  if (
    selectedPhotoKey.value !== null &&
    !photoCandidates.value.some(
      (candidate) => candidate.key === selectedPhotoKey.value,
    )
  ) {
    selectedPhotoKey.value = null
  }
}

/** Освободить временные аудио/видео выбранной точки. */
function clearPointMedia(): void {
  pointMediaSeq += 1
  for (const item of pointMedia.value) {
    URL.revokeObjectURL(item.src)
  }
  pointMedia.value = []
  pointMediaLoading.value = false
  pointMediaError.value = null
}

/** Освободить превью фото всех точек файла. */
function clearPointEntryPreviews(): void {
  for (const urls of pointEntryPreviews.value) {
    for (const url of urls) URL.revokeObjectURL(url)
  }
  pointEntryPreviews.value = []
}

/** Сбросить разобранные точки и их описание (фото из файла чистит вызывающий). */
function clearPointFileState(): void {
  clearPointMedia()
  clearPointEntryPreviews()
  parsedPointEntries.value = []
  selectedPointIndex.value = null
  pointFocus.value = null
  if (formDescriptionFromPoint.value) {
    formDescription.value = ''
    formDescriptionFromPoint.value = false
  }
}

/** Сменить/очистить файл: фото и точки из него уходят, ручные фото остаются. */
function clearFileSource(): void {
  localParseSeq += 1
  clearFilePhotoCandidates()
  clearPointFileState()
  trackPointsForm.reset()
  trackNodesForm.reset()
  formFile.value = null
  parsedFileGeometry.value = null
  formFileParsing.value = false
  formFileError.value = null
  formFileHasLine.value = true
}

function lineSegmentsOf(geometry: ParsedFileGeometry): KmzPoint[][] {
  if (geometry.segments.length > 0) return geometry.segments
  return geometry.points.length >= 2 ? [geometry.points] : []
}

/** Описание точки из KML: имя отдельной строкой, затем текст описания. */
function pointDescription(entry: KmzPointEntry): string {
  const parts: string[] = []
  if (entry.name.trim() !== '') parts.push(entry.name.trim())
  if (entry.description.trim() !== '') parts.push(entry.description.trim())
  return parts.join('\n\n')
}

function resetForm(kind: 'track' | 'point' = 'track'): void {
  localParseSeq += 1
  pointForm.reset()
  trackPointsForm.reset()
  trackNodesForm.reset()
  clearPointMedia()
  clearFilePhotoCandidates()
  clearAllPhotoCandidates()
  formKind.value = kind
  formTypeCode.value =
    (kind === 'point' ? pointTypes.value[0]?.code : lineTypes.value[0]?.code) ??
    ''
  formDescription.value = ''
  formDescriptionFromPoint.value = false
  formSource.value = 'file'
  formLink.value = ''
  formFile.value = null
  parsedFileGeometry.value = null
  clearPointEntryPreviews()
  parsedPointEntries.value = []
  selectedPointIndex.value = null
  pointFocus.value = null
  formFileParsing.value = false
  formFileError.value = null
  formFileHasLine.value = true
  formError.value = null
  formSemanticOnly.value = false
  photosOpen.value = true
  trackPointsOpen.value = true
  trackNodesOpen.value = true
  publishedTrackFeature.value = null
  trackPublishedPoints.value = 0
  trackPublishedForks.value = 0
}

/** Показать открытую секцию формы: в полном экране — прокрутить левую панель. */
function revealFormSection(highlight = false): void {
  if (highlight) formHighlighted.value = false
  void nextTick(() => {
    formSectionRef.value?.scrollIntoView?.({ block: 'nearest' })
    if (highlight) formHighlighted.value = true
  })
}

/** Подсветить редактор поля и подкрутить карточку к нему. */
function revealFieldEditor(): void {
  fieldHighlighted.value = false
  void nextTick(() => {
    fieldEditorRef.value?.scrollIntoView?.({ block: 'nearest' })
    fieldHighlighted.value = true
  })
}

/** Закончилась анимация привлечения внимания к секции формы. */
function onFormAttentionEnd(): void {
  formHighlighted.value = false
  openFormAttention.value = false
}

function openCreateForm(): void {
  if (isGeoBanned.value) return
  formMode.value = 'create'
  editingId.value = null
  openFormAttention.value = false
  resetForm('track')
  // Секции фильтра и экспорта сворачиваем, чтобы карта и форма не мешали.
  filterOpen.value = false
  exportOpen.value = false
  objectSectionOpen.value = true
  formOpen.value = true
  // Как у «Новой точки»: один раз жёлтая заливка и плавно к обычному фону.
  void nextTick(() => {
    openFormAttention.value = true
  })
  revealFormSection()
}

/** «Добавить точку»: только импорт KMZ/KML или ссылка nakarte. */
function openCreatePointForm(): void {
  if (isGeoBanned.value) return
  formMode.value = 'create'
  editingId.value = null
  resetForm('point')
  // Форма новой точки теперь занимает много места, а точки из KMZ видны на
  // карте: фильтр и экспорт сразу сворачиваем, чтобы карта оставалась на экране.
  filterOpen.value = false
  exportOpen.value = false
  objectSectionOpen.value = true
  formOpen.value = true
  // Один раз вспыхиваем жёлтым и плавно возвращаемся к обычному фону секции.
  openFormAttention.value = false
  void nextTick(() => {
    openFormAttention.value = true
  })
  revealFormSection()
}

function openEditForm(feature: GeoFeature): void {
  formMode.value = 'edit'
  editingId.value = feature.id
  openFormAttention.value = false
  objectSectionOpen.value = true
  // Секция правки в полном экране открывается в левой колонке: фильтр и
  // экспорт сверху только отвлекают, поэтому сворачиваем их.
  filterOpen.value = false
  exportOpen.value = false
  resetForm(feature.geometry.type === 'Point' ? 'point' : 'track')
  formTypeCode.value = feature.properties.type.code
  formDescription.value = feature.properties.description ?? ''
  const photo = feature.properties.photoItems[0]
  if (photo) {
    const key = addPhotoCandidate({
      kind: 'existing',
      name: 'Текущее фото',
      src: photo.url,
      existingId: photo.id,
      prepared: false,
      revokeUrl: false,
    })
    selectedPhotoKey.value = key
  }
  // Топограф правит утверждённый трек только семантикой: форму геометрии скрываем.
  formSemanticOnly.value =
    feature.properties.review?.approvedAt != null &&
    feature.properties.author.id !== auth.user?.id
  formOpen.value = true
  revealFormSection(true)
}

function closeForm(): void {
  formOpen.value = false
  formHighlighted.value = false
  openFormAttention.value = false
  formError.value = null
  resetForm()
}

function onCandidateChange(candidate: PhotoCandidate, event: Event): void {
  const checked = (event.target as HTMLInputElement).checked
  if (checked) selectedPhotoKey.value = candidate.key
  else if (selectedPhotoKey.value === candidate.key) selectedPhotoKey.value = null
}

type ParsedPhoto = ParsedLocalTrack['photos'][number]

/** Добавить картинки из файла кандидатами; вернуть ключ последнего. */
function addFilePhotoCandidates(photos: readonly ParsedPhoto[]): string | null {
  let lastKey: string | null = null
  for (const photo of photos) {
    const imageBytes = new Uint8Array(photo.data)
    const imageFile = new File([imageBytes], photo.name, { type: photo.mime })
    const preview = URL.createObjectURL(imageFile)
    lastKey = addPhotoCandidate({
      kind: 'file',
      name: photo.name,
      src: preview,
      file: imageFile,
      prepared: false,
      revokeUrl: true,
    })
  }
  return lastKey
}

/**
 * Дочитать аудио/видео выбранной точки и дать их проиграть в форме.
 * Байты не уходят на сервер: только временные object URL для плееров.
 */
async function loadPointMedia(entry: KmzPointEntry): Promise<void> {
  clearPointMedia()
  const file = formFile.value
  if (!file || entry.audio.length + entry.video.length === 0) return
  const seq = pointMediaSeq
  pointMediaLoading.value = true
  try {
    for (const ref of [...entry.audio, ...entry.video]) {
      if (seq !== pointMediaSeq) return
      const data = await readKmzAttachment(file, ref.path).catch(() => null)
      if (!data) continue
      const bytes = new Uint8Array(data)
      const blob = new Blob([bytes], { type: ref.mime })
      const src = URL.createObjectURL(blob)
      if (seq !== pointMediaSeq) {
        URL.revokeObjectURL(src)
        return
      }
      pointMedia.value.push({
        key: `media-${++pointMediaKeySeq}`,
        kind: ref.kind,
        name: ref.name,
        src,
      })
    }
  } catch (error) {
    if (seq === pointMediaSeq) {
      pointMediaError.value =
        error instanceof Error ? error.message : 'Не удалось прочитать медиа'
    }
  } finally {
    if (seq === pointMediaSeq) pointMediaLoading.value = false
  }
}

/**
 * Выбрать одну точку из файла: описание из KML, фото-кандидаты, медиа и
 * центрирование карты. Для точки с аудио/видео фото не добавляется.
 */
function selectPoint(index: number): void {
  const entry = parsedPointEntries.value[index]
  if (!entry) return
  selectedPointIndex.value = index
  pointFocus.value = { lat: entry.lat, lng: entry.lng }
  formDescription.value = pointDescription(entry)
  formDescriptionFromPoint.value = true
  clearFilePhotoCandidates()
  if (entry.audio.length + entry.video.length > 0) {
    // Ручные фото не трогаем: они не относятся к выбранной точке и просто
    // не отправляются, пока у точки есть аудио/видео.
    void loadPointMedia(entry)
    return
  }
  clearPointMedia()
  const lastKey = addFilePhotoCandidates(entry.photos)
  if (entry.photos.length === 1 && lastKey) {
    selectedPhotoKey.value = lastKey
  }
}

async function onFormFile(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0] ?? null
  input.value = ''
  if (!file) return

  clearFileSource()
  formFile.value = file
  formFileParsing.value = true
  const seq = ++localParseSeq
  try {
    let parsed: ParsedLocalTrack | null = null
    if ((await isZipFile(file)) || /\.kmz$/i.test(file.name)) {
      parsed = await parseKmzFile(file)
    } else if (/\.kml$/i.test(file.name)) {
      parsed = await parseKmlFile(file)
    }
    if (seq !== localParseSeq) return
    if (!parsed) {
      if (formKind.value === 'point') {
        formFileError.value = 'Для точки нужен KMZ/KML-файл'
      }
      return // GPX: геометрию разберёт сервер
    }

    const geometry: ParsedFileGeometry = {
      format: parsed.format,
      segments: parsed.segments,
      points: parsed.points,
    }
    parsedFileGeometry.value = geometry
    formFileHasLine.value = lineSegmentsOf(geometry).length > 0

    if (formKind.value === 'point') {
      parsedPointEntries.value =
        parsed.pointEntries ??
        parsed.points.map((point) => ({
          ...point,
          name: '',
          description: '',
          photos: [],
          audio: [],
          video: [],
        }))
      if (parsedPointEntries.value.length === 0) {
        formFileError.value =
          parsed.segments.length > 0
            ? 'В файле нет точки — это линия, а не точка'
            : 'В файле нет точки'
        return
      }
      clearPointEntryPreviews()
      pointEntryPreviews.value = parsedPointEntries.value.map((entry) =>
        entry.photos.map((photo) =>
          URL.createObjectURL(
            new Blob([new Uint8Array(photo.data)], { type: photo.mime }),
          ),
        ),
      )
      if (parsedPointEntries.value.length === 1) {
        selectPoint(0)
      }
      return
    }

    // У трека из KMZ/KML тоже могут быть точки: показываем их секциями
    // «Точки на треке», чтобы опубликовать вместе с треком (25.12.2026).
    if (formMode.value === 'create') {
      const entries: KmzPointEntry[] =
        parsed.pointEntries ??
        parsed.points.map((point) => ({
          ...point,
          name: '',
          description: '',
          photos: [],
          audio: [],
          video: [],
        }))
      trackPointsForm.setEntries(entries)
    }

    const lastKey = addFilePhotoCandidates(parsed.photos)
    // Одно фото в KMZ — как раньше, подставляем сразу; при нескольких
    // ждём, пока человек отметит нужное.
    if (parsed.photos.length === 1 && lastKey) {
      selectedPhotoKey.value = lastKey
    }
  } catch (error) {
    if (seq !== localParseSeq) return
    parsedFileGeometry.value = null
    formFileError.value =
      error instanceof Error ? error.message : 'Не удалось прочитать KMZ'
  } finally {
    if (seq === localParseSeq) formFileParsing.value = false
  }
}

async function onFormPhotos(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement
  const files = input.files ? [...input.files] : []
  input.value = ''
  if (files.length === 0) return

  // Общий формат фото — квадрат 400×400, как у походов и дневников:
  // клиент режет и поворачивает по EXIF, сервер пережмёт в WebP.
  const preparedFiles: File[] = []
  try {
    for (const file of files) {
      const square = await toSquarePhoto(file)
      preparedFiles.push(new File([square], file.name, { type: 'image/jpeg' }))
    }
  } catch (error) {
    formError.value =
      error instanceof Error ? error.message : 'Не удалось подготовить фото'
    return
  }

  let firstKey: string | null = null
  for (const file of preparedFiles) {
    const preview = URL.createObjectURL(file)
    const key = addPhotoCandidate({
      kind: 'manual',
      name: file.name,
      src: preview,
      file,
      prepared: true,
      revokeUrl: true,
    })
    if (!firstKey) firstKey = key
  }
  // Новые фото — первый отмечен; остальные можно выбрать галочкой.
  if (firstKey) selectedPhotoKey.value = firstKey
}

async function submitForm(): Promise<void> {
  if (formBusy.value) return
  formError.value = null
  const isPointForm = formKind.value === 'point'
  const isTrackCreate = !isPointForm && formMode.value === 'create'
  const trackPoints = isTrackCreate ? trackPointsForm : null
  const trackAlreadyPublished = publishedTrackFeature.value !== null

  if (formTypeCode.value === '') {
    formError.value = isPointForm ? 'Выберите тип точки' : 'Выберите тип трека'
    return
  }
  if (
    formMode.value === 'create' &&
    !formSemanticOnly.value &&
    !trackAlreadyPublished
  ) {
    if (formSource.value === 'file' && !formFile.value) {
      formError.value = isPointForm
        ? 'Выберите KMZ/KML-файл'
        : 'Выберите GPX/KMZ-файл'
      return
    }
    if (formSource.value === 'link' && formLink.value.trim() === '') {
      formError.value = 'Вставьте ссылку nakarte'
      return
    }
  }
  if (
    !trackAlreadyPublished &&
    !formSemanticOnly.value &&
    formSource.value === 'file'
  ) {
    if (formFileParsing.value) {
      formError.value = 'Файл ещё читается — подожди немного'
      return
    }
    if (isPointForm) {
      // При правке точки новый файл не обязателен: без него меняются
      // только тип, описание и фото, геометрия остаётся прежней.
      if (formFile.value !== null) {
        if (parsedPointEntries.value.length === 0) {
          formError.value =
            parsedFileGeometry.value !== null &&
            lineSegmentsOf(parsedFileGeometry.value).length > 0
              ? 'В файле нет точки — это линия, а не точка'
              : 'В файле нет точки'
          return
        }
        if (selectedPointEntry.value === null) {
          formError.value = 'Выберите одну точку из файла'
          return
        }
      }
    } else if (
      parsedFileGeometry.value !== null &&
      lineSegmentsOf(parsedFileGeometry.value).length === 0
    ) {
      formError.value = 'В KMZ нет линии трека — нужны хотя бы две точки.'
      return
    }
  }
  if (trackPoints !== null) {
    if (trackPoints.duplicateChecking) {
      formError.value = 'Проверяю, нет ли точек на карте — подожди немного'
      return
    }
    if (trackPoints.duplicateCheckError !== null) {
      formError.value = trackPoints.duplicateCheckError
      return
    }
  }
  if (isTrackCreate && !trackAlreadyPublished) {
    if (trackNodesForm.checking) {
      formError.value = 'Проверяю узлы трека — подожди немного'
      return
    }
    if (trackNodesForm.error !== null) {
      formError.value = trackNodesForm.error
      return
    }
    if (trackNodesForm.pendingCount > 0) {
      formError.value =
        'Выберите «соединить» или «не соединять» по каждому узлу трека'
      return
    }
  }

  let payload: GeoTrackPayload | null = null
  if (!trackAlreadyPublished) {
    payload = {
      typeCode: formTypeCode.value,
      description: formDescription.value,
    }
    if (!formSemanticOnly.value) {
      if (formSource.value === 'file') {
        if (isPointForm) {
          const entry = selectedPointEntry.value
          if (entry) {
            // На сервер едет только выбранная точка; медиа остаются в браузере.
            payload.file = new File([buildPointKml(entry)], 'point.kml', {
              type: 'application/vnd.google-earth.kml+xml',
            })
            payload.sourceFormat =
              parsedFileGeometry.value?.format ?? 'kml'
          }
        } else if (parsedFileGeometry.value !== null) {
          // Геометрию уже разобрал браузер: на сервер едет только она.
          // Узлы и длинные дубли учтены в `resolvedTrackSegments`.
          const segments =
            resolvedTrackSegments.value ??
            lineSegmentsOf(parsedFileGeometry.value)
          payload.file = new File(
            [buildTrackKml(segments)],
            'track.kml',
            { type: 'application/vnd.google-earth.kml+xml' },
          )
          payload.sourceFormat = parsedFileGeometry.value.format
        } else if (formFile.value) {
          payload.file = formFile.value
          if (/\.gpx$/i.test(formFile.value.name)) payload.sourceFormat = 'gpx'
        }
      } else if (formLink.value.trim() !== '') {
        payload.nakarteUrl = formLink.value
      }
    }

    // У точки с аудио/видео фото не добавляется даже из ручных кандидатов.
    if (!pointHasAudioVideo.value) {
      const selected =
        photoCandidates.value.find(
          (candidate) => candidate.key === selectedPhotoKey.value,
        ) ?? null
      if (selected && selected.kind !== 'existing') {
        try {
          let uploadFile: File | null = null
          if (selected.prepared && selected.file) {
            uploadFile = selected.file
          } else if (selected.file) {
            const square = await toSquarePhoto(selected.file)
            uploadFile = new File([square], selected.name, {
              type: 'image/jpeg',
            })
          }
          if (uploadFile) payload.photos = [uploadFile]
        } catch (error) {
          formError.value =
            error instanceof Error
              ? error.message
              : 'Не удалось подготовить фото'
          return
        }
      } else if (!selected) {
        const existing = photoCandidates.value.find(
          (candidate) => candidate.kind === 'existing',
        )
        if (existing?.existingId) {
          payload.removePhotoIds = [existing.existingId]
        }
      }
    }
  }

  formBusy.value = true
  try {
    if (formMode.value === 'create') {
      if (isPointForm) {
        const saved = await createGeoObjectPoint(payload!)
        formOpen.value = false
        resetForm()
        selectedFeature.value = saved
        focusFeature.value = saved
        actionNotice.value = null
        void loadMessages(saved.id)
        await loadObjects()
        return
      }

      // Трек и его точки/развилки публикуются вместе. Трек создаётся
      // первым; при частичном сбое он остаётся опубликованным и повтор
      // отправляет только оставшиеся секции.
      let savedTrack = publishedTrackFeature.value
      if (!savedTrack) {
        savedTrack = await createGeoObjectTrack(payload!)
        publishedTrackFeature.value = savedTrack
      }
      const result =
        trackPoints !== null
          ? await trackPoints.publishRemaining(savedTrack.id)
          : { points: [], forks: 0, error: null }
      trackPublishedPoints.value += result.points.length
      trackPublishedForks.value += result.forks
      if (result.error !== null) {
        formError.value =
          `Трек опубликован. Опубликовано точек: ${trackPublishedPoints.value}, ` +
          `развилок: ${trackPublishedForks.value}. ` +
          `Не удалось сохранить следующую: ${result.error}`
        selectedFeature.value = savedTrack
        focusFeature.value = savedTrack
        actionNotice.value = null
        void loadMessages(savedTrack.id)
        await loadObjects()
        return
      }

      const points = trackPublishedPoints.value
      const forks = trackPublishedForks.value
      formOpen.value = false
      resetForm()
      selectedFeature.value = savedTrack
      focusFeature.value = savedTrack
      actionNotice.value =
        points + forks > 0
          ? `Опубликовано: трек, точек — ${points}, развилок — ${forks}.`
          : null
      void loadMessages(savedTrack.id)
      await loadObjects()
      return
    }

    const saved = await updateGeoObjectTrack(editingId.value!, payload!)
    formOpen.value = false
    resetForm()
    selectedFeature.value = saved
    focusFeature.value = saved
    actionNotice.value = null
    void loadMessages(saved.id)
    await loadObjects()
  } catch (error) {
    formError.value =
      error instanceof Error
        ? error.message
        : formKind.value === 'point'
          ? 'Не удалось сохранить точку'
          : 'Не удалось сохранить трек'
  } finally {
    formBusy.value = false
  }
}

/**
 * Часть точек из KMZ уже опубликована (успех или частичный сбой): показать
 * последнюю созданную и перечитать карту. Форму при частичном сбое не
 * закрываем — оставшиеся секции ждут исправления.
 */
async function onPointsCreated(created: GeoFeature[]): Promise<void> {
  const last = created[created.length - 1]
  if (!last) return
  selectedFeature.value = last
  focusFeature.value = last
  actionNotice.value = null
  void loadMessages(last.id)
  await loadObjects()
}

/** Все точки из KMZ опубликованы: закрыть форму и сообщить число точек. */
async function onPointsPublished(created: GeoFeature[]): Promise<void> {
  await onPointsCreated(created)
  actionNotice.value = `Опубликовано точек: ${created.length}.`
  formOpen.value = false
  resetForm()
}

/**
 * Состояние формы «Новая точка» живёт здесь, а не внутри компонента:
 * при переключении полного экрана форма переезжает через `Teleport` и
 * пересоздаётся, а черновые точки KMZ должны сохраниться.
 */
/**
 * Уже существующие на карте точки для жёсткого пропуска черновых.
 *
 * Берём один bbox по всем точкам файла с запасом в 1e-9 градуса и все
 * точечные типы (включая служебные): фильтры карты не должны влиять на
 * проверку, есть ли точка на этих же координатах. Точное сравнение
 * координат делает `useGeoPointCreateForm`.
 */
async function findExistingPointsForDrafts(
  points: readonly KmzPoint[],
): Promise<KmzPoint[]> {
  if (points.length === 0) return []
  const pointCodes = types.value
    .filter((type) => type.geometryKind === 'point')
    .map((type) => type.code)
  if (pointCodes.length === 0) return []

  const margin = 1e-9
  const lngs = points.map((point) => point.lng)
  const lats = points.map((point) => point.lat)
  const result = await listGeoObjects(
    {
      minLon: Math.min(...lngs) - margin,
      minLat: Math.min(...lats) - margin,
      maxLon: Math.max(...lngs) + margin,
      maxLat: Math.max(...lats) + margin,
    },
    pointCodes,
    [],
    'all',
  )
  return result.features.flatMap((feature) => {
    if (feature.geometry.type !== 'Point') return []
    const [lng, lat] = feature.geometry.coordinates
    return [{ lng, lat }]
  })
}

const pointForm = useGeoPointCreateForm({
  onCreated: onPointsCreated,
  onPublished: onPointsPublished,
  findExistingPoints: findExistingPointsForDrafts,
})
/** Секции точек трека в форме «Новый трек» (25.12.2026). */
const trackPointsForm = useGeoTrackPointsForm({
  findExistingPoints: findExistingPointsForDrafts,
  getSourceFile: () => formFile.value,
  getSourceFormat: () => parsedFileGeometry.value?.format ?? 'kml',
})
/** Секции «Узлы трека»: контакты нового трека с существующими (25.12.2026). */
const trackNodesForm = useGeoTrackNodesForm()
/** Контекст нового трека для мини-карт узлов и проверки точек-развилок. */
const trackContextFeatures = ref<GeoFeature[]>([])
const trackContextForks = ref<GeoForkMarker[]>([])
const nodeMapFeatures = computed(() =>
  trackContextFeatures.value.length > 0
    ? trackContextFeatures.value
    : features.value,
)
const nodeMapForks = computed(() =>
  trackContextForks.value.length > 0 ? trackContextForks.value : forkMarkers.value,
)

/** Сбросить контекст существующих треков и развилок новой формы. */
function clearTrackContext(network: TrackNetwork): void {
  trackContextFeatures.value = []
  trackContextForks.value = []
  trackPointsForm.setExistingForks([], [], network)
}

/**
 * Найти контакты нового трека с существующими одной сети и длинные дубли.
 *
 * Ищем только линейные объекты той же сети (`main`/`ski`): лыжня не
 * привязывается к обычной дороге и наоборот. Существующие треки не
 * меняются — результат нужен только для формы и правки геометрии нового.
 * В тот же контекст попадают точки-развилки: если новая точка-развилка
 * лежит в круге существующей развилки своей сети, она не публикуется.
 */
async function detectTrackNodes(): Promise<void> {
  const geometry = parsedFileGeometry.value
  const network = trackNetworkForTypeCode(formTypeCode.value)
  if (
    !formOpen.value ||
    formKind.value !== 'track' ||
    formMode.value !== 'create' ||
    geometry === null
  ) {
    trackNodesSeq += 1
    trackNodesForm.reset()
    clearTrackContext(network)
    return
  }
  const segments = lineSegmentsOf(geometry)
  if (segments.length === 0) {
    trackNodesSeq += 1
    trackNodesForm.reset()
    clearTrackContext(network)
    return
  }

  const seq = ++trackNodesSeq
  const lineCodes = lineTypes.value
    .filter((type) => trackNetworkForTypeCode(type.code) === network)
    .map((type) => type.code)
  if (lineCodes.length === 0) {
    trackNodesForm.setSource(segments, [], [], network)
    clearTrackContext(network)
    return
  }

  trackNodesForm.checking = true
  trackNodesForm.error = null
  try {
    // В bbox входят и точки трека: развилка у точки может быть за пределами
    // самой линии, а её тоже надо проверить на существующую развилку.
    const pointProbes = trackPointsForm.drafts.map((draft) => [
      { lat: draft.entry.lat, lng: draft.entry.lng },
    ])
    const bbox = segmentsBBox([...segments, ...pointProbes], 0.002)
    const [collection, forks] = await Promise.all([
      listGeoObjects(bbox, lineCodes, [], 'all'),
      listGeoForks(bbox).catch(() => [] as GeoForkMarker[]),
    ])
    if (seq !== trackNodesSeq) return
    const sources = existingTrackSourcesFromFeatures(
      collection.features,
      network,
    )
    const known = new Set(sources.map((source) => source.id))
    const loadedForkMarkers = forks.filter((fork) =>
      known.has(fork.trackId),
    )
    const forkSources: TrackForkSource[] = loadedForkMarkers.map((fork) => ({
      id: fork.id,
      trackId: fork.trackId,
      lat: fork.lat,
      lng: fork.lng,
    }))
    trackContextFeatures.value = collection.features
    trackContextForks.value = loadedForkMarkers
    trackPointsForm.setExistingForks(sources, forkSources, network)
    trackNodesForm.setSource(segments, sources, forkSources, network)
  } catch (error) {
    if (seq !== trackNodesSeq) return
    trackNodesForm.setSource(segments, [], [], network)
    clearTrackContext(network)
    trackNodesForm.error =
      error instanceof Error
        ? error.message
        : 'Не удалось найти узлы трека'
  } finally {
    if (seq === trackNodesSeq) trackNodesForm.checking = false
  }
}

/** Смена сети (лыжня/обычный) меняет и существующие треки для контактов. */
const trackNodesNetwork = computed(() =>
  trackNetworkForTypeCode(formTypeCode.value),
)
watch(
  [
    parsedFileGeometry,
    trackNodesNetwork,
    formOpen,
    formKind,
    formMode,
    () => trackPointsForm.drafts.length,
  ],
  () => {
    void detectTrackNodes()
  },
)
/** Для карты: черновые точки и раскрытая секция. */
const draftPoints = computed(() => pointForm.draftPoints)
const draftActiveIndex = computed(() => pointForm.draftActiveIndex)
/** На главной карте — точки того черновика, чья форма сейчас открыта. */
const mapDraftPoints = computed(() =>
  formOpen.value && formKind.value === 'track' && formMode.value === 'create'
    ? trackPointsForm.markers
    : draftPoints.value,
)
const mapDraftActiveIndex = computed(() =>
  formOpen.value && formKind.value === 'track' && formMode.value === 'create'
    ? trackPointsForm.activeIndex
    : draftActiveIndex.value,
)
/**
 * Геометрия нового трека после решений по узлам и замены длинных дублей.
 * Пока узел не соединён, его вершина остаётся как была.
 */
const resolvedTrackSegments = computed<KmzPoint[][] | null>(() => {
  const geometry = parsedFileGeometry.value
  if (geometry === null) return null
  const segments = lineSegmentsOf(geometry)
  if (
    formOpen.value &&
    formKind.value === 'track' &&
    formMode.value === 'create' &&
    trackNodesForm.hasSource
  ) {
    return trackNodesForm.resolvedSegments
  }
  return segments
})
/** Добавляемый трек: его линия на карте и мини-картах до публикации. */
const mapTrackLine = computed<{ lat: number; lng: number }[][] | null>(() => {
  if (
    !formOpen.value ||
    formKind.value !== 'track' ||
    formMode.value !== 'create'
  ) {
    return null
  }
  return resolvedTrackSegments.value
})
/** Трек выбранной развилки, если он есть в текущем окне карты. */
const forkTrackFeature = computed<GeoFeature | null>(() => {
  const trackId = selectedFork.value?.trackId
  if (!trackId) return null
  return features.value.find((feature) => feature.id === trackId) ?? null
})
function onDraftPointClick(index: number): void {
  if (formOpen.value && formKind.value === 'track' && formMode.value === 'create') {
    trackPointsForm.openPoint(index)
    return
  }
  pointForm.openPoint(index)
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

async function rejectSelected(
  verdict: 'adequate' | 'scoundrel',
): Promise<void> {
  const feature = selectedFeature.value
  if (!feature || !canRejectSelected.value || actionBusy.value) return

  actionBusy.value = true
  actionError.value = null
  try {
    await rejectGeoObjectTrack(feature.id, verdict)
    rejectQuestionOpen.value = false
    selectedFeature.value = null
    messagesSeq += 1
    messages.value = []
    if (focusFeature.value?.id === feature.id) focusFeature.value = null
    await loadObjects()
  } catch (error) {
    actionError.value =
      error instanceof Error ? error.message : 'Не удалось отклонить трек'
  } finally {
    actionBusy.value = false
  }
}

/**
 * Пометить утверждённый объект на удаление: всегда создаётся запрос
 * трём случайным топографам, объект остаётся опубликованным до подтверждения.
 */
async function deleteSelected(): Promise<void> {
  const feature = selectedFeature.value
  if (!feature || !canDeleteSelected.value || actionBusy.value) return

  actionBusy.value = true
  actionError.value = null
  actionNotice.value = null
  try {
    await requestGeoDeletion(feature.id)
    actionNotice.value =
      'Объект помечен на удаление. Он остаётся опубликованным, пока кто-либо из назначенных топографов не подтвердит удаление.'
    await loadObjects()
  } catch (error) {
    actionError.value =
      error instanceof Error ? error.message : 'Не удалось запросить удаление'
  } finally {
    actionBusy.value = false
  }
}

/** Автор удаляет свой непринятый объект сразу, без согласования. */
async function deleteOwnSelected(): Promise<void> {
  const feature = selectedFeature.value
  if (!feature || !canDeleteOwnSelected.value || actionBusy.value) return

  actionBusy.value = true
  actionError.value = null
  actionNotice.value = null
  try {
    await deleteGeoObjectOwn(feature.id)
    selectedFeature.value = null
    messagesSeq += 1
    messages.value = []
    messagesError.value = null
    if (focusFeature.value?.id === feature.id) focusFeature.value = null
    actionNotice.value = 'Объект удалён.'
    await loadObjects()
  } catch (error) {
    actionError.value =
      error instanceof Error ? error.message : 'Не удалось удалить объект'
  } finally {
    actionBusy.value = false
  }
}

/** Автор закрывает загадку: удаляется всё, согласование не требуется. */
async function closeRiddleSelected(): Promise<void> {
  const feature = selectedFeature.value
  if (!feature || !canCloseRiddle.value || actionBusy.value) return

  actionBusy.value = true
  actionError.value = null
  actionNotice.value = null
  try {
    await closeGeoRiddle(feature.id)
    selectedFeature.value = null
    messagesSeq += 1
    messages.value = []
    messagesError.value = null
    if (focusFeature.value?.id === feature.id) focusFeature.value = null
    actionNotice.value = 'Загадка закрыта.'
    await loadObjects()
  } catch (error) {
    actionError.value =
      error instanceof Error ? error.message : 'Не удалось закрыть загадку'
  } finally {
    actionBusy.value = false
  }
}
</script>

<template>
  <main class="flex flex-col gap-4" data-test="tracks-page">
    <div class="flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 class="text-2xl font-bold text-text">Тропы</h1>
        <p class="mt-1 max-w-2xl text-sm text-muted">
          Сеть троп и дорожек, создаваемая сообществом ph
        </p>
      </div>

      <div class="flex flex-wrap items-center gap-2">
        <span class="text-sm text-muted" data-test="geo-count">
          Объектов в видимой области: {{ features.length }}
        </span>
        <RouterLink
          to="/tracks/topology"
          class="rounded-xl border border-border px-3 py-2 text-sm font-medium text-text no-underline transition-colors hover:bg-surface"
          data-test="tracks-topology-link"
        >
          Топология
        </RouterLink>
        <button
          type="button"
          class="rounded-xl border border-primary px-3 py-2 text-sm font-semibold text-primary transition-colors hover:bg-primary/5 disabled:cursor-not-allowed disabled:opacity-50"
          data-test="geo-add-point"
          :disabled="isGeoBanned"
          @click="openCreatePointForm"
        >
          Добавить точку
        </button>
        <button
          type="button"
          class="rounded-xl border border-primary px-3 py-2 text-sm font-semibold text-primary transition-colors hover:bg-primary/5 disabled:cursor-not-allowed disabled:opacity-50"
          data-test="geo-add"
          :disabled="isGeoBanned"
          @click="openCreateForm"
        >
          Добавить трек
        </button>
      </div>
    </div>

    <p
      v-if="isGeoBanned"
      class="rounded-xl border border-danger/40 bg-danger/5 p-3 text-sm text-danger"
      data-test="geo-banned-notice"
    >
      Публикация геообъектов, запись в чаты и предложение фото закрыты:
      {{ geoStatus?.dislikes ?? 38 }} дизлайков. Вопрос членства решает админ
      сайта.
    </p>

    <!--
      Форма добавления/правки одна: в обычном режиме — здесь, в полном
      экране Teleport переносит её в левую панель поверх карты. Цель
      Teleport всегда есть в DOM (панель скрыта через v-show), а до
      монтирования страницы Teleport выключен, чтобы не искать цель раньше
      времени при восстановленном полном экране. При включении/выключении
      полного экрана Teleport пересоздаётся по `:key`, чтобы заново разрешить
      цель. Черновые точки «Новой точки» поэтому живут в состоянии страницы
      (`useGeoPointCreateForm`) и переживают пересоздание формы.
    -->
    <Teleport
      :key="fullscreen && teleportReady ? 'fullscreen' : 'inline'"
      to="#geo-fullscreen-object-host"
      :disabled="!fullscreen || !teleportReady"
    >
      <section
        v-show="fullscreen || formOpen"
        ref="formSectionRef"
        class="flex flex-col gap-3 rounded-2xl border border-border bg-surface"
        :class="[
          fullscreen ? 'p-3' : 'p-4',
          {
            'geo-attention-blink': formHighlighted,
            'geo-open-attention': openFormAttention,
          },
        ]"
        data-test="geo-object-section"
        @mouseenter="formHighlighted = false"
        @focusin="formHighlighted = false"
        @animationend.self="onFormAttentionEnd"
      >
        <div
          v-if="fullscreen"
          class="flex flex-wrap items-center justify-between gap-2"
        >
          <button
            type="button"
            class="inline-flex cursor-pointer items-center gap-1.5 text-sm font-semibold text-text"
            :aria-expanded="objectSectionOpen"
            data-test="geo-object-section-toggle"
            @click="objectSectionOpen = !objectSectionOpen"
          >
            <span>Добавить или изменить объект</span>
            <span class="text-xs text-muted">
              {{ objectSectionOpen ? '▾' : '▸' }}
            </span>
          </button>
        </div>
        <div
          v-if="!fullscreen || objectSectionOpen"
          class="flex flex-col gap-3"
          data-test="geo-object-section-body"
        >
          <div v-if="fullscreen" class="flex flex-wrap gap-2">
            <button
              type="button"
              class="rounded-xl border border-primary px-3 py-2 text-sm font-semibold text-primary transition-colors hover:bg-primary/5 disabled:cursor-not-allowed disabled:opacity-50"
              data-test="geo-fullscreen-add-point"
              :disabled="isGeoBanned"
              @click="openCreatePointForm"
            >
              Добавить точку
            </button>
            <button
              type="button"
              class="rounded-xl border border-primary px-3 py-2 text-sm font-semibold text-primary transition-colors hover:bg-primary/5 disabled:cursor-not-allowed disabled:opacity-50"
              data-test="geo-fullscreen-add"
              :disabled="isGeoBanned"
              @click="openCreateForm"
            >
              Добавить трек
            </button>
          </div>
          <div
            v-if="formOpen"
            class="flex flex-col gap-3"
            data-test="geo-track-form"
          >
      <h2 class="text-lg font-semibold text-text">
        {{
          formMode === 'create'
            ? formKind === 'point'
              ? 'Новая точка'
              : 'Новый трек'
            : formKind === 'point'
              ? 'Правка точки'
              : 'Правка трека'
        }}
      </h2>

      <!--
        Новая точка из KMZ: на каждую точку своя секция. Форма живёт
        отдельным компонентом, а черновые точки и активную секцию получает
        карта через v-model.
      -->
      <GeoPointCreateForm
        v-if="formKind === 'point' && formMode === 'create'"
        :form="pointForm"
        :point-types="pointTypes"
        :disabled="isGeoBanned"
        :map-features="features"
        :map-forks="forkMarkers"
        :map-selected="selectedFeature"
        @close="closeForm"
        @select="onSelect"
        @select-fork="onSelectFork"
      />

      <template v-else>
      <p
        v-if="formSemanticOnly"
        class="rounded-xl border border-amber-400/60 bg-amber-50 p-2 text-xs text-amber-900"
        data-test="geo-form-semantic-hint"
      >
        Объект утверждён: доступны тип, описание и фото. Геометрия не
        меняется, имя меняется вместе с типом.
      </p>
      <p
        v-if="publishedTrackFeature"
        class="rounded-xl border border-emerald-500/60 bg-emerald-50 p-2 text-xs text-emerald-900"
        data-test="geo-form-track-published-hint"
      >
        Трек уже опубликован — осталось опубликовать оставшиеся точки и
        развилки.
      </p>

      <div class="grid gap-3 md:grid-cols-2">
        <label class="flex flex-col gap-1 text-sm text-muted">
          {{ formKind === 'point' ? 'Тип точки' : 'Тип трека' }}
          <select
            v-model="formTypeCode"
            :disabled="publishedTrackFeature !== null"
            class="rounded-xl border border-border bg-field px-3 py-2 text-base text-text outline-none focus:border-primary disabled:opacity-60"
            data-test="geo-form-type"
          >
            <option
              v-for="type in formKind === 'point' ? pointTypes : lineTypes"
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
          :disabled="publishedTrackFeature !== null"
          rows="3"
          maxlength="5000"
          class="rounded-xl border border-border bg-field px-3 py-2 text-base text-text outline-none focus:border-primary disabled:opacity-60"
          data-test="geo-form-description"
          @input="formDescriptionFromPoint = false"
        />
      </label>

      <fieldset
        v-if="!formSemanticOnly"
        :disabled="publishedTrackFeature !== null"
        class="flex flex-col gap-2 text-sm text-text"
        data-test="geo-form-source"
      >
        <legend class="text-muted">
          {{
            formMode === 'edit'
              ? 'Заменить геометрию (необязательно)'
              : formKind === 'point'
                ? 'Источник точки'
                : 'Источник трека'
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
            {{ formKind === 'point' ? 'KMZ/KML-файл' : 'GPX/KMZ-файл' }}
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

        <label
          v-if="formSource === 'file'"
          class="inline-flex w-fit cursor-pointer items-center gap-2 rounded-xl border border-primary px-3 py-2 text-sm font-semibold text-primary transition-colors hover:bg-primary/5"
          data-test="geo-form-file-button"
        >
          <input
            type="file"
            :accept="
              formKind === 'point'
                ? '.kml,.kmz,application/vnd.google-earth.kml+xml,application/vnd.google-earth.kmz,text/xml'
                : '.gpx,.kml,.kmz,application/gpx+xml,application/vnd.google-earth.kml+xml,application/vnd.google-earth.kmz,text/xml'
            "
            class="sr-only"
            data-test="geo-form-file"
            @change="onFormFile"
          />
          {{
            formKind === 'point'
              ? 'Выбрать KMZ/KML-файл'
              : 'Выбрать GPX/KMZ-файл'
          }}
        </label>
        <div v-else class="flex flex-wrap items-center gap-2">
          <input
            v-model="formLink"
            type="url"
            :placeholder="
              formKind === 'point'
                ? 'https://nakarte.me/#m=…&nktp=… или nktl=…'
                : 'https://nakarte.me/#m=…&nktl=…'
            "
            class="min-w-0 flex-1 rounded-xl border border-border bg-field px-3 py-2 text-base text-text outline-none focus:border-primary"
            data-test="geo-form-link"
          />
          <a
            href="https://nakarte.me/"
            target="_blank"
            rel="noopener noreferrer"
            class="rounded-xl border border-primary px-3 py-2 text-sm font-semibold text-primary transition-colors hover:bg-primary/5"
            data-test="geo-form-nakarte-site"
          >
            сайт nakarte.me
          </a>
        </div>
        <span v-if="formSource === 'file'" class="text-xs text-muted">
          {{ formFile ? `Файл: ${formFile.name}` : 'Файл не выбран' }}
        </span>

        <div
          v-if="formFileParsing"
          class="flex items-center gap-2 rounded-xl border border-primary/50 bg-primary/5 px-3 py-2 text-sm text-text"
          role="status"
          aria-live="polite"
          data-test="geo-form-file-loading"
        >
          <span
            class="h-4 w-4 shrink-0 animate-spin rounded-full border-2 border-primary border-t-transparent"
            aria-hidden="true"
          />
          <span class="break-words">
            Читаю файл{{ formFile ? ` — ${formFile.name}` : ''
            }}{{ formFile ? ` (${fileSizeLabel(formFile.size)})` : '' }}…
          </span>
        </div>
        <p
          v-if="formFileError"
          class="text-xs text-danger"
          data-test="geo-form-file-error"
        >
          {{ formFileError }}
        </p>
        <p
          v-if="parsedFileGeometry && !formFileHasLine && formFile && formKind === 'track'"
          class="text-xs text-danger"
          data-test="geo-form-file-no-line"
        >
          В KMZ нет линии трека — нужны хотя бы две точки.
        </p>

        <div
          v-if="formKind === 'point' && parsedPointEntries.length > 0"
          class="flex flex-col gap-2"
          data-test="geo-form-points"
        >
          <span class="text-xs text-muted">
            Точки в файле — выберите одну:
          </span>
          <div class="grid gap-2 sm:grid-cols-2">
            <label
              v-for="(entry, index) in parsedPointEntries"
              :key="`point-${index}`"
              class="flex cursor-pointer flex-col gap-1 rounded-xl border p-2"
              :class="
                selectedPointIndex === index
                  ? 'border-primary bg-primary/5'
                  : 'border-border bg-field/40'
              "
              :data-test="`geo-form-point-${index}`"
            >
              <input
                type="radio"
                name="geo-form-point-choice"
                class="sr-only"
                :checked="selectedPointIndex === index"
                :data-test="`geo-form-point-radio-${index}`"
                @change="selectPoint(index)"
              />
              <span class="text-sm font-medium text-text">
                {{ entry.name || `Точка ${index + 1}` }}
              </span>
              <span class="text-xs text-muted">
                {{ entry.lat.toFixed(6) }}, {{ entry.lng.toFixed(6) }}
              </span>
              <span
                v-if="entry.description"
                class="max-h-24 overflow-hidden whitespace-pre-line break-words text-xs text-text"
              >
                {{ entry.description }}
              </span>
              <span
                v-if="entry.photos.length > 0"
                class="flex flex-wrap gap-1"
              >
                <button
                  v-for="(photo, photoIndex) in entry.photos.slice(0, 6)"
                  :key="`${index}-photo-${photoIndex}`"
                  type="button"
                  class="cursor-zoom-in"
                  :aria-label="`Открыть фото ${photo.name}`"
                  :data-test="`geo-form-point-preview-open-${index}-${photoIndex}`"
                  @click.stop.prevent="
                    openLightbox(
                      pointEntryPreviews[index]?.[photoIndex] ?? '',
                      photo.name,
                    )
                  "
                >
                  <img
                    :src="pointEntryPreviews[index]?.[photoIndex] ?? ''"
                    :alt="photo.name"
                    class="h-12 w-12 rounded object-cover"
                  />
                </button>
              </span>
              <span
                v-if="entry.audio.length > 0"
                class="break-words text-xs text-muted"
              >
                Аудио: {{ entry.audio.map((item) => item.name).join(', ') }}
              </span>
              <span
                v-if="entry.video.length > 0"
                class="break-words text-xs text-muted"
              >
                Видео: {{ entry.video.map((item) => item.name).join(', ') }}
              </span>
            </label>
          </div>
        </div>

        <div
          v-if="
            formKind === 'point' &&
            (pointMediaLoading ||
              pointMedia.length > 0 ||
              pointMediaError ||
              pointHasAudioVideo)
          "
          class="flex flex-col gap-2 rounded-xl border border-border bg-field/40 p-2"
          data-test="geo-form-point-media"
        >
          <span class="text-xs text-muted">Медиа выбранной точки</span>
          <span
            v-if="pointMediaLoading"
            class="text-xs text-muted"
            data-test="geo-form-point-media-loading"
          >
            Загружаю медиа…
          </span>
          <p
            v-if="pointMediaError"
            class="text-xs text-danger"
            data-test="geo-form-point-media-error"
          >
            {{ pointMediaError }}
          </p>
          <div
            v-for="item in pointMedia"
            :key="item.key"
            class="flex flex-col gap-1"
          >
            <span class="break-words text-xs text-muted">
              {{ item.kind === 'audio' ? 'Аудио' : 'Видео' }}: {{ item.name }}
            </span>
            <audio
              v-if="item.kind === 'audio'"
              :src="item.src"
              controls
              preload="metadata"
              class="w-full"
              :data-test="`geo-form-point-audio-${item.key}`"
            />
            <video
              v-else
              :src="item.src"
              controls
              preload="metadata"
              class="max-h-64 w-full rounded-lg"
              :data-test="`geo-form-point-video-${item.key}`"
            />
          </div>
          <p
            v-if="pointHasAudioVideo"
            class="text-xs text-muted"
            data-test="geo-form-point-media-no-photo"
          >
            У точки есть аудио/видео — фото к ней не добавляется.
          </p>
        </div>
      </fieldset>

      <div
        v-if="formKind !== 'point' || !pointHasAudioVideo"
        class="flex flex-col gap-2 text-sm"
        data-test="geo-form-photos-block"
      >
        <button
          type="button"
          class="flex w-full cursor-pointer items-center justify-between gap-2 rounded-xl border border-border bg-field/40 px-3 py-2 text-left text-sm font-medium text-text transition-colors hover:bg-field"
          :aria-expanded="photosOpen"
          data-test="geo-form-photos-toggle"
          @click="photosOpen = !photosOpen"
        >
          <span class="text-muted">Фото</span>
          <span class="text-xs text-muted" aria-hidden="true">
            {{ photosOpen ? '▾' : '▸' }}
          </span>
        </button>
        <template v-if="photosOpen">
          <span class="text-xs text-muted">
            Можно добавить несколько, но выбрать нужно одно
          </span>
          <div
            v-if="photoCandidates.length > 0"
            class="flex flex-wrap gap-2"
            data-test="geo-form-photo-candidates"
          >
            <label
              v-for="(photo, index) in photoCandidates"
              :key="photo.key"
              class="relative inline-flex max-w-full cursor-pointer flex-col items-center gap-1 rounded-xl border p-1.5"
              :class="
                selectedPhotoKey === photo.key
                  ? 'border-primary bg-primary/5'
                  : 'border-border'
              "
              :data-test="`geo-form-photo-candidate-${index}`"
            >
              <input
                type="checkbox"
                class="sr-only"
                :checked="selectedPhotoKey === photo.key"
                :data-test="`geo-form-photo-check-${index}`"
                @change="onCandidateChange(photo, $event)"
              />
              <span
                class="absolute right-1 top-1 flex h-5 w-5 items-center justify-center rounded-full border text-xs font-bold"
                :class="
                  selectedPhotoKey === photo.key
                    ? 'border-primary bg-primary text-white'
                    : 'border-border bg-surface/90 text-transparent'
                "
                aria-hidden="true"
              >
                ✓
              </span>
              <!-- Подписи под миниатюрами нет: имя остаётся только в alt. -->
              <button
                type="button"
                class="cursor-zoom-in"
                :aria-label="`Открыть фото ${photo.name}`"
                :data-test="`geo-form-photo-open-${index}`"
                @click.stop.prevent="openLightbox(photo.src, photo.name)"
              >
                <img
                  :src="photo.src"
                  :alt="photo.name"
                  class="h-20 w-20 rounded object-cover"
                />
              </button>
            </label>
          </div>
          <label
            class="inline-flex w-fit cursor-pointer items-center gap-2 rounded-xl border border-primary px-3 py-2 text-sm font-semibold text-primary transition-colors hover:bg-primary/5"
            data-test="geo-form-photos-button"
          >
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              multiple
              class="sr-only"
              data-test="geo-form-photos"
              @change="onFormPhotos"
            />
            Добавить фото
          </label>
        </template>
      </div>

      <!--
        Точки, которые пришли вместе с треком (KMZ/KML). Каждая — секция
        как в «Новой точке»; первым типом предлагается «Развилка».
        Показываем только у нового трека: при правке геометрия меняется
        отдельно.
      -->
      <div
        v-if="
          formKind === 'track' &&
          formMode === 'create' &&
          trackPointsForm.drafts.length > 0
        "
        class="overflow-hidden rounded-xl border border-border bg-field/30 text-sm"
        data-test="geo-track-points-section"
      >
        <button
          type="button"
          class="flex w-full cursor-pointer items-center justify-between gap-2 bg-field/40 px-3 py-2 text-left text-sm font-medium text-text transition-colors hover:bg-field"
          :aria-expanded="trackPointsOpen"
          data-test="geo-track-points-toggle"
          @click="trackPointsOpen = !trackPointsOpen"
        >
          <span class="text-muted">
            {{ trackPointsLabel }}
          </span>
          <span class="text-xs text-muted" aria-hidden="true">
            {{ trackPointsOpen ? '▾' : '▸' }}
          </span>
        </button>
        <div
          v-if="trackPointsOpen"
          class="flex flex-col gap-2 border-t border-border/70 p-2"
        >
          <p
            v-if="trackPointsForm.duplicateChecking"
            class="text-xs text-muted"
            data-test="geo-form-track-points-checking"
          >
            Проверяю, нет ли точек на карте…
          </p>
          <p
            v-if="trackPointsForm.duplicateCheckError"
            class="text-xs text-danger"
            data-test="geo-form-track-points-check-error"
          >
            {{ trackPointsForm.duplicateCheckError }}
          </p>
          <GeoTrackPointsForm
            :form="trackPointsForm"
            :point-types="pointTypes"
            :map-features="features"
            :map-forks="forkMarkers"
            :map-track-line="mapTrackLine"
            :map-selected="selectedFeature"
            @select="onSelect"
            @select-fork="onSelectFork"
          />
        </div>
      </div>

      <!--
        «Узлы трека» — контакты нового трека с существующими. Вложены в
        общую секцию: у каждой секции узла только «соединить» / «не
        соединять», мини-карта и статус.
      -->
      <div
        v-if="
          formKind === 'track' &&
          formMode === 'create' &&
          (trackNodesForm.nodes.length > 0 || trackNodesForm.error !== null)
        "
        class="overflow-hidden rounded-xl border border-border bg-field/30 text-sm"
        data-test="geo-track-nodes-section"
      >
        <button
          type="button"
          class="flex w-full cursor-pointer items-center justify-between gap-2 bg-field/40 px-3 py-2 text-left text-sm font-medium text-text transition-colors hover:bg-field"
          :aria-expanded="trackNodesOpen"
          data-test="geo-track-nodes-toggle"
          @click="trackNodesOpen = !trackNodesOpen"
        >
          <span class="text-muted">
            Узлы трека ({{ trackNodesForm.nodes.length }})
          </span>
          <span class="text-xs text-muted" aria-hidden="true">
            {{ trackNodesOpen ? '▾' : '▸' }}
          </span>
        </button>
        <div
          v-if="trackNodesOpen"
          class="flex flex-col gap-2 border-t border-border/70 p-2"
        >
          <p
            v-if="trackNodesForm.checking"
            class="text-xs text-muted"
            data-test="geo-form-track-nodes-checking"
          >
            Проверяю узлы трека…
          </p>
          <p
            v-if="trackNodesForm.error"
            class="text-xs text-danger"
            data-test="geo-form-track-nodes-check-error"
          >
            {{ trackNodesForm.error }}
          </p>
          <GeoTrackNodesForm
            :form="trackNodesForm"
            :map-features="nodeMapFeatures"
            :map-forks="nodeMapForks"
            :map-track-line="mapTrackLine"
            :map-selected="selectedFeature"
            :draft-points="trackPointsForm.markers"
            @select="onSelect"
            @select-fork="onSelectFork"
          />
        </div>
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
          :disabled="formBusy || formFileParsing"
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
      </template>
          </div>
        </div>
      </section>
    </Teleport>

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
      v-if="actionNotice"
      class="rounded-xl border border-primary/40 bg-primary/5 p-3 text-sm text-text"
      data-test="geo-action-notice"
    >
      {{ actionNotice }}
    </p>

    <p
      v-if="tooMany"
      class="rounded-xl border border-amber-400/60 bg-amber-50 p-3 text-sm text-amber-900"
      data-test="geo-export-warning"
    >
      В видимой области {{ features.length }} объектов — больше предела
      {{ EXPORT_LIMIT }} для одного экспорта. Приблизьте карту или снимите
      часть фильтров.
    </p>

    <GeoFilterPanel
      v-if="types.length > 0 && !fullscreen"
      v-model="selectedTypes"
      v-model:authors="selectedAuthors"
      v-model:skiSeason="skiSeason"
      v-model:open="filterOpen"
      :types="types"
      :current-user="currentUser"
    />

    <div
      :class="
        fullscreen
          ? 'fixed inset-0 z-[3000] h-screen w-screen bg-surface'
          : 'grid gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]'
      "
    >
      <div :class="fullscreen ? 'relative h-full min-w-0' : 'relative min-w-0'">
        <GeoMap
          :features="features"
          :focus="focusFeature"
          :focus-point="pointFocus"
          :draft-points="mapDraftPoints"
          :draft-line="mapTrackLine"
          :forks="forkMarkers"
          :selected-fork="selectedFork?.id ?? null"
          :draft-active-index="mapDraftActiveIndex"
          :fullscreen="fullscreen"
          :initial-view="initialView"
          :selected="selectedFeature"
          @bbox-change="onBboxChange"
          @view-change="onViewChange"
          @select="onSelect"
          @select-fork="onSelectFork"
          @draft-point-click="onDraftPointClick"
          @toggle-fullscreen="toggleFullscreen"
        />
        <p
          v-if="loading"
          class="absolute left-3 top-3 z-[1000] rounded-lg bg-surface/90 px-2 py-1 text-xs text-muted shadow"
          data-test="geo-loading"
        >
          Загружаю объекты…
        </p>

        <!--
          В полном экране слева под кнопками zoom и слоёв Leaflet — одна
          прокручиваемая колонка: «Фильтр», сворачиваемая секция
          «Добавить или изменить объект» и сворачиваемая «Скачать карту».
          Колонка всегда есть в DOM (скрыта вне полного экрана), чтобы форма
          объекта могла переехать сюда Teleport'ом при открытии полного экрана.
        -->
        <div
          v-show="fullscreen"
          class="absolute left-2 top-20 z-[1100] flex max-h-[calc(100vh-6rem)] w-[calc(100%-1rem)] max-w-[48rem] flex-col gap-2 overflow-auto md:left-3"
          data-test="geo-fullscreen-panel"
        >
          <div
            v-if="fullscreen"
            class="flex flex-col gap-2"
            data-test="geo-fullscreen-filter-panel"
          >
            <GeoFilterPanel
              v-if="types.length > 0"
              v-model="selectedTypes"
              v-model:authors="selectedAuthors"
              v-model:skiSeason="skiSeason"
              v-model:open="filterOpen"
              :types="types"
              :current-user="currentUser"
            />
          </div>
          <div
            id="geo-fullscreen-object-host"
            class="flex flex-col gap-2"
            data-test="geo-fullscreen-object-host"
          />
          <div
            v-if="fullscreen"
            class="flex flex-col gap-2"
            data-test="geo-fullscreen-export-panel"
          >
            <GeoExportPanel
              v-if="typesLoaded"
              v-model:withPhotos="exportWithPhotos"
              v-model:open="exportOpen"
              :exporting="exporting"
              :too-many="tooMany"
              @export-single="exportSingle"
              @export-layered="exportLayered"
            />
          </div>
        </div>

        <GeoExportPanel
          v-if="!fullscreen && typesLoaded"
          class="mt-2"
          v-model:with-photos="exportWithPhotos"
          v-model:open="exportOpen"
          :exporting="exporting"
          :too-many="tooMany"
          @export-single="exportSingle"
          @export-layered="exportLayered"
        />
      </div>

      <aside
        v-if="selectedFeature"
        :class="
          fullscreen
            ? 'absolute inset-x-2 bottom-2 z-[1100] max-h-[60vh] overflow-auto rounded-2xl border border-border bg-surface p-4 shadow-xl md:inset-x-auto md:bottom-auto md:right-3 md:top-14 md:w-80 md:max-h-[80vh]'
            : 'h-fit rounded-2xl border border-border bg-surface p-4'
        "
        data-test="geo-card"
      >
        <div class="flex items-start justify-between gap-2">
          <h2 class="flex items-start gap-1.5 text-lg font-semibold text-text">
            <span
              v-if="selectedApproved"
              class="mt-0.5 shrink-0 text-emerald-600"
              aria-label="Трек утверждён"
              title="Трек утверждён"
              data-test="geo-card-approved"
            >
              ✓
            </span>
            <span data-test="geo-card-name">
              {{ selectedFeature.properties.name }}
            </span>
          </h2>
          <button
            type="button"
            class="shrink-0 rounded-lg px-2 py-0.5 text-lg text-muted hover:text-text"
            aria-label="Закрыть карточку"
            data-test="geo-card-close"
            @click="closeCard"
          >
            ×
          </button>
        </div>

        <dl class="mt-3 space-y-1 text-sm">
          <div class="flex items-center gap-2">
            <dt class="text-muted">Тип:</dt>
            <dd class="flex items-center gap-1 text-text" data-test="geo-card-type">
              <span>{{ selectedFeature.properties.type.name }}</span>
              <button
                v-if="isTopographer && !isTripSelected"
                type="button"
                class="rounded-md px-1 text-base leading-none text-muted hover:text-text"
                aria-label="Изменить тип объекта"
                title="Изменить тип"
                data-test="geo-edit-type"
                @click="openFieldEditor('type')"
              >
                ⚙
              </button>
            </dd>
          </div>
          <div v-if="!isTripSelected" class="flex gap-2">
            <dt class="text-muted">Автор:</dt>
            <dd class="text-text" data-test="geo-card-author">
              <RouterLink
                :to="{ name: 'person', params: { id: selectedFeature.properties.author.id } }"
                class="inline-flex items-center gap-1.5 align-middle hover:text-primary hover:underline"
                :data-test="`geo-author-link-${selectedFeature.properties.author.id}`"
              >
                <UserAvatar
                  :src="selectedFeature.properties.author.avatarUrl"
                  :alt="selectedFeature.properties.author.displayName"
                  :size="24"
                />
                <span>{{ selectedFeature.properties.author.displayName }}</span>
              </RouterLink>
            </dd>
          </div>
          <div
            v-if="isTopographer && selectedApprovedBy"
            class="flex flex-wrap items-center gap-1.5"
            data-test="geo-card-approved-by"
          >
            <dt class="text-muted">Проверил:</dt>
            <dd class="text-text">
              <RouterLink
                :to="{
                  name: 'person',
                  params: { id: selectedApprovedBy.id },
                }"
                class="inline-flex items-center gap-1.5 align-middle hover:text-primary hover:underline"
              >
                <UserAvatar
                  :src="selectedApprovedBy.avatarUrl"
                  :alt="selectedApprovedBy.displayName"
                  :size="24"
                />
                <span>{{ selectedApprovedBy.displayName }}</span>
              </RouterLink>
            </dd>
          </div>
          <div
            v-if="selectedLength"
            class="flex gap-2"
            data-test="geo-card-length"
          >
            <dt class="text-muted">Длина:</dt>
            <dd class="text-text" data-test="geo-card-length-value">
              {{ selectedLength }}
            </dd>
          </div>
          <div v-if="!isTripSelected" class="flex gap-2">
            <dt class="text-muted">Дата:</dt>
            <dd class="text-text" data-test="geo-card-date">
              {{ formatDate(selectedFeature.properties.createdAt) }}
            </dd>
          </div>
        </dl>

        <div
          v-if="!isTripSelected"
          class="mt-3 flex items-start justify-between gap-2"
        >
          <p
            v-if="selectedFeature.properties.description"
            class="whitespace-pre-line text-sm text-text"
            data-test="geo-card-description"
          >
            {{ selectedFeature.properties.description }}
          </p>
          <p
            v-else
            class="text-sm text-muted"
            data-test="geo-card-no-description"
          >
            Описания нет.
          </p>
          <button
            v-if="isTopographer"
            type="button"
            class="shrink-0 rounded-md px-1 text-base leading-none text-muted hover:text-text"
            aria-label="Изменить описание"
            title="Изменить описание"
            data-test="geo-edit-description"
            @click="openFieldEditor('description')"
          >
            ⚙
          </button>
        </div>

        <!--
          «Поход» (18.12.2026, шаг 7): read-only представление итогового
          трека завершённого похода. Имя похода уже в шапке карточки,
          здесь — обложка, даты прохождения, состав и ссылка на альманах.
        -->
        <div
          v-if="selectedTrip"
          class="mt-3 flex flex-col gap-2"
          data-test="geo-card-trip"
        >
          <button
            v-if="selectedTrip.coverUrl"
            type="button"
            class="block w-full cursor-zoom-in overflow-hidden rounded-lg border border-border"
            :aria-label="`Открыть обложку похода: ${selectedTrip.name}`"
            data-test="geo-card-trip-cover"
            @click="
              openLightbox(
                selectedTrip.coverUrl,
                `Обложка похода: ${selectedTrip.name}`,
              )
            "
          >
            <img
              :src="selectedTrip.coverUrl"
              :alt="`Обложка похода: ${selectedTrip.name}`"
              class="w-full object-cover"
            />
          </button>
          <p class="text-sm text-text" data-test="geo-card-trip-dates">
            <span class="text-muted">Даты:</span> {{ selectedTripDates }}
          </p>
          <div
            v-if="selectedTrip.participants.length > 0"
            data-test="geo-card-trip-participants"
          >
            <p class="text-sm text-muted">Состав:</p>
            <ul class="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-sm text-text">
              <li
                v-for="person in selectedTrip.participants"
                :key="person.id"
              >
                <RouterLink
                  v-if="!person.isVirtual"
                  :to="{ name: 'person', params: { id: person.id } }"
                  class="inline-flex items-center gap-1 hover:text-primary hover:underline"
                >
                  <UserAvatar
                    :src="person.avatarUrl"
                    :alt="person.displayName"
                    :size="20"
                  />
                  <span>{{ person.displayName }}</span>
                  <span v-if="person.isOrganizer" class="text-muted">
                    · организатор
                  </span>
                </RouterLink>
                <span
                  v-else
                  class="inline-flex items-center gap-1"
                >
                  <UserAvatar
                    :src="person.avatarUrl"
                    :alt="person.displayName"
                    :size="20"
                  />
                  <span>{{ person.displayName }}</span>
                  <span v-if="person.isOrganizer" class="text-muted">
                    · организатор
                  </span>
                </span>
              </li>
            </ul>
          </div>
          <RouterLink
            :to="{
              name: 'trip',
              params: { id: selectedTrip.id },
              query: { tab: 'guest' },
            }"
            class="w-fit text-sm text-primary underline decoration-primary/40 underline-offset-2"
            data-test="geo-card-trip-almanac"
          >
            Альманах похода
          </RouterLink>
        </div>

        <div
          v-if="
            !isTripSelected &&
            (canEditSelected ||
              canApproveSelected ||
              canRejectSelected ||
              canDeleteSelected ||
              canDeleteOwnSelected ||
              canCloseRiddle)
          "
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
            @click="rejectQuestionOpen = true"
          >
            Отклонить
          </button>
          <button
            v-if="canDeleteSelected"
            type="button"
            class="rounded-xl border border-danger px-3 py-1.5 text-sm text-danger disabled:opacity-50"
            data-test="geo-delete"
            :disabled="actionBusy"
            @click="deleteSelected"
          >
            {{
              selectedFeature.geometry.type === 'Point'
                ? 'Удалить точку'
                : 'Удалить трек'
            }}
          </button>
          <button
            v-if="canDeleteOwnSelected"
            type="button"
            class="rounded-xl border border-danger px-3 py-1.5 text-sm text-danger disabled:opacity-50"
            data-test="geo-delete-own"
            :disabled="actionBusy"
            @click="deleteOwnSelected"
          >
            Удалить
          </button>
          <button
            v-if="canCloseRiddle"
            type="button"
            class="rounded-xl border border-danger px-3 py-1.5 text-sm text-danger disabled:opacity-50"
            data-test="geo-riddle-solved"
            :disabled="actionBusy"
            @click="closeRiddleSelected"
          >
            Загадка разгадана
          </button>
        </div>

        <div
          v-if="canRejectSelected && rejectQuestionOpen"
          class="mt-3 flex flex-col gap-2 rounded-xl border border-danger/40 bg-danger/5 p-2"
          data-test="geo-reject-question"
        >
          <p class="text-sm text-text">
            Причина отклонения не грубая, автор адекватный или конченый?
          </p>
          <div class="flex flex-wrap gap-2">
            <button
              type="button"
              class="rounded-xl border border-border bg-surface px-3 py-1.5 text-sm text-text disabled:opacity-50"
              data-test="geo-reject-adequate"
              :disabled="actionBusy"
              @click="rejectSelected('adequate')"
            >
              Адекватный
            </button>
            <button
              type="button"
              class="rounded-xl border border-danger px-3 py-1.5 text-sm text-danger disabled:opacity-50"
              data-test="geo-reject-scoundrel"
              :disabled="actionBusy"
              @click="rejectSelected('scoundrel')"
            >
              Конченый
            </button>
            <button
              type="button"
              class="rounded-xl px-3 py-1.5 text-sm text-muted"
              data-test="geo-reject-cancel"
              :disabled="actionBusy"
              @click="rejectQuestionOpen = false"
            >
              Отмена
            </button>
          </div>
        </div>

        <div
          v-if="selectedFeature.properties.photos.length > 0"
          class="mt-3 flex flex-col gap-2"
          data-test="geo-card-photos"
        >
          <div
            v-for="(photo, index) in selectedFeature.properties.photos"
            :key="photo"
            class="relative"
          >
            <button
              type="button"
              class="block w-full cursor-zoom-in overflow-hidden rounded-lg border border-border"
              :aria-label="`Открыть фото ${index + 1}`"
              :data-test="`geo-card-photo-${index}`"
              @click="
                openLightbox(
                  photo,
                  `Фото: ${selectedFeature.properties.name} — ${index + 1}`,
                )
              "
            >
              <img
                :src="photo"
                :alt="`Фото: ${selectedFeature.properties.name} — ${index + 1}`"
                class="w-full object-cover"
              />
            </button>
            <button
              v-if="isTopographer && !isTripSelected"
              type="button"
              class="absolute bottom-1 right-1 rounded-lg border border-border bg-surface/90 px-1.5 py-0.5 text-base leading-none text-text shadow"
              aria-label="Изменить фото"
              title="Изменить фото"
              data-test="geo-edit-photo"
              @click.stop="openFieldEditor('photo')"
            >
              ⚙
            </button>
          </div>
        </div>
        <div
          v-else-if="isTopographer && !isTripSelected"
          class="mt-3"
          data-test="geo-card-no-photo"
        >
          <button
            type="button"
            class="rounded-xl border border-border px-3 py-1.5 text-sm text-text"
            data-test="geo-edit-photo"
            @click="openFieldEditor('photo')"
          >
            ⚙ Фото
          </button>
        </div>

        <div
          v-if="fieldEditor"
          ref="fieldEditorRef"
          class="mt-3 flex flex-col gap-2 rounded-xl border border-border bg-field/40 p-2"
          :class="{ 'geo-attention-blink': fieldHighlighted }"
          data-test="geo-field-editor"
          @mouseenter="fieldHighlighted = false"
          @focusin="fieldHighlighted = false"
          @animationend.self="fieldHighlighted = false"
        >
          <template v-if="fieldEditor === 'type'">
            <label class="flex flex-col gap-1 text-sm text-muted">
              Тип объекта
              <select
                v-model="editTypeCode"
                class="rounded-xl border border-border bg-field px-3 py-2 text-base text-text outline-none focus:border-primary"
                data-test="geo-edit-type-select"
              >
                <option
                  v-for="type in editTypeOptions"
                  :key="type.code"
                  :value="type.code"
                >
                  {{ type.name }}
                </option>
              </select>
            </label>
          </template>
          <template v-else-if="fieldEditor === 'description'">
            <label class="flex flex-col gap-1 text-sm text-muted">
              Описание
              <textarea
                v-model="editDescription"
                rows="3"
                maxlength="5000"
                class="rounded-xl border border-border bg-field px-3 py-2 text-base text-text outline-none focus:border-primary"
                data-test="geo-edit-description-input"
              />
            </label>
          </template>
          <template v-else-if="fieldEditor === 'photo'">
            <span class="text-sm text-muted">
              Фото объекта — одно, квадрат 400×400
            </span>
            <label
              class="inline-flex w-fit cursor-pointer items-center gap-2 rounded-xl border border-primary px-3 py-2 text-sm font-semibold text-primary transition-colors hover:bg-primary/5"
              data-test="geo-edit-photo-button"
            >
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                class="sr-only"
                data-test="geo-edit-photo-input"
                :disabled="editBusy"
                @change="onEditPhotoFile"
              />
              {{ selectedFeature.properties.photos.length > 0 ? 'Заменить фото' : 'Установить фото' }}
            </label>
            <button
              v-if="selectedFeature.properties.photos.length > 0"
              type="button"
              class="w-fit rounded-xl border border-danger px-3 py-1.5 text-sm text-danger disabled:opacity-50"
              data-test="geo-edit-photo-remove"
              :disabled="editBusy"
              @click="removePhotoByEdit"
            >
              Удалить фото
            </button>
          </template>
          <p
            v-if="editError"
            class="text-xs text-danger"
            data-test="geo-edit-error"
          >
            {{ editError }}
          </p>
          <div
            v-if="fieldEditor !== 'photo'"
            class="flex flex-wrap gap-2"
          >
            <button
              type="button"
              class="rounded-xl bg-primary px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-50"
              data-test="geo-edit-save"
              :disabled="editBusy"
              @click="saveFieldEdit"
            >
              {{ editBusy ? 'Сохраняю…' : 'Сохранить' }}
            </button>
            <button
              type="button"
              class="rounded-xl border border-border px-3 py-1.5 text-sm text-text"
              data-test="geo-edit-cancel"
              :disabled="editBusy"
              @click="closeFieldEditor"
            >
              Отмена
            </button>
          </div>
          <div v-else class="flex flex-wrap gap-2">
            <button
              type="button"
              class="rounded-xl border border-border px-3 py-1.5 text-sm text-text"
              data-test="geo-edit-cancel"
              :disabled="editBusy"
              @click="closeFieldEditor"
            >
              Отмена
            </button>
          </div>
        </div>

        <div
          v-if="!isTripSelected"
          class="mt-4 border-t border-border pt-3"
          data-test="geo-card-chat"
        >
          <h3 class="text-sm font-semibold text-text">
            {{ selectedChatTitle }}
          </h3>
          <p class="mt-0.5 text-xs text-muted">
            Что сейчас на тропе: состояние, завалы, вода, переправы.
          </p>
          <p
            v-if="isGeoBanned"
            class="mt-2 rounded-xl border border-danger/40 bg-danger/5 p-2 text-xs text-danger"
            data-test="geo-chat-closed"
          >
            Запись в чат закрыта: автор получил 38 дизлайков.
          </p>
          <div class="mt-2 flex flex-col gap-1.5">
            <input
              v-model="messageText"
              type="text"
              maxlength="2000"
              :placeholder="isGeoBanned ? 'Запись в чат закрыта' : 'Пиши сюда'"
              :disabled="isGeoBanned"
              class="w-full rounded-xl border border-border bg-field px-3 py-2 text-sm text-text outline-none focus:border-primary disabled:cursor-not-allowed disabled:opacity-60"
              data-test="geo-chat-input"
              @keyup.enter="sendMessage"
            />
            <div class="flex flex-wrap items-center gap-2">
              <!--
                Один переключатель несоответствия: серый треугольник — выключен,
                жёлтый треугольник с подписью — включён. Включённый флаг уходит
                с сообщением и зовёт топографов обратить внимание.
              -->
              <button
                v-if="!isTopographer"
                type="button"
                class="inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-sm transition-colors disabled:cursor-not-allowed disabled:opacity-50"
                :class="
                  messageFlag
                    ? 'border-amber-400 bg-amber-50 font-medium text-amber-900'
                    : 'border-border text-muted hover:text-text'
                "
                :aria-pressed="messageFlag"
                :aria-label="
                  messageFlag
                    ? 'Несоответствие включено'
                    : 'Отметить несоответствие'
                "
                :title="
                  messageFlag
                    ? 'Сообщение уйдёт с уведомлением топографам'
                    : 'Несоответствие'
                "
                data-test="geo-chat-flag"
                :disabled="messageBusy || isGeoBanned"
                @click="messageFlag = !messageFlag"
              >
                <svg
                  viewBox="0 0 24 24"
                  class="h-5 w-5"
                  aria-hidden="true"
                  data-test="geo-chat-flag-triangle"
                >
                  <path
                    d="M12 3.4 21.4 19.6H2.6L12 3.4Z"
                    :fill="messageFlag ? '#fde68a' : '#f3f4f6'"
                    :stroke="messageFlag ? '#d97706' : '#9ca3af'"
                    stroke-width="2"
                    stroke-linejoin="round"
                  />
                  <path
                    d="M12 9.2v4.6"
                    :stroke="messageFlag ? '#b45309' : '#6b7280'"
                    stroke-width="2"
                    stroke-linecap="round"
                  />
                  <circle
                    cx="12"
                    cy="16.8"
                    r="1.1"
                    :fill="messageFlag ? '#b45309' : '#6b7280'"
                  />
                </svg>
                <span
                  v-if="messageFlag"
                  class="animate-pulse font-semibold"
                  data-test="geo-chat-flag-active"
                >
                  Несоответствие
                </span>
              </button>
              <button
                type="button"
                class="rounded-xl bg-primary px-3 py-2 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50"
                data-test="geo-chat-send"
                :disabled="
                  messageBusy || isGeoBanned || messageText.trim() === ''
                "
                @click="sendMessage"
              >
                {{ messageBusy ? 'Отправляю…' : 'Отправить' }}
              </button>
              <input
                ref="proposalInput"
                type="file"
                accept="image/jpeg,image/png,image/webp"
                class="sr-only"
                data-test="geo-photo-proposal-input"
                :disabled="isGeoBanned || photoProposalBusy"
                @change="onProposalFileChange"
              />
              <button
                type="button"
                class="rounded-xl border border-border px-3 py-2 text-sm text-text disabled:cursor-not-allowed disabled:opacity-50"
                data-test="geo-photo-proposal"
                :disabled="isGeoBanned || photoProposalBusy"
                @click="triggerPhotoProposal"
              >
                {{ photoProposalBusy ? 'Загружаю…' : 'Предложить новое фото' }}
              </button>
            </div>
          </div>
          <p
            v-if="messagesError"
            class="mt-1 text-xs text-danger"
            data-test="geo-chat-error"
          >
            {{ messagesError }}
          </p>
          <p
            v-if="messagesLoading"
            class="mt-2 text-xs text-muted"
            data-test="geo-chat-loading"
          >
            Загружаю сообщения…
          </p>
          <ul
            v-else-if="messages.length > 0"
            class="mt-2 flex flex-col gap-2"
            data-test="geo-chat-messages"
          >
            <li
              v-for="message in messages"
              :key="message.id"
              class="rounded-xl border p-2"
              :class="
                message.kind === 'system'
                  ? 'border-dashed border-border bg-field/60'
                  : 'border-border bg-bg'
              "
              :data-test="
                message.kind === 'system'
                  ? 'geo-chat-system-message'
                  : 'geo-chat-message'
              "
            >
              <div class="flex items-center gap-1.5 text-xs">
                <RouterLink
                  :to="{ name: 'person', params: { id: message.author.id } }"
                  class="shrink-0"
                  :aria-label="`Профиль: ${message.author.displayName}`"
                >
                  <UserAvatar
                    :src="message.author.avatarUrl"
                    :alt="message.author.displayName"
                    :size="message.kind === 'system' ? 16 : 20"
                  />
                </RouterLink>
                <RouterLink
                  :to="{ name: 'person', params: { id: message.author.id } }"
                  class="font-medium text-text hover:text-primary hover:underline"
                  data-test="geo-chat-author"
                >
                  {{ message.author.displayName }}
                </RouterLink>
                <span class="ml-auto text-muted">
                  {{ formatDateTime(message.createdAt) }}
                </span>
              </div>
              <p class="mt-1 whitespace-pre-line text-sm text-text">
                {{ message.body }}
              </p>
              <div
                v-if="
                  message.photoProposal &&
                  isTopographer &&
                  message.photoProposal.photoUrl
                "
                class="mt-2 flex flex-col gap-1.5"
                data-test="geo-chat-proposal"
              >
                <button
                  type="button"
                  class="block w-full max-w-xs cursor-zoom-in overflow-hidden rounded-lg border border-border"
                  aria-label="Открыть предложенное фото"
                  @click="
                    openLightbox(
                      message.photoProposal.photoUrl,
                      'Предложенное фото',
                    )
                  "
                >
                  <img
                    :src="message.photoProposal.photoUrl"
                    alt="Предложенное фото"
                    class="w-full object-cover"
                    data-test="geo-chat-proposal-photo"
                  />
                </button>
                <div
                  v-if="message.photoProposal.canDecide"
                  class="flex flex-wrap gap-1.5"
                >
                  <button
                    type="button"
                    class="rounded-xl bg-primary px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-50"
                    data-test="geo-proposal-accept"
                    :disabled="proposalActionId === message.photoProposal.id"
                    @click="decideProposal(message, true)"
                  >
                    Выбрать эту
                  </button>
                  <button
                    type="button"
                    class="rounded-xl border border-border px-3 py-1.5 text-sm text-text disabled:opacity-50"
                    data-test="geo-proposal-decline"
                    :disabled="proposalActionId === message.photoProposal.id"
                    @click="decideProposal(message, false)"
                  >
                    Нет
                  </button>
                </div>
              </div>
            </li>
          </ul>
          <p
            v-else
            class="mt-2 text-xs text-muted"
            data-test="geo-chat-empty"
          >
            Сообщений пока нет.
          </p>
        </div>
      </aside>

      <aside
        v-if="selectedFork"
        :class="
          fullscreen
            ? 'absolute inset-x-2 bottom-2 z-[1100] max-h-[60vh] overflow-auto rounded-2xl border border-border bg-surface p-4 shadow-xl md:inset-x-auto md:bottom-auto md:right-3 md:top-14 md:w-80 md:max-h-[80vh]'
            : 'h-fit rounded-2xl border border-border bg-surface p-4'
        "
        data-test="geo-fork-card"
      >
        <div class="flex items-start justify-between gap-2">
          <h2 class="text-lg font-semibold text-text">
            Развилка — {{ selectedFork.arms }}
            {{ forkArmsWord(selectedFork.arms) }}
          </h2>
          <button
            type="button"
            class="rounded-lg px-2 py-1 text-lg leading-none text-muted transition-colors hover:bg-field"
            aria-label="Закрыть карточку развилки"
            data-test="geo-fork-card-close"
            @click="selectedFork = null"
          >
            ×
          </button>
        </div>
        <p
          v-if="selectedFork.description"
          class="mt-2 break-words whitespace-pre-line text-sm text-text"
          data-test="geo-fork-card-description"
        >
          {{ selectedFork.description }}
        </p>
        <button
          v-if="selectedFork.photoUrl"
          type="button"
          class="mt-2 block cursor-zoom-in"
          aria-label="Открыть фото развилки"
          data-test="geo-fork-card-photo"
          @click="openLightbox(selectedFork.photoUrl, 'Фото развилки')"
        >
          <img
            :src="selectedFork.photoUrl"
            alt="Фото развилки"
            class="h-32 w-32 rounded object-cover"
          />
        </button>
        <p class="mt-2 text-xs text-muted">
          Трек: #{{ selectedFork.trackId }}
        </p>
        <button
          v-if="forkTrackFeature"
          type="button"
          class="mt-2 rounded-xl border border-border px-3 py-1.5 text-sm text-text transition-colors hover:bg-field"
          data-test="geo-fork-card-track"
          @click="onSelect(forkTrackFeature)"
        >
          Открыть трек
        </button>
      </aside>
    </div>

    <p
      v-if="!selectedFeature && !loading && features.length === 0 && typesLoaded"
      class="text-sm text-muted"
      data-test="geo-empty"
    >
      В видимой области объектов нет.
    </p>

    <PhotoLightbox
      v-if="lightboxSrc"
      :src="lightboxSrc"
      :alt="lightboxAlt"
      @close="lightboxSrc = null"
    />

  </main>
</template>

<style scoped>
/* Открытая правка/редактор поля: короткое мигание жёлтой окантовки и
   заливки, пока к секции не перейдёт курсор или фокус (19.12.2026 — обводка,
   20.12.2026 — заливка, 21.12.2026 — жёлтый цвет и окантовка для обоих
   элементов, секции формы правки и редактора поля топографа). Жёлтый —
   фиксированный литерал, а не сезонный `--color-primary`: зимой основной
   цвет синий, осенью красный, и внимание к правке терялось бы на их фоне;
   тот же приём, что у цветов календаря в `main.css`. Фон в 0%/100% не
   задаём: берётся собственный фон секции (`bg-surface` у формы,
   `bg-field/40` у редактора поля), а на пике он подмешивается жёлтым. */
.geo-attention-blink {
  animation: geo-attention-blink 0.55s ease-in-out 4;
  border-color: #f59e0b;
  box-shadow: 0 0 0 3px rgb(245 158 11 / 0.35);
}

@keyframes geo-attention-blink {
  0%,
  100% {
    border-color: var(--color-border);
    box-shadow: 0 0 0 0 transparent;
  }
  50% {
    border-color: #f59e0b;
    background-color: rgb(251 191 36 / 0.2);
    box-shadow: 0 0 0 4px rgb(245 158 11 / 0.35);
  }
}

/* Открытие «Новой точки»: один раз жёлтая заливка секции, затем плавно
   к обычному фону. Не мигаем, как при правке: здесь важнее сам факт
   появления формы и взгляд сразу на неё. */
.geo-open-attention {
  animation: geo-open-attention 1.1s ease-out 1;
  border-color: #f59e0b;
}

@keyframes geo-open-attention {
  0% {
    background-color: rgb(251 191 36 / 0.45);
    border-color: #f59e0b;
  }
  100% {
    background-color: var(--color-surface);
    border-color: var(--color-border);
  }
}

@media (prefers-reduced-motion: reduce) {
  .geo-attention-blink {
    animation: none;
    border-color: #f59e0b;
    background-color: rgb(251 191 36 / 0.2);
    box-shadow: 0 0 0 3px rgb(245 158 11 / 0.35);
  }

  .geo-open-attention {
    animation: none;
    border-color: var(--color-border);
    background-color: transparent;
  }
}
</style>

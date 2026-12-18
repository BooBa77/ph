<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { RouterLink, useRoute } from 'vue-router'

import {
  addGeoMessage,
  approveGeoObjectTrack,
  createGeoObjectTrack,
  downloadGeoGpx,
  downloadGeoKml,
  downloadGeoLayered,
  getGeoObject,
  inspectGeoKmz,
  listGeoMessages,
  listGeoObjects,
  listGeoTypes,
  rejectGeoObjectTrack,
  requestGeoAttention,
  requestGeoDeletion,
  updateGeoObjectTrack,
  type GeoTrackPayload,
} from '@/api/geo'
import GeoMap from '@/components/tracks/GeoMap.vue'
import GeoFilterPanel from '@/components/tracks/GeoFilterPanel.vue'
import GeoExportPanel from '@/components/tracks/GeoExportPanel.vue'
import PhotoLightbox from '@/components/ui/PhotoLightbox.vue'
import UserAvatar from '@/components/ui/UserAvatar.vue'
import { useAuthStore } from '@/stores/auth'
import {
  NON_CREATABLE_LINE_TYPE_CODES,
  defaultSelectedTypeCodes,
} from '@/utils/geo-tracks'
import { toSquarePhoto } from '@/utils/photo'
import type {
  GeoBbox,
  GeoFeature,
  GeoKmzInspectPhoto,
  GeoMessage,
  GeoPhotoItem,
  GeoSeason,
  GeoType,
} from '@/types/geo'

/**
 * «Тропы» (15.12.2026; переименованы 16.12.2026) — карта и приёмка треков.
 *
 * Страница под `requiresAuth`: карта Leaflet с объектами текущего bbox,
 * скрываемый фильтр (линейные типы, точечные типы, «опубликовано»:
 * «Мною» и выбранные люди), карточка по клику (фото — в модалке, у трека —
 * длина, чат и «обратить внимание»), экспорт под картой (один GPX/KML или
 * послойный ZIP с чекбоксом «выгружать с фото»). Трек может добавить
 * любой участник и править его до утверждения; топограф утверждает трек,
 * отклоняет на проверке, правит семантику утверждённого и запрашивает его
 * удаление у утвердившего. В полноэкранном режиме те же инструменты —
 * фильтр и карточка — доступны поверх карты и закрываются.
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

/** Форма добавления/правки трека. */
const formOpen = ref(false)
const formMode = ref<'create' | 'edit'>('create')
const editingId = ref<string | null>(null)
const formSemanticOnly = ref(false)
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
const formKmzPhotos = ref<GeoKmzInspectPhoto[]>([])
const formKmzPhoto = ref('')
const formKmzInspecting = ref(false)
const formKmzError = ref<string | null>(null)
const formKmzHasLine = ref(true)
let kmzSeq = 0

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
const currentUser = computed(() =>
  auth.user
    ? {
        id: auth.user.id,
        displayName: auth.user.displayName ?? 'Я',
        avatarUrl: auth.user.avatarUrl ?? null,
      }
    : null,
)
/** Типы для формы создания: без «Маршрута» и «Похода» — они из других разделов. */
const lineTypes = computed(() =>
  types.value.filter(
    (type) =>
      type.geometryKind === 'line' &&
      !NON_CREATABLE_LINE_TYPE_CODES.includes(type.code),
  ),
)
const tooMany = computed(() => features.value.length > EXPORT_LIMIT)

const canEditSelected = computed(() => {
  const feature = selectedFeature.value
  if (!feature) return false
  if (feature.geometry.type === 'Point') return false
  const review = feature.properties.review
  if (review === null) return false
  // Автор — только до утверждения; топограф — только утверждённый (семантика).
  if (review.approvedAt === null) {
    return feature.properties.author.id === auth.user?.id
  }
  return isTopographer.value
})

const canApproveSelected = computed(() => {
  const feature = selectedFeature.value
  if (!feature || !isTopographer.value) return false
  const review = feature.properties.review
  if (review === null || review.approvedAt !== null) return false
  return review.assignees.some((assignee) => assignee.id === auth.user?.id)
})

/** Отклонить можно только трек на проверке. */
const canRejectSelected = computed(() => {
  const feature = selectedFeature.value
  if (!feature || !isTopographer.value) return false
  if (feature.geometry.type === 'Point') return false
  const review = feature.properties.review
  return review !== null && review.approvedAt === null
})

/** Утверждённый трек топограф помечает на удаление запросом утвердившему. */
const canDeleteSelected = computed(() => {
  const feature = selectedFeature.value
  if (!feature || !isTopographer.value) return false
  if (feature.geometry.type === 'Point') return false
  const review = feature.properties.review
  return review !== null && review.approvedAt !== null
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

const exportFormat = computed(() => (exportWithPhotos.value ? 'kml' : 'gpx'))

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

/** Загрузить чат выбранного трека; устаревший ответ отбрасываем. */
async function loadMessages(objectId: string): Promise<void> {
  const seq = ++messagesSeq
  messages.value = []
  messagesError.value = null
  messagesLoading.value = true
  try {
    const list = await listGeoMessages(objectId)
    if (seq !== messagesSeq) return
    messages.value = list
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
  if (!feature || text === '' || messageBusy.value) return

  messageBusy.value = true
  messagesError.value = null
  try {
    const created = await addGeoMessage(feature.id, text)
    if (selectedFeature.value?.id === feature.id) {
      messages.value = [created, ...messages.value]
      messageText.value = ''
    }
  } catch (error) {
    messagesError.value =
      error instanceof Error ? error.message : 'Не удалось отправить сообщение'
  } finally {
    messageBusy.value = false
  }
}

/** «Просит обратить внимание»: уведомляет топографов текущего круга. */
async function requestAttention(): Promise<void> {
  const feature = selectedFeature.value
  if (!feature || actionBusy.value) return

  actionBusy.value = true
  actionError.value = null
  actionNotice.value = null
  try {
    const result = await requestGeoAttention(feature.id)
    actionNotice.value =
      result.recipients > 0
        ? `Топографам отправлено уведомлений: ${result.recipients}.`
        : 'Топографы уже уведомлены.'
  } catch (error) {
    actionError.value =
      error instanceof Error
        ? error.message
        : 'Не удалось обратить внимание'
  } finally {
    actionBusy.value = false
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
    const result = await listGeoObjects(bbox, codes, authors, season)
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

function onViewChange(view: TracksMapView): void {
  mapView.value = view
  currentBbox = view.bbox
}

function onSelect(feature: GeoFeature): void {
  selectedFeature.value = feature
  focusFeature.value = null
  actionError.value = null
  actionNotice.value = null
  void loadMessages(feature.id)
}

function closeCard(): void {
  selectedFeature.value = null
  messagesSeq += 1
  messages.value = []
  messagesError.value = null
}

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
})

watch(fullscreen, (value) => {
  if (value) {
    previousBodyOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
  } else {
    document.body.style.overflow = previousBodyOverflow
  }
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
      const blob = await downloadGeoKml(bbox, codes, authors, true, season)
      triggerDownload(blob, 'peakhunter-geo-objects.kml')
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

function resetForm(): void {
  formTypeCode.value = lineTypes.value[0]?.code ?? ''
  formDescription.value = ''
  formSource.value = 'file'
  formLink.value = ''
  formFile.value = null
  formPhotos.value = []
  existingPhotos.value = []
  removePhotoIds.value = []
  formError.value = null
  formSemanticOnly.value = false
  formKmzPhotos.value = []
  formKmzPhoto.value = ''
  formKmzInspecting.value = false
  formKmzError.value = null
  formKmzHasLine.value = true
  kmzSeq += 1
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
  formTypeCode.value = feature.properties.type.code
  formDescription.value = feature.properties.description ?? ''
  existingPhotos.value = [...feature.properties.photoItems]
  // Топограф правит утверждённый трек только семантикой: форму геометрии скрываем.
  formSemanticOnly.value =
    feature.properties.review?.approvedAt != null &&
    feature.properties.author.id !== auth.user?.id
  formOpen.value = true
}

function closeForm(): void {
  formOpen.value = false
  formError.value = null
}

async function inspectKmzFile(file: File): Promise<void> {
  const seq = ++kmzSeq
  formKmzPhotos.value = []
  formKmzPhoto.value = ''
  formKmzError.value = null
  formKmzHasLine.value = true
  formKmzInspecting.value = true
  try {
    const result = await inspectGeoKmz(file)
    if (seq !== kmzSeq) return
    formKmzPhotos.value = result.photos
    formKmzHasLine.value = result.hasLine
    // Одно фото в KMZ — подставляем сразу; при нескольких ждём выбора.
    if (result.photos.length === 1) formKmzPhoto.value = result.photos[0]!.name
  } catch (error) {
    if (seq !== kmzSeq) return
    formKmzError.value =
      error instanceof Error ? error.message : 'Не удалось прочитать KMZ'
  } finally {
    if (seq === kmzSeq) formKmzInspecting.value = false
  }
}

function onFormFile(event: Event): void {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0] ?? null
  formFile.value = file
  if (!file) return
  if (/\.kmz$/i.test(file.name) || file.type.includes('kmz')) {
    void inspectKmzFile(file)
  } else {
    kmzSeq += 1
    formKmzPhotos.value = []
    formKmzPhoto.value = ''
    formKmzError.value = null
    formKmzInspecting.value = false
  }
}

async function onFormPhotos(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement
  const files = input.files ? [...input.files] : []
  if (files.length === 0) {
    formPhotos.value = []
    return
  }
  try {
    // Общий формат фото — квадрат 400×400, как у походов и дневников:
    // клиент режет и поворачивает по EXIF, сервер пережмёт в WebP.
    const prepared = await Promise.all(
      files.map(async (file) => {
        const square = await toSquarePhoto(file)
        return new File([square], file.name, { type: 'image/jpeg' })
      }),
    )
    formPhotos.value = prepared
    if (formError.value?.startsWith('Не удалось подготовить') || formError.value?.startsWith('Файл больше')) {
      formError.value = null
    }
  } catch (error) {
    formPhotos.value = []
    formError.value =
      error instanceof Error ? error.message : 'Не удалось подготовить фото'
  }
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

  if (formTypeCode.value === '') {
    formError.value = 'Выберите тип трека'
    return
  }
  if (formMode.value === 'create' && !formSemanticOnly.value) {
    if (formSource.value === 'file' && !formFile.value) {
      formError.value = 'Выберите GPX/KML-файл'
      return
    }
    if (formSource.value === 'link' && formLink.value.trim() === '') {
      formError.value = 'Вставьте ссылку nakarte'
      return
    }
  }

  const payload: GeoTrackPayload = {
    typeCode: formTypeCode.value,
    description: formDescription.value,
  }
  if (!formSemanticOnly.value) {
    if (formFile.value) payload.file = formFile.value
    if (formSource.value === 'link' && formLink.value.trim() !== '') {
      payload.nakarteUrl = formLink.value
    }
    if (formKmzPhoto.value !== '') payload.kmzPhoto = formKmzPhoto.value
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
    actionNotice.value = null
    void loadMessages(saved.id)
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
 * Пометить утверждённый трек на удаление: всегда создаётся запрос
 * утвердившему топографу, трек остаётся опубликованным до подтверждения.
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
      'Трек помечен на удаление. Он остаётся опубликованным, пока утвердивший топограф не подтвердит удаление.'
    await loadObjects()
  } catch (error) {
    actionError.value =
      error instanceof Error ? error.message : 'Не удалось запросить удаление'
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
        <button
          type="button"
          class="rounded-xl border border-primary px-3 py-2 text-sm font-semibold text-primary transition-colors hover:bg-primary/5"
          data-test="geo-add"
          @click="openCreateForm"
        >
          Добавить трек
        </button>
      </div>
    </div>

    <section
      v-if="formOpen"
      class="flex flex-col gap-3 rounded-2xl border border-border bg-surface p-4"
      data-test="geo-track-form"
    >
      <h2 class="text-lg font-semibold text-text">
        {{ formMode === 'create' ? 'Новый трек' : 'Правка трека' }}
      </h2>

      <p
        v-if="formSemanticOnly"
        class="rounded-xl border border-amber-400/60 bg-amber-50 p-2 text-xs text-amber-900"
        data-test="geo-form-semantic-hint"
      >
        Трек утверждён: доступны тип, описание и фото. Геометрия не
        меняется, имя меняется вместе с типом.
      </p>

      <div class="grid gap-3 md:grid-cols-2">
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

      <fieldset
        v-if="!formSemanticOnly"
        class="flex flex-col gap-2 text-sm text-text"
        data-test="geo-form-source"
      >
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
            GPX/KML-файл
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
            accept=".gpx,.kml,.kmz,application/gpx+xml,application/vnd.google-earth.kml+xml,application/vnd.google-earth.kmz,text/xml"
            class="sr-only"
            data-test="geo-form-file"
            @change="onFormFile"
          />
          Выбрать GPX/KML-файл
        </label>
        <div v-else class="flex flex-wrap items-center gap-2">
          <input
            v-model="formLink"
            type="url"
            placeholder="https://nakarte.me/#m=…&nktl=…"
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

        <p
          v-if="formKmzInspecting"
          class="text-xs text-muted"
          data-test="geo-form-kmz-loading"
        >
          Смотрю KMZ…
        </p>
        <p
          v-if="formKmzError"
          class="text-xs text-danger"
          data-test="geo-form-kmz-error"
        >
          {{ formKmzError }}
        </p>
        <p
          v-if="!formKmzInspecting && !formKmzHasLine && formFile"
          class="text-xs text-danger"
          data-test="geo-form-kmz-no-line"
        >
          В KMZ нет линии трека — нужны хотя бы две точки.
        </p>
        <div
          v-if="formKmzPhotos.length > 0"
          class="flex flex-col gap-2 rounded-xl border border-border bg-bg/40 p-2"
          data-test="geo-form-kmz-photos"
        >
          <span class="text-xs text-muted">
            Фото из KMZ — выберите одно, остальные не прикрепляются:
          </span>
          <div class="flex flex-wrap gap-2">
            <label
              v-for="(photo, index) in formKmzPhotos"
              :key="photo.name"
              class="inline-flex max-w-full cursor-pointer items-center gap-2 rounded-xl border px-2 py-1 text-xs"
              :class="
                formKmzPhoto === photo.name
                  ? 'border-primary bg-primary/5'
                  : 'border-border'
              "
              :data-test="`geo-form-kmz-photo-${index}`"
            >
              <input
                v-model="formKmzPhoto"
                type="radio"
                name="geo-kmz-photo"
                :value="photo.name"
                class="accent-primary"
              />
              <img
                :src="photo.preview"
                :alt="photo.name"
                class="h-12 w-12 rounded object-cover"
              />
              <span class="min-w-0 break-all">{{ photo.name }}</span>
            </label>
          </div>
        </div>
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
          Выбрать фото
        </label>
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
          :fullscreen="fullscreen"
          :initial-view="initialView"
          @bbox-change="onBboxChange"
          @view-change="onViewChange"
          @select="onSelect"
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
          В полном экране секции «Фильтр» и «Скачать файлы» — одна левая
          колонка под кнопками zoom и слоёв Leaflet, без внешней кнопки
          открытия: сворачивается только сама секция фильтра.
        -->
        <div
          v-if="fullscreen"
          class="absolute left-2 top-20 z-[1100] flex max-h-[calc(100vh-6rem)] w-[calc(100%-1rem)] max-w-96 flex-col gap-2 overflow-auto md:left-3"
          data-test="geo-fullscreen-filter-panel"
        >
          <GeoFilterPanel
            v-if="types.length > 0"
            v-model="selectedTypes"
            v-model:authors="selectedAuthors"
            v-model:skiSeason="skiSeason"
            :types="types"
            :current-user="currentUser"
          />
          <GeoExportPanel
            v-if="typesLoaded"
            v-model:withPhotos="exportWithPhotos"
            :exporting="exporting"
            :too-many="tooMany"
            @export-single="exportSingle"
            @export-layered="exportLayered"
          />
        </div>

        <GeoExportPanel
          v-if="!fullscreen && typesLoaded"
          class="mt-2"
          v-model:with-photos="exportWithPhotos"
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
          <div class="flex gap-2">
            <dt class="text-muted">Тип:</dt>
            <dd class="text-text" data-test="geo-card-type">
              {{ selectedFeature.properties.type.name }}
            </dd>
          </div>
          <div class="flex gap-2">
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
            canEditSelected ||
            canApproveSelected ||
            canRejectSelected ||
            canDeleteSelected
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
            @click="rejectSelected"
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
            Удалить трек
          </button>
        </div>

        <div
          v-if="selectedFeature.properties.photos.length > 0"
          class="mt-3 flex flex-col gap-2"
          data-test="geo-card-photos"
        >
          <button
            v-for="(photo, index) in selectedFeature.properties.photos"
            :key="photo"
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
        </div>

        <div class="mt-4 border-t border-border pt-3" data-test="geo-card-chat">
          <h3 class="text-sm font-semibold text-text">Чат трека</h3>
          <p class="mt-0.5 text-xs text-muted">
            Что сейчас на тропе: состояние, завалы, вода, переправы.
          </p>
          <div class="mt-2 flex flex-col gap-1.5">
            <input
              v-model="messageText"
              type="text"
              maxlength="2000"
              placeholder="Пиши сюда"
              class="w-full rounded-xl border border-border bg-field px-3 py-2 text-sm text-text outline-none focus:border-primary"
              data-test="geo-chat-input"
              @keyup.enter="sendMessage"
            />
            <div class="flex flex-wrap items-center gap-2">
              <button
                type="button"
                class="rounded-xl bg-primary px-3 py-2 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50"
                data-test="geo-chat-send"
                :disabled="messageBusy || messageText.trim() === ''"
                @click="sendMessage"
              >
                {{ messageBusy ? 'Отправляю…' : 'Отправить' }}
              </button>
              <button
                type="button"
                class="inline-flex items-center gap-1.5 rounded-xl border border-amber-400 bg-amber-50 px-3 py-2 text-sm font-medium text-amber-900 disabled:cursor-not-allowed disabled:opacity-50"
                title="Просит обратить внимание"
                aria-label="Просит обратить внимание"
                data-test="geo-chat-attention"
                :disabled="actionBusy"
                @click="requestAttention"
              >
                <svg
                  viewBox="0 0 24 24"
                  class="h-5 w-5"
                  aria-hidden="true"
                >
                  <path
                    d="M12 3.4 21.4 19.6H2.6L12 3.4Z"
                    fill="#fde68a"
                    stroke="#d97706"
                    stroke-width="2"
                    stroke-linejoin="round"
                  />
                  <path
                    d="M12 9.2v4.6"
                    stroke="#b45309"
                    stroke-width="2"
                    stroke-linecap="round"
                  />
                  <circle cx="12" cy="16.8" r="1.1" fill="#b45309" />
                </svg>
                <span>Обратить внимание</span>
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

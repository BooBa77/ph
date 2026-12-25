import { computed, reactive, ref, watch } from 'vue'

import {
  createGeoObjectFork,
  createGeoObjectPoint,
  type GeoTrackPayload,
} from '@/api/geo'
import { toSquarePhoto } from '@/utils/photo'
import {
  buildPointKml,
  readKmzAttachment,
  type KmzPoint,
  type KmzPointEntry,
} from '@/utils/kmz'
import type { GeoFeature } from '@/types/geo'
import {
  pointDescriptionText,
  SKIP_TYPE_CODE,
} from '@/components/tracks/useGeoPointCreateForm'
import {
  findNearbyFork,
  type TrackForkMatch,
  type TrackForkSource,
  type TrackLineSource,
  type TrackNetwork,
} from '@/utils/geo-track-merge'

/** Псевдотип секции «Развилка»: уходит не в `geo_objects`, а в `geo_track_forks`. */
export const FORK_TYPE_CODE = '__fork'

/** Количество лучей развилки: 3/4/5/6 (5 разрешено миграцией 154). */
export type ForkArms = 3 | 4 | 5 | 6

export interface TrackPointPhoto {
  key: string
  name: string
  src: string
  file?: File
  prepared: boolean
  revokeUrl: boolean
}

export interface TrackPointDraft {
  key: string
  entry: KmzPointEntry
  /** '', '__skip', '__fork' или код точечного типа из справочника. */
  typeCode: string
  arms: ForkArms
  description: string
  photos: TrackPointPhoto[]
  selectedPhotoKey: string | null
  /** Координаты уже есть на карте: обычный тип нельзя, только пропуск/развилка. */
  duplicate: boolean
  /**
   * Развилка существующего трека своей сети в круге 10 м. Если такую точку
   * пометить «Развилкой», она не публикуется: всё совмещается на развилке
   * существующего трека (25.12.2026).
   */
  forkMatch: TrackForkMatch | null
  /** Точку-развилку автоматически убрали из публикации: рядом уже есть развилка. */
  forkAutoSkipped: boolean
  published: boolean
}

interface TrackMediaItem {
  key: string
  kind: 'audio' | 'video'
  name: string
  src: string
}

export interface GeoTrackPointsFormOptions {
  /** Найти на карте точки с теми же координатами (как у «Новой точки»). */
  findExistingPoints: (
    points: readonly KmzPoint[],
  ) => Promise<readonly KmzPoint[]>
  /** Файл трека, из которого читаются аудио/видео вложений. */
  getSourceFile: () => File | null
  /** Формат исходника для `sourceFormat` на сервере. */
  getSourceFormat: () => 'gpx' | 'kml' | 'kmz'
}

export interface TrackPointsPublishResult {
  points: GeoFeature[]
  forks: number
  error: string | null
}

/**
 * Секции точек трека в форме «Новый трек» (25.12.2026).
 *
 * Состояние живёт у страницы, как и у `useGeoPointCreateForm`: полный экран
 * пересоздаёт форму через `Teleport`, а черновые секции терять нельзя.
 * Здесь — типы (развилка/пропуск/обычная точка), описание, фото и медиа,
 * проверка дублей и публикация точек/развилок на уже созданном треке.
 */
export function useGeoTrackPointsForm(options: GeoTrackPointsFormOptions) {
  const drafts = ref<TrackPointDraft[]>([])
  const activeIndex = ref<number | null>(null)
  const duplicateChecking = ref(false)
  const duplicateCheckError = ref<string | null>(null)
  const busy = ref(false)

  const mediaItems = ref<TrackMediaItem[]>([])
  const mediaLoading = ref(false)
  const mediaError = ref<string | null>(null)
  const lightboxSrc = ref<string | null>(null)
  const lightboxAlt = ref('Фото')
  const existingSources = ref<TrackLineSource[]>([])
  const existingForks = ref<TrackForkSource[]>([])
  const forkNetwork = ref<TrackNetwork>('main')

  let draftKeySeq = 0
  let photoKeySeq = 0
  let mediaKeySeq = 0
  let parseSeq = 0
  let mediaSeq = 0

  const activeDraft = computed<TrackPointDraft | null>(() =>
    activeIndex.value === null
      ? null
      : (drafts.value[activeIndex.value] ?? null),
  )
  const activeDraftKey = computed(() => activeDraft.value?.key ?? null)
  const markers = computed<
    { lat: number; lng: number; filled?: boolean }[]
  >(() =>
    drafts.value.map((draft) => ({
      lat: draft.entry.lat,
      lng: draft.entry.lng,
      // Заполненная точка (выбран тип) на карте зелёная, пустая — красная.
      filled:
        draft.typeCode !== '' && draft.typeCode !== SKIP_TYPE_CODE,
    })),
  )
  const pendingCount = computed(
    () =>
      drafts.value.filter(
        (draft) =>
          !draft.published &&
          draft.typeCode !== '' &&
          draft.typeCode !== SKIP_TYPE_CODE,
      ).length,
  )

  function coordinateKey(lat: number, lng: number): string {
    return `${lng.toFixed(9)},${lat.toFixed(9)}`
  }

  function releasePhoto(photo: TrackPointPhoto): void {
    if (photo.revokeUrl) URL.revokeObjectURL(photo.src)
  }

  function clearMedia(): void {
    mediaSeq += 1
    for (const item of mediaItems.value) URL.revokeObjectURL(item.src)
    mediaItems.value = []
    mediaLoading.value = false
    mediaError.value = null
  }

  function clearDrafts(): void {
    for (const draft of drafts.value) {
      for (const photo of draft.photos) releasePhoto(photo)
    }
    drafts.value = []
    activeIndex.value = null
    lightboxSrc.value = null
    duplicateChecking.value = false
    duplicateCheckError.value = null
    clearMedia()
  }

  function makeDraft(entry: KmzPointEntry): TrackPointDraft {
    const photos: TrackPointPhoto[] = entry.photos.map((photo) => {
      const file = new File([new Uint8Array(photo.data)], photo.name, {
        type: photo.mime,
      })
      return {
        key: `photo-${++photoKeySeq}`,
        name: photo.name,
        src: URL.createObjectURL(file),
        file,
        prepared: false,
        revokeUrl: true,
      }
    })
    return {
      key: `track-point-${++draftKeySeq}`,
      entry,
      typeCode: '',
      arms: 3,
      description: pointDescriptionText(entry),
      photos,
      selectedPhotoKey: photos.length === 1 ? (photos[0]?.key ?? null) : null,
      duplicate: false,
      forkMatch: null,
      forkAutoSkipped: false,
      published: false,
    }
  }

  /** Пересчитать ближайшую существующую развилку для каждой точки. */
  function applyForkMatches(): void {
    for (const draft of drafts.value) {
      const match = findNearbyFork(
        { lat: draft.entry.lat, lng: draft.entry.lng },
        existingSources.value,
        existingForks.value,
        forkNetwork.value,
      )
      draft.forkMatch = match
      if (draft.typeCode === FORK_TYPE_CODE && match !== null) {
        draft.typeCode = SKIP_TYPE_CODE
        draft.forkAutoSkipped = true
      } else if (match === null) {
        draft.forkAutoSkipped = false
      }
    }
  }

  /**
   * Передать существующие треки и развилки своей сети для проверки новых
   * точек-развилок. Вызывается из страницы после загрузки контекста нового
   * трека; при смене сети контекст перечитывается.
   */
  function setExistingForks(
    sources: readonly TrackLineSource[],
    forks: readonly TrackForkSource[],
    network: TrackNetwork,
  ): void {
    existingSources.value = [...sources]
    existingForks.value = [...forks]
    forkNetwork.value = network
    applyForkMatches()
  }

  /**
   * Пометить дубли. Обычная точка с теми же координатами получает жёсткий
   * пропуск, как в «Новой точке»; развилкой такая точка стать может —
   * развилка не живёт в `geo_objects` и в дубли точек не попадает.
   */
  async function markDuplicates(seq: number): Promise<void> {
    const points = drafts.value.map((draft) => ({
      lat: draft.entry.lat,
      lng: draft.entry.lng,
    }))
    if (points.length === 0) return

    duplicateChecking.value = true
    duplicateCheckError.value = null
    try {
      const existing = await options.findExistingPoints(points)
      if (seq !== parseSeq) return
      const keys = new Set(
        existing.map((point) => coordinateKey(point.lat, point.lng)),
      )
      for (const draft of drafts.value) {
        if (keys.has(coordinateKey(draft.entry.lat, draft.entry.lng))) {
          draft.duplicate = true
          if (draft.typeCode !== FORK_TYPE_CODE) {
            draft.typeCode = SKIP_TYPE_CODE
          }
        }
      }
      if (activeIndex.value !== null) {
        const active = drafts.value[activeIndex.value]
        if (active?.duplicate && active.typeCode !== FORK_TYPE_CODE) {
          const next = drafts.value.findIndex((draft) => !draft.duplicate)
          activeIndex.value = next >= 0 ? next : null
        }
      }
    } catch (error) {
      if (seq !== parseSeq) return
      duplicateCheckError.value =
        error instanceof Error
          ? error.message
          : 'Не удалось проверить, есть ли точки на карте'
    } finally {
      if (seq === parseSeq) duplicateChecking.value = false
    }
  }

  /** Загрузить секции из точек KMZ/KML; источник уже выбран в родителе. */
  function setEntries(entries: readonly KmzPointEntry[]): void {
    parseSeq += 1
    clearDrafts()
    existingSources.value = []
    existingForks.value = []
    drafts.value = entries.map(makeDraft)
    // Все секции точек на треке изначально свёрнуты, даже первая.
    activeIndex.value = null
    if (drafts.value.length > 0) void markDuplicates(parseSeq)
  }

  function reset(): void {
    parseSeq += 1
    clearDrafts()
    existingSources.value = []
    existingForks.value = []
  }

  async function loadDraftMedia(draft: TrackPointDraft | null): Promise<void> {
    clearMedia()
    const file = options.getSourceFile()
    if (!draft || !file) return
    const refs = [...draft.entry.audio, ...draft.entry.video]
    if (refs.length === 0) return
    const seq = mediaSeq
    mediaLoading.value = true
    try {
      for (const mediaRef of refs) {
        if (seq !== mediaSeq) return
        const data = await readKmzAttachment(file, mediaRef.path).catch(
          () => null,
        )
        if (!data) continue
        const blob = new Blob([new Uint8Array(data)], { type: mediaRef.mime })
        const src = URL.createObjectURL(blob)
        if (seq !== mediaSeq) {
          URL.revokeObjectURL(src)
          return
        }
        mediaItems.value.push({
          key: `media-${++mediaKeySeq}`,
          kind: mediaRef.kind,
          name: mediaRef.name,
          src,
        })
      }
    } catch (error) {
      if (seq === mediaSeq) {
        mediaError.value =
          error instanceof Error ? error.message : 'Не удалось прочитать медиа'
      }
    } finally {
      if (seq === mediaSeq) mediaLoading.value = false
    }
  }

  watch(activeDraftKey, () => {
    void loadDraftMedia(activeDraft.value)
  })

  function activatePoint(index: number): void {
    activeIndex.value = activeIndex.value === index ? null : index
  }

  function openPoint(index: number): void {
    if (index < 0 || index >= drafts.value.length) return
    activeIndex.value = index
  }

  function onTypeChange(draft: TrackPointDraft, event: Event): void {
    const value = (event.target as HTMLSelectElement).value
    // У дубля обычный точечный тип запрещён: только пропуск или развилка.
    if (
      draft.duplicate &&
      value !== FORK_TYPE_CODE &&
      value !== SKIP_TYPE_CODE
    ) {
      draft.typeCode = SKIP_TYPE_CODE
      return
    }
    draft.forkAutoSkipped = false
    if (value === FORK_TYPE_CODE) {
      // Рядом уже есть развилка своей сети: новую не публикуем, всё
      // совмещается на развилке существующего трека.
      const match = findNearbyFork(
        { lat: draft.entry.lat, lng: draft.entry.lng },
        existingSources.value,
        existingForks.value,
        forkNetwork.value,
      )
      draft.forkMatch = match
      if (match !== null) {
        draft.typeCode = SKIP_TYPE_CODE
        draft.forkAutoSkipped = true
        return
      }
    }
    draft.typeCode = value
    if (value === FORK_TYPE_CODE) {
      // Развилке фото нужно из трека: если в точке оно есть, берём первое,
      // чтобы не заставлять выбирать его отдельно.
      if (draft.selectedPhotoKey === null && draft.photos.length > 0) {
        draft.selectedPhotoKey = draft.photos[0]!.key
      }
    }
    if (value === SKIP_TYPE_CODE) activeIndex.value = null
  }

  function onForkArmsChange(draft: TrackPointDraft, event: Event): void {
    const raw = (event.target as HTMLInputElement).value
    const arms = Number(raw)
    if (arms === 3 || arms === 4 || arms === 5 || arms === 6) draft.arms = arms
  }

  function onPhotoCheck(
    draft: TrackPointDraft,
    photo: TrackPointPhoto,
    event: Event,
  ): void {
    const checked = (event.target as HTMLInputElement).checked
    if (checked) draft.selectedPhotoKey = photo.key
    else if (draft.selectedPhotoKey === photo.key) {
      draft.selectedPhotoKey = null
    }
  }

  async function onPhotoImport(
    draft: TrackPointDraft,
    event: Event,
  ): Promise<void> {
    const input = event.target as HTMLInputElement
    const files = input.files ? [...input.files] : []
    input.value = ''
    if (files.length === 0) return
    // Развилке свои фото не нужны: только то, что пришло с точкой трека.
    if (draft.typeCode === FORK_TYPE_CODE) return

    const preparedFiles: File[] = []
    try {
      for (const file of files) {
        const square = await toSquarePhoto(file)
        preparedFiles.push(new File([square], file.name, { type: 'image/jpeg' }))
      }
    } catch (error) {
      mediaError.value =
        error instanceof Error ? error.message : 'Не удалось подготовить фото'
      return
    }

    if (!drafts.value.includes(draft)) return
    let firstKey: string | null = null
    for (const file of preparedFiles) {
      const preview = URL.createObjectURL(file)
      const key = `photo-${++photoKeySeq}`
      draft.photos.push({
        key,
        name: file.name,
        src: preview,
        file,
        prepared: true,
        revokeUrl: true,
      })
      if (firstKey === null) firstKey = key
    }
    if (firstKey !== null) draft.selectedPhotoKey = firstKey
  }

  function openPhoto(photo: TrackPointPhoto): void {
    lightboxSrc.value = photo.src
    lightboxAlt.value = photo.name
  }

  function closeLightbox(): void {
    lightboxSrc.value = null
  }

  async function buildDraftPayload(
    draft: TrackPointDraft,
    kind: 'point' | 'fork',
  ): Promise<GeoTrackPayload> {
    const payload: GeoTrackPayload = {
      description: draft.description,
      file: new File(
        [
          buildPointKml({
            lat: draft.entry.lat,
            lng: draft.entry.lng,
          }),
        ],
        'point.kml',
        { type: 'application/vnd.google-earth.kml+xml' },
      ),
      sourceFormat: options.getSourceFormat(),
    }
    if (kind === 'point') payload.typeCode = draft.typeCode
    else payload.arms = draft.arms

    const selected =
      draft.photos.find((photo) => photo.key === draft.selectedPhotoKey) ?? null
    if (selected) {
      let upload: File | null = null
      if (selected.prepared && selected.file) {
        upload = selected.file
      } else if (selected.file) {
        const square = await toSquarePhoto(selected.file)
        upload = new File([square], selected.name, { type: 'image/jpeg' })
      }
      if (upload) payload.photos = [upload]
    }
    return payload
  }

  function removePublishedDrafts(): void {
    for (const draft of drafts.value) {
      if (!draft.published) continue
      for (const photo of draft.photos) releasePhoto(photo)
    }
    drafts.value = drafts.value.filter((draft) => !draft.published)
    activeIndex.value = null
  }

  /**
   * Опубликовать выбранные точки и развилки на треке. Пропущенные и «не
   * задан» не отправляются. Успешно созданные секции убираются, а при
   * частичном сбое оставшиеся остаются в форме для повтора.
   */
  async function publishRemaining(
    trackId: string,
  ): Promise<TrackPointsPublishResult> {
    if (busy.value) return { points: [], forks: 0, error: null }
    busy.value = true
    const points: GeoFeature[] = []
    let forks = 0
    try {
      applyForkMatches()
      for (const draft of [...drafts.value]) {
        if (
          draft.published ||
          draft.typeCode === '' ||
          draft.typeCode === SKIP_TYPE_CODE
        ) {
          continue
        }
        const kind =
          draft.typeCode === FORK_TYPE_CODE ? 'fork' : 'point'
        const payload = await buildDraftPayload(draft, kind)
        if (kind === 'fork') {
          await createGeoObjectFork(trackId, payload)
          forks += 1
        } else {
          payload.trackId = trackId
          const saved = await createGeoObjectPoint(payload)
          points.push(saved)
        }
        draft.published = true
      }
      removePublishedDrafts()
      return { points, forks, error: null }
    } catch (error) {
      removePublishedDrafts()
      return {
        points,
        forks,
        error:
          error instanceof Error
            ? error.message
            : 'Не удалось сохранить точку трека',
      }
    } finally {
      busy.value = false
    }
  }

  return reactive({
    drafts,
    activeIndex,
    activeDraft,
    duplicateChecking,
    duplicateCheckError,
    busy,
    mediaItems,
    mediaLoading,
    mediaError,
    lightboxSrc,
    lightboxAlt,
    markers,
    pendingCount,
    setEntries,
    setExistingForks,
    reset,
    activatePoint,
    openPoint,
    onTypeChange,
    onForkArmsChange,
    onPhotoCheck,
    onPhotoImport,
    openPhoto,
    closeLightbox,
    publishRemaining,
  })
}

export type GeoTrackPointsFormApi = ReturnType<typeof useGeoTrackPointsForm>

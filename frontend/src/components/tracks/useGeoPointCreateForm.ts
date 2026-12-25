import {
  computed,
  nextTick,
  onBeforeUnmount,
  reactive,
  ref,
  watch,
} from 'vue'

import { createGeoObjectPoint, type GeoTrackPayload } from '@/api/geo'
import { toSquarePhoto } from '@/utils/photo'
import {
  buildPointKml,
  isZipFile,
  parseKmlFile,
  parseKmzFile,
  readKmzAttachment,
  type KmzPoint,
  type KmzPointEntry,
} from '@/utils/kmz'
import type { GeoFeature } from '@/types/geo'

/**
 * Псевдотип для секции «пропустить»: не уходит в справочник и на сервер,
 * просто выключает точку из публикации. Значение с префиксом, чтобы не
 * совпало ни с одним реальным кодом гео-типа.
 */
export const SKIP_TYPE_CODE = '__skip'

/**
 * Описание точки в поле «Описание»: только текст описания из трека.
 *
 * Имя «Точка №» — это техническая подпись Locus, в описание ей не место:
 * иначе поле начинается с «Точка 8», и владелец видит чужую нумерацию.
 * Если описания нет, оставляем осмысленное имя (например, «Дубинина»),
 * но общее «Точка N» не подставляем. Общая функция для формы «Новая точка»
 * и секций точек трека в форме «Новый трек» (25.12.2026).
 */
export function pointDescriptionText(entry: KmzPointEntry): string {
  const description = entry.description.trim()
  if (description !== '') return description
  const name = entry.name.trim()
  return /^Точка\s*№?\s*\d+$/i.test(name) ? '' : name
}

/**
 * Состояние формы «Новая точка» (24.12.2026).
 *
 * Логика живёт в странице, а не в компоненте формы: при переключении
 * полного экрана форма переезжает через `Teleport` и пересоздаётся, а
 * черновые точки KMZ терять нельзя. Поэтому состояние и разбор файла
 * остаются жить в родителе, пока форма закрыта.
 */
export interface GeoPointCreateFormOptions {
  /** Часть точек уже создана (в том числе при частичном сбое). */
  onCreated: (features: GeoFeature[]) => void | Promise<void>
  /** Все точки созданы — форму можно закрывать. */
  onPublished: (features: GeoFeature[]) => void | Promise<void>
  /**
   * Найти на карте точки с теми же координатами, что и черновые (любых
   * точечных типов). Такая точка становится жёстким «пропустить»: её нельзя
   * опубликовать или выбрать другой тип.
   */
  findExistingPoints?: (
    points: readonly KmzPoint[],
  ) => Promise<readonly KmzPoint[]>
}

interface DraftPhoto {
  key: string
  name: string
  src: string
  /** Исходник из KMZ или уже подготовленный квадрат ручного фото. */
  file?: File
  /** Ручное фото уже приведено к 400×400 на клиенте. */
  prepared: boolean
  revokeUrl: boolean
}

interface DraftMediaItem {
  key: string
  kind: 'audio' | 'video'
  name: string
  src: string
}

interface PointDraft {
  key: string
  /** Точка из файла; у ссылки nakarte — `null`. */
  entry: KmzPointEntry | null
  typeCode: string
  description: string
  photos: DraftPhoto[]
  selectedPhotoKey: string | null
  /** Эта точка уже создана на сервере при частичном сбое. */
  published: boolean
  /** Точка с теми же координатами уже есть на карте: жёсткое «пропустить». */
  duplicate: boolean
}

export function useGeoPointCreateForm(options: GeoPointCreateFormOptions) {
  const source = ref<'file' | 'link'>('file')
  const link = ref('')
  const sourceFile = ref<File | null>(null)
  const parsedFormat = ref<'kmz' | 'kml' | null>(null)
  const fileParsing = ref(false)
  const fileError = ref<string | null>(null)
  /** Проверка совпадения координат с точками на карте ещё идёт. */
  const duplicateChecking = ref(false)
  const duplicateCheckError = ref<string | null>(null)

  const pointDrafts = ref<PointDraft[]>([])
  const draftPoints = ref<{ lat: number; lng: number; filled?: boolean }[]>([])
  const draftActiveIndex = ref<number | null>(null)
  const errorMessage = ref<string | null>(null)
  const busy = ref(false)

  const mediaItems = ref<DraftMediaItem[]>([])
  const mediaLoading = ref(false)
  const mediaError = ref<string | null>(null)

  const lightboxSrc = ref<string | null>(null)
  const lightboxAlt = ref('Фото')

  let draftKeySeq = 0
  let photoKeySeq = 0
  let mediaKeySeq = 0
  let parseSeq = 0
  let mediaSeq = 0

  const activeDraft = computed<PointDraft | null>(() =>
    draftActiveIndex.value === null
      ? null
      : (pointDrafts.value[draftActiveIndex.value] ?? null),
  )
  const activeDraftKey = computed(() => activeDraft.value?.key ?? null)
  const untypedCount = computed(
    () => pointDrafts.value.filter((draft) => draft.typeCode === '').length,
  )

  /**
   * Координаты для карты: у ссылки nakarte геометрии до сервера нет.
   * `filled` — у точки выбран настоящий тип (не «не задан» и не «пропустить»):
   * на карте такой шарик зелёный, остальные красные (25.12.2026).
   */
  const markers = computed<
    { lat: number; lng: number; filled?: boolean }[]
  >(() =>
    pointDrafts.value.flatMap((draft) =>
      draft.entry
        ? [
            {
              lat: draft.entry.lat,
              lng: draft.entry.lng,
              filled:
                draft.typeCode !== '' &&
                draft.typeCode !== SKIP_TYPE_CODE,
            },
          ]
        : [],
    ),
  )

  watch(
    markers,
    (points) => {
      draftPoints.value = points
    },
    { immediate: true },
  )

  /**
   * Описание точки в поле «Описание»: только текст описания из трека.
   *
   * Имя «Точка №» — это техническая подпись Locus, в описание ей не место:
   * иначе поле начинается с «Точка 8», и владелец видит чужую нумерацию.
   * Если описания нет, оставляем осмысленное имя (например, «Дубинина»),
   * но общее «Точка N» не подставляем.
   */
  function pointDescription(entry: KmzPointEntry): string {
    return pointDescriptionText(entry)
  }

  /** Ключ координат с той же точностью, с которой их отдаёт GeoJSON сервера. */
  function coordinateKey(lat: number, lng: number): string {
    return `${lng.toFixed(9)},${lat.toFixed(9)}`
  }

  /**
   * Пометить точки, координаты которых уже есть на карте.
   *
   * Такая точка получает жёсткое «пропустить» (`duplicate`), тип ей больше
   * не выбирается, и на сервер она не уходит. Активная секция, если она
   * оказалась дублем, переводится на первую оставшуюся.
   */
  async function markExistingDuplicates(seq: number): Promise<void> {
    const findExisting = options.findExistingPoints
    if (!findExisting) return
    const points = pointDrafts.value.flatMap((draft) =>
      draft.entry ? [{ lat: draft.entry.lat, lng: draft.entry.lng }] : [],
    )
    if (points.length === 0) return

    duplicateChecking.value = true
    duplicateCheckError.value = null
    try {
      const existing = await findExisting(points)
      if (seq !== parseSeq) return
      const keys = new Set(
        existing.map((point) => coordinateKey(point.lat, point.lng)),
      )
      for (const draft of pointDrafts.value) {
        if (
          draft.entry &&
          keys.has(coordinateKey(draft.entry.lat, draft.entry.lng))
        ) {
          draft.duplicate = true
          draft.typeCode = SKIP_TYPE_CODE
        }
      }
      if (draftActiveIndex.value !== null) {
        const active = pointDrafts.value[draftActiveIndex.value]
        if (active?.duplicate) {
          const next = pointDrafts.value.findIndex((draft) => !draft.duplicate)
          draftActiveIndex.value = next >= 0 ? next : null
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

  function releasePhoto(photo: DraftPhoto): void {
    if (photo.revokeUrl) URL.revokeObjectURL(photo.src)
  }

  /** Освободить временные аудио/видео активной точки. */
  function clearMedia(): void {
    mediaSeq += 1
    for (const item of mediaItems.value) URL.revokeObjectURL(item.src)
    mediaItems.value = []
    mediaLoading.value = false
    mediaError.value = null
  }

  /** Убрать все черновые точки и их временные ссылки. */
  function clearDrafts(): void {
    for (const draft of pointDrafts.value) {
      for (const photo of draft.photos) releasePhoto(photo)
    }
    pointDrafts.value = []
    draftPoints.value = []
    draftActiveIndex.value = null
    lightboxSrc.value = null
    clearMedia()
  }

  /** Сбросить файл, точки и ошибки, но оставить выбор источника. */
  function clearSourceState(): void {
    parseSeq += 1
    clearDrafts()
    sourceFile.value = null
    parsedFormat.value = null
    fileParsing.value = false
    fileError.value = null
    duplicateChecking.value = false
    duplicateCheckError.value = null
    errorMessage.value = null
  }

  function makeDraftFromEntry(entry: KmzPointEntry): PointDraft {
    const photos: DraftPhoto[] = entry.photos.map((photo) => {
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
      key: `point-${++draftKeySeq}`,
      entry,
      typeCode: '',
      description: pointDescription(entry),
      photos,
      selectedPhotoKey: photos.length === 1 ? photos[0]!.key : null,
      published: false,
      duplicate: false,
    }
  }

  /** Ссылка nakarte даёт одну точку: секция есть сразу, геометрия — на сервере. */
  function makeLinkDraft(): PointDraft {
    return {
      key: `point-${++draftKeySeq}`,
      entry: null,
      typeCode: '',
      description: '',
      photos: [],
      selectedPhotoKey: null,
      published: false,
      duplicate: false,
    }
  }

  /** Ссылка nakarte даёт одну точку: секция появляется, когда ссылка введена. */
  watch(source, (value) => {
    clearSourceState()
    if (value === 'link' && link.value.trim() !== '') {
      pointDrafts.value = [makeLinkDraft()]
      // Все секции точек изначально свёрнуты, даже единственная.
      draftActiveIndex.value = null
    }
  })

  watch(link, (value) => {
    if (source.value !== 'link') return
    if (value.trim() === '') {
      if (pointDrafts.value.some((draft) => draft.entry === null)) {
        clearDrafts()
      }
      return
    }
    if (pointDrafts.value.length === 0) {
      pointDrafts.value = [makeLinkDraft()]
      draftActiveIndex.value = null
    }
  })

  async function loadDraftMedia(draft: PointDraft | null): Promise<void> {
    clearMedia()
    if (!draft?.entry || !sourceFile.value) return
    const refs = [...draft.entry.audio, ...draft.entry.video]
    if (refs.length === 0) return
    const file = sourceFile.value
    const seq = mediaSeq
    mediaLoading.value = true
    try {
      for (const mediaRef of refs) {
        if (seq !== mediaSeq) return
        const data = await readKmzAttachment(file, mediaRef.path).catch(() => null)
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

  function setSource(value: 'file' | 'link'): void {
    source.value = value
  }

  function onLinkInput(event: Event): void {
    link.value = (event.target as HTMLInputElement).value
  }

  function closeLightbox(): void {
    lightboxSrc.value = null
  }

  function activatePoint(index: number): void {
    draftActiveIndex.value = draftActiveIndex.value === index ? null : index
  }

  /** Клик по шарику на карте открывает соответствующую секцию. */
  function openPoint(index: number): void {
    if (index < 0 || index >= pointDrafts.value.length) return
    draftActiveIndex.value = index
  }

  /**
   * Смена типа точки. «Пропустить» — псевдотип: секция сразу сворачивается
   * и краснеет, а точка не уходит на сервер.
   */
  function onTypeChange(draft: PointDraft, event: Event): void {
    // У точки, которая уже есть на карте, типа быть не должно: жёсткий пропуск.
    if (draft.duplicate) return
    draft.typeCode = (event.target as HTMLSelectElement).value
    if (draft.typeCode === SKIP_TYPE_CODE) draftActiveIndex.value = null
  }

  async function onFileChange(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement
    const file = input.files?.[0] ?? null
    input.value = ''
    if (!file) return

    clearSourceState()
    sourceFile.value = file
    fileParsing.value = true
    const seq = ++parseSeq
    try {
      let parsed = null
      if ((await isZipFile(file)) || /\.kmz$/i.test(file.name)) {
        parsed = await parseKmzFile(file)
      } else if (/\.kml$/i.test(file.name)) {
        parsed = await parseKmlFile(file)
      }
      if (seq !== parseSeq) return
      if (!parsed) {
        fileError.value = 'Для точки нужен KMZ/KML-файл'
        return
      }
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
      if (entries.length === 0) {
        fileError.value =
          parsed.segments.length > 0
            ? 'В файле нет точки — это линия, а не точка'
            : 'В файле нет точки'
        return
      }
      parsedFormat.value = parsed.format
      pointDrafts.value = entries.map(makeDraftFromEntry)
      // Даже первая секция точки открывается свёрнутой (25.12.2026).
      draftActiveIndex.value = null
      void markExistingDuplicates(seq)
    } catch (error) {
      if (seq !== parseSeq) return
      sourceFile.value = null
      parsedFormat.value = null
      pointDrafts.value = []
      draftActiveIndex.value = null
      fileError.value =
        error instanceof Error ? error.message : 'Не удалось прочитать KMZ'
    } finally {
      if (seq === parseSeq) fileParsing.value = false
    }
  }

  function onPhotoCheck(
    draft: PointDraft,
    photo: DraftPhoto,
    event: Event,
  ): void {
    const checked = (event.target as HTMLInputElement).checked
    if (checked) draft.selectedPhotoKey = photo.key
    else if (draft.selectedPhotoKey === photo.key) {
      draft.selectedPhotoKey = null
    }
  }

  async function onPhotoImport(draft: PointDraft, event: Event): Promise<void> {
    const input = event.target as HTMLInputElement
    const files = input.files ? [...input.files] : []
    input.value = ''
    if (files.length === 0) return

    // Общий формат фото — квадрат 400×400: клиент режет и поворачивает по
    // EXIF, сервер пережмёт в WebP. В базу уходит только одно выбранное фото.
    const preparedFiles: File[] = []
    try {
      for (const file of files) {
        const square = await toSquarePhoto(file)
        preparedFiles.push(new File([square], file.name, { type: 'image/jpeg' }))
      }
    } catch (error) {
      errorMessage.value =
        error instanceof Error ? error.message : 'Не удалось подготовить фото'
      return
    }

    if (!pointDrafts.value.includes(draft)) return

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

  function openPhoto(photo: DraftPhoto): void {
    lightboxSrc.value = photo.src
    lightboxAlt.value = photo.name
  }

  async function buildPayload(draft: PointDraft): Promise<GeoTrackPayload> {
    const payload: GeoTrackPayload = {
      typeCode: draft.typeCode,
      description: draft.description,
    }
    if (source.value === 'link') {
      payload.nakarteUrl = link.value
    } else if (draft.entry && sourceFile.value) {
      payload.file = new File([buildPointKml(draft.entry)], 'point.kml', {
        type: 'application/vnd.google-earth.kml+xml',
      })
      payload.sourceFormat = parsedFormat.value ?? 'kml'
    }

    const selected =
      draft.photos.find((photo) => photo.key === draft.selectedPhotoKey) ?? null
    if (selected) {
      try {
        let upload: File | null = null
        if (selected.prepared && selected.file) {
          upload = selected.file
        } else if (selected.file) {
          const square = await toSquarePhoto(selected.file)
          upload = new File([square], selected.name, { type: 'image/jpeg' })
        }
        if (upload) payload.photos = [upload]
      } catch (error) {
        throw new Error(
          error instanceof Error ? error.message : 'Не удалось подготовить фото',
        )
      }
    }
    return payload
  }

  /** Убрать успешно созданные точки после частичного сбоя. */
  function removePublishedDrafts(): void {
    for (const draft of pointDrafts.value) {
      if (!draft.published) continue
      for (const photo of draft.photos) releasePhoto(photo)
    }
    pointDrafts.value = pointDrafts.value.filter((draft) => !draft.published)
    draftActiveIndex.value = null
  }

  async function publish(): Promise<void> {
    if (busy.value) return
    errorMessage.value = null

    if (fileParsing.value) {
      errorMessage.value = 'Файл ещё читается — подожди немного'
      return
    }
    if (duplicateChecking.value) {
      errorMessage.value = 'Проверяю, нет ли точек на карте — подожди немного'
      return
    }
    if (duplicateCheckError.value !== null) {
      errorMessage.value = duplicateCheckError.value
      return
    }
    if (source.value === 'file' && !sourceFile.value) {
      errorMessage.value = 'Выберите KMZ/KML-файл'
      return
    }
    if (source.value === 'link' && link.value.trim() === '') {
      errorMessage.value = 'Вставьте ссылку nakarte'
      return
    }
    if (pointDrafts.value.length === 0) {
      errorMessage.value =
        source.value === 'file'
          ? 'В файле нет точки'
          : 'Нет точки для публикации'
      return
    }
    // Точки без типа («не задан») при публикации молча пропускаются, как и
    // явно пропущенные: пользователь не обязан проходить все секции.
    const pending = pointDrafts.value.filter(
      (draft) =>
        !draft.published &&
        draft.typeCode !== '' &&
        draft.typeCode !== SKIP_TYPE_CODE,
    )
    if (pending.length === 0) {
      errorMessage.value = 'Все точки пропущены — нечего публиковать'
      return
    }

    busy.value = true
    const created: GeoFeature[] = []
    try {
      for (const draft of [...pointDrafts.value]) {
        if (
          draft.published ||
          draft.typeCode === '' ||
          draft.typeCode === SKIP_TYPE_CODE
        ) {
          continue
        }
        const saved = await createGeoObjectPoint(await buildPayload(draft))
        draft.published = true
        created.push(saved)
      }
      // `onPublished` сам покажет последнюю точку и перечитает карту.
      await options.onPublished(created)
    } catch (error) {
      removePublishedDrafts()
      const detail =
        error instanceof Error ? error.message : 'Не удалось сохранить точку'
      errorMessage.value =
        created.length > 0
          ? `Опубликовано точек: ${created.length}. Не удалось сохранить следующую: ${detail}`
          : detail
      if (created.length > 0) await options.onCreated(created)
    } finally {
      busy.value = false
    }
  }

  /** Сбросить форму целиком: источник, файл, секции, медиа и ошибки. */
  function reset(): void {
    parseSeq += 1
    source.value = 'file'
    link.value = ''
    lightboxSrc.value = null
    lightboxAlt.value = 'Фото'
    busy.value = false
    clearSourceState()
  }

  /** После ошибки типов подкрутить раскрытую секцию в видимую область. */
  watch(draftActiveIndex, (index) => {
    if (index === null) return
    void nextTick(() => {
      const selector = `[data-test="geo-form-point-${index}"]`
      document.querySelector(selector)?.scrollIntoView?.({ block: 'nearest' })
    })
  })

  onBeforeUnmount(() => {
    reset()
  })

  return reactive({
    source,
    link,
    sourceFile,
    fileParsing,
    fileError,
    duplicateChecking,
    duplicateCheckError,
    pointDrafts,
    draftPoints,
    markers,
    draftActiveIndex,
    errorMessage,
    busy,
    mediaItems,
    mediaLoading,
    mediaError,
    lightboxSrc,
    lightboxAlt,
    untypedCount,
    setSource,
    onLinkInput,
    closeLightbox,
    activatePoint,
    openPoint,
    onTypeChange,
    onFileChange,
    onPhotoCheck,
    onPhotoImport,
    openPhoto,
    publish,
    reset,
  })
}

export type GeoPointCreateFormApi = ReturnType<typeof useGeoPointCreateForm>

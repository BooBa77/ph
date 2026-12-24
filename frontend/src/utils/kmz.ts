/**
 * Разбор KMZ/KML в браузере (18.12.2026).
 *
 * Большие KMZ бывают из-за фото, аудио и видео. Загружать такой архив на
 * сервер целиком нельзя: на сервер уходит только геометрия и одно
 * выбранное фото. Поэтому ZIP читается здесь, по центральному каталогу,
 * а распаковываются только `doc.kml` и нужные картинки — видео/аудио не
 * читаются и никуда не едут.
 *
 * Формат определяем по содержимому: ZIP-сигнатура — KMZ, XML с `<kml>` —
 * обычный KML (его поддерживаем молча, в интерфейсе пишем KMZ).
 * Внешних библиотек нет: для deflate используем `DecompressionStream`,
 * который есть во всех современных браузерах.
 */

export interface KmzPoint {
  lat: number
  lng: number
}

export interface KmzPhoto {
  /** Имя файла внутри KMZ (для подписи и `File.name`). */
  name: string
  /** Нормализованный путь внутри архива. */
  path: string
  mime: string
  data: Uint8Array
}

/** Аудио/видео вложение точки: данные читаются лениво, только для выбранной. */
export interface KmzMediaRef {
  /** Имя файла внутри KMZ. */
  name: string
  /** Нормализованный путь внутри архива; по нему читаем данные. */
  path: string
  mime: string
  kind: 'audio' | 'video'
}

/** Точка из файла со своим текстом и медиа (18.12.2026). */
export interface KmzPointEntry extends KmzPoint {
  name: string
  description: string
  photos: KmzPhoto[]
  audio: KmzMediaRef[]
  video: KmzMediaRef[]
}

export interface ParsedLocalTrack {
  format: 'kmz' | 'kml'
  segments: KmzPoint[][]
  points: KmzPoint[]
  /** Точки с подписями и медиа; у KML без вложений — тоже. */
  pointEntries?: KmzPointEntry[]
  photos: KmzPhoto[]
}

/** Сколько фото из KMZ вообще рассматриваем — как на сервере. */
export const MAX_KMZ_PHOTOS = 20

/** Предел распаковки одной записи: фото бывают большими, но не безмерно. */
const MAX_ENTRY_BYTES = 80 * 1024 * 1024
const MAX_ENTRIES = 10_000

const IMAGE_EXTENSION = /\.(jpe?g|png|webp)$/i
const AUDIO_EXTENSION = /\.(mp3|wav|ogg|oga|m4a|aac|flac|opus|amr)$/i
const VIDEO_EXTENSION = /\.(mp4|mov|webm|mkv|avi|3gp|m4v|ogv)$/i

const AUDIO_MIME: Record<string, string> = {
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  oga: 'audio/ogg',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  flac: 'audio/flac',
  opus: 'audio/opus',
  amr: 'audio/amr',
}

const VIDEO_MIME: Record<string, string> = {
  mp4: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
  mkv: 'video/x-matroska',
  avi: 'video/x-msvideo',
  '3gp': 'video/3gpp',
  m4v: 'video/mp4',
  ogv: 'video/ogg',
}

function extensionOf(path: string): string {
  const clean = path.split(/[?#]/)[0] ?? path
  const match = /\.([a-z0-9]+)$/i.exec(clean)
  return (match?.[1] ?? '').toLowerCase()
}

function audioMime(path: string): string | null {
  if (!AUDIO_EXTENSION.test(path)) return null
  return AUDIO_MIME[extensionOf(path)] ?? 'audio/mpeg'
}

function videoMime(path: string): string | null {
  if (!VIDEO_EXTENSION.test(path)) return null
  return VIDEO_MIME[extensionOf(path)] ?? 'video/mp4'
}

interface ZipEntryMeta {
  name: string
  method: number
  compressedSize: number
  uncompressedSize: number
  localOffset: number
}

interface ZipReader {
  entries: ZipEntryMeta[]
  readEntry(entry: ZipEntryMeta): Promise<Uint8Array>
}

function normalizeEntryName(raw: string): string | null {
  const name = raw
    .replace(/\\/g, '/')
    .replace(/^\/+/, '')
    .replace(/^\.\//, '')
  if (name === '' || name.includes('\0')) return null
  if (name.split('/').some((part) => part === '..' || part === '.')) {
    return null
  }
  return name
}

async function readBlob(
  blob: Blob,
  start: number,
  end: number,
): Promise<Uint8Array> {
  const buffer = await blob.slice(start, end).arrayBuffer()
  return new Uint8Array(buffer)
}

/** Найти конец центрального каталога (EOCD) с конца файла. */
async function findEndOfCentralDirectory(blob: Blob): Promise<number> {
  if (blob.size < 22) throw new Error('Архив повреждён: файл слишком маленький')
  const tailStart = Math.max(0, blob.size - 65557)
  const tail = await readBlob(blob, tailStart, blob.size)
  const view = new DataView(tail.buffer, tail.byteOffset, tail.byteLength)
  for (let offset = tail.length - 22; offset >= 0; offset -= 1) {
    if (view.getUint32(offset, true) === 0x06054b50) {
      return tailStart + offset
    }
  }
  throw new Error('Архив повреждён: не найден конец ZIP')
}

async function inflateRaw(data: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream !== 'function') {
    throw new Error(
      'Браузер не умеет распаковывать KMZ. Обнови браузер или загрузи GPX.',
    )
  }
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(data)
      controller.close()
    },
  }).pipeThrough(
    new DecompressionStream('deflate-raw') as unknown as TransformStream<
      Uint8Array,
      Uint8Array
    >,
  )
  const reader = stream.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    if (value && value.length > 0) {
      total += value.length
      if (total > MAX_ENTRY_BYTES) {
        await reader.cancel()
        throw new Error('Файл в архиве слишком большой')
      }
      chunks.push(value)
    }
  }
  const result = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    result.set(chunk, offset)
    offset += chunk.length
  }
  return result
}

/** Открыть ZIP по центральному каталогу; записи читаются по требованию. */
async function openZip(blob: Blob): Promise<ZipReader> {
  const eocd = await findEndOfCentralDirectory(blob)
  const header = await readBlob(blob, eocd, eocd + 22)
  const view = new DataView(header.buffer, header.byteOffset, header.byteLength)
  const totalEntries = view.getUint16(10, true)
  const directorySize = view.getUint32(12, true)
  const directoryOffset = view.getUint32(16, true)
  if (totalEntries > MAX_ENTRIES) {
    throw new Error('В архиве слишком много файлов')
  }
  if (directoryOffset + directorySize > blob.size) {
    throw new Error('Архив повреждён: центральный каталог за пределами файла')
  }

  const directory = await readBlob(
    blob,
    directoryOffset,
    directoryOffset + directorySize,
  )
  const dirView = new DataView(
    directory.buffer,
    directory.byteOffset,
    directory.byteLength,
  )
  const decoder = new TextDecoder('utf-8')
  const entries: ZipEntryMeta[] = []
  let offset = 0

  for (let index = 0; index < totalEntries; index += 1) {
    if (offset + 46 > directory.length) {
      throw new Error('Архив повреждён: каталог обрезан')
    }
    if (dirView.getUint32(offset, true) !== 0x02014b50) {
      throw new Error('Архив повреждён: запись каталога не найдена')
    }
    const flags = dirView.getUint16(offset + 8, true)
    const method = dirView.getUint16(offset + 10, true)
    const compressedSize = dirView.getUint32(offset + 20, true)
    const uncompressedSize = dirView.getUint32(offset + 24, true)
    const nameLength = dirView.getUint16(offset + 28, true)
    const extraLength = dirView.getUint16(offset + 30, true)
    const commentLength = dirView.getUint16(offset + 32, true)
    const localOffset = dirView.getUint32(offset + 42, true)
    const nameStart = offset + 46
    const nameEnd = nameStart + nameLength
    if (nameEnd > directory.length) {
      throw new Error('Архив повреждён: имя файла обрезано')
    }
    const rawName = decoder.decode(directory.subarray(nameStart, nameEnd))
    offset = nameEnd + extraLength + commentLength
    if ((flags & 0x1) !== 0) {
      throw new Error('Зашифрованные файлы в архиве не поддерживаются')
    }
    const name = normalizeEntryName(rawName)
    if (name === null) continue
    entries.push({
      name,
      method,
      compressedSize,
      uncompressedSize,
      localOffset,
    })
  }

  return {
    entries,
    async readEntry(entry: ZipEntryMeta): Promise<Uint8Array> {
      if (entry.uncompressedSize > MAX_ENTRY_BYTES) {
        throw new Error(`Файл «${entry.name}» в архиве слишком большой`)
      }
      const localHeader = await readBlob(
        blob,
        entry.localOffset,
        entry.localOffset + 30,
      )
      const localView = new DataView(
        localHeader.buffer,
        localHeader.byteOffset,
        localHeader.byteLength,
      )
      if (localView.getUint32(0, true) !== 0x04034b50) {
        throw new Error('Архив повреждён: локальный заголовок не найден')
      }
      const localNameLength = localView.getUint16(26, true)
      const localExtraLength = localView.getUint16(28, true)
      const dataStart =
        entry.localOffset + 30 + localNameLength + localExtraLength
      const dataEnd = dataStart + entry.compressedSize
      if (dataEnd > blob.size) {
        throw new Error('Архив повреждён: данные обрезаны')
      }
      const compressed = await readBlob(blob, dataStart, dataEnd)
      if (entry.method === 0) return compressed
      if (entry.method === 8) return inflateRaw(compressed)
      throw new Error('Сжатие файлов в архиве не поддерживается')
    },
  }
}

function decodeXml(value: string): string {
  return value
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
}

function parseCoordinates(text: string): KmzPoint[] {
  const points: KmzPoint[] = []
  for (const token of text.trim().split(/\s+/)) {
    if (token === '') continue
    const parts = token.split(',')
    if (parts.length < 2) continue
    const lng = Number(parts[0])
    const lat = Number(parts[1])
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue
    if (Math.abs(lat) > 90 || Math.abs(lng) > 180) continue
    points.push({ lat, lng })
  }
  return points
}

interface ParsedPointMeta {
  point: KmzPoint
  name: string
  description: string
  imagePaths: string[]
  audioPaths: string[]
  videoPaths: string[]
  dataUriPhotos: KmzPhoto[]
}

interface ParsedKml {
  segments: KmzPoint[][]
  points: KmzPoint[]
  imagePaths: string[]
  dataUriPhotos: KmzPhoto[]
  pointMeta: ParsedPointMeta[]
}

/** Ссылки на вложения в одном куске KML (описание, ExtendedData). */
function collectMediaPaths(block: string): {
  images: string[]
  audio: string[]
  video: string[]
} {
  const images: string[] = []
  const audio: string[] = []
  const video: string[] = []
  const add = (raw: string): void => {
    const clean = decodeXml(raw.trim())
      .replace(/\\/g, '/')
      .replace(/^\/+/, '')
      .replace(/^\.\//, '')
    if (clean === '') return
    if (IMAGE_EXTENSION.test(clean)) {
      if (!images.includes(clean)) images.push(clean)
      return
    }
    if (AUDIO_EXTENSION.test(clean)) {
      if (!audio.includes(clean)) audio.push(clean)
      return
    }
    if (VIDEO_EXTENSION.test(clean)) {
      if (!video.includes(clean)) video.push(clean)
    }
  }
  const decoded = decodeXml(block)
  for (const source of [block, decoded]) {
    for (const match of source.matchAll(
      /<lc:attachment\b[^>]*>\s*([^<]+?)\s*<\/lc:attachment>/gi,
    )) {
      add(match[1] ?? '')
    }
    for (const match of source.matchAll(
      /<img\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/gi,
    )) {
      add(match[1] ?? '')
    }
    for (const match of source.matchAll(
      /<a\b[^>]*\bhref\s*=\s*["']([^"']+)["']/gi,
    )) {
      add(match[1] ?? '')
    }
  }
  return { images, audio, video }
}

/** Строка служебного блока Locus и подобных приложений — в описание не идёт. */
function isServiceLabelLine(line: string): boolean {
  return (
    /^(?:Высота|Скорость|Азимут|Точность)\s*:?\s*[-+]?\d+(?:[.,]\d+)?\s*(?:m|м|km\/h|км\/ч|°|deg)?$/i.test(
      line,
    ) ||
    /^Создано\s*:?\s*\d{4}-\d{2}-\d{2}(?:[ T]\d{2}:\d{2}(?::\d{2})?)?$/i.test(
      line,
    )
  )
}

function isCoordinateLine(line: string): boolean {
  return /^[-+]?\d+(?:[.,]\d+)?\s*,\s*[-+]?\d+(?:[.,]\d+)?$/.test(line)
}

/**
 * HTML/CDATA описания -> простой текст для поля «Описание».
 *
 * Служебный блок, который Locus дописывает к точке (высота, скорость, азимут,
 * точность, время создания и координаты), человеку не нужен: секции точек
 * показывают только осмысленный текст. Сначала вырезаем сам блок
 * `desc_gen`, а оставшиеся строки-метки с координатами убираем, если среди
 * них есть хотя бы одна служебная метка — так не пострадает обычное описание
 * из одной строки координат.
 *
 * Важно: Locus кладёт текст человека внутрь того же блока `desc_gen`, между
 * маркерами `desc_user:start` и `desc_user:end`. Поэтому сначала вынимаем
 * `desc_user`, а уже потом вырезаем `desc_gen`: иначе описания точек из
 * настоящих треков пропадали бы вместе со служебной таблицей.
 */
function htmlToText(raw: string): string {
  let text = raw.trim()

  const userBlocks = [
    ...text.matchAll(
      /<!--\s*desc_user:start\s*-->([\s\S]*?)<!--\s*desc_user:end\s*-->/gi,
    ),
  ].map((match) => match[1] ?? '')

  text = text.replace(
    /<!--\s*desc_gen:start\s*-->[\s\S]*?<!--\s*desc_gen:end\s*-->/gi,
    '',
  )

  const unwrap = (value: string): string => {
    const cdata = [...value.matchAll(/<!\[CDATA\[([\s\S]*?)\]\]>/g)]
      .map((match) => match[1] ?? '')
      .join('\n')
    return cdata !== '' ? cdata : decodeXml(value)
  }

  text = [unwrap(text), ...userBlocks.map(unwrap)]
    .filter((part) => part.trim() !== '')
    .join('\n')
  text = text
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|div|li|tr|h[1-6])>/gi, '\n')
    .replace(/<[^>]*>/g, ' ')
  text = decodeXml(text)
  const lines = text
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .filter((line) => line !== '')
  const hasServiceLabel = lines.some(isServiceLabelLine)
  return lines
    .filter(
      (line) =>
        !isServiceLabelLine(line) &&
        !(hasServiceLabel && isCoordinateLine(line)),
    )
    .join('\n')
    .trim()
}

function extractText(block: string, tag: string): string {
  const pattern = new RegExp(
    `<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}>`,
    'i',
  )
  const match = pattern.exec(block)
  if (!match) return ''
  const raw = match[1] ?? ''
  if (tag.toLowerCase() === 'description') return htmlToText(raw)
  const cdata = /<!\[CDATA\[([\s\S]*?)\]\]>/.exec(raw)
  const text = cdata ? cdata[1] ?? '' : decodeXml(raw)
  return htmlToText(text)
}

/** Вытащить data-URI картинки из куска KML (имена локальные, с префиксом). */
function collectDataUriPhotos(source: string, prefix: string): KmzPhoto[] {
  const photos: KmzPhoto[] = []
  const seen = new Set<string>()
  for (const variant of [source, decodeXml(source)]) {
    const pattern =
      /data:image\/(jpeg|jpg|png|webp);base64,([A-Za-z0-9+/=\s]+)/gi
    for (const match of variant.matchAll(pattern)) {
      if (photos.length >= MAX_KMZ_PHOTOS) break
      const format = (match[1] ?? 'jpeg').toLowerCase()
      const base64 = (match[2] ?? '').replace(/\s+/g, '')
      if (base64 === '' || seen.has(base64)) continue
      seen.add(base64)
      try {
        const binary = atob(base64)
        const data = new Uint8Array(binary.length)
        for (let index = 0; index < binary.length; index += 1) {
          data[index] = binary.charCodeAt(index)
        }
        const mime = format === 'jpg' ? 'image/jpeg' : `image/${format}`
        const extension = format === 'jpg' ? 'jpg' : format
        photos.push({
          name: `${prefix}-${photos.length + 1}.${extension}`,
          path: '',
          mime,
          data,
        })
      } catch {
        // Битая base64-строка — не фото.
      }
    }
  }
  return photos
}

/**
 * KML -> сегменты, точки, ссылки и медиа точек.
 *
 * Геометрию берём тегами `LineString`/`LinearRing`/`Point`, как и сервер.
 * Точки разбираем по `<Placemark>`, чтобы у каждой были своё имя, описание,
 * картинки, аудио и видео. Глобальный список картинок и data-URI сохранён
 * ради линий и выбора фото в шаге 3: он не зависит от привязки к точке.
 */
function parseKml(xml: string): ParsedKml {
  const segments: KmzPoint[][] = []
  const points: KmzPoint[] = []
  const pointMeta: ParsedPointMeta[] = []
  const geometryPattern =
    /<(LineString|LinearRing|Point)\b[^>]*>[\s\S]*?<coordinates\b[^>]*>([\s\S]*?)<\/coordinates>/gi

  const placemarkPattern =
    /<Placemark\b[^>]*>([\s\S]*?)<\/Placemark>/gi
  const blocks = [...xml.matchAll(placemarkPattern)].map(
    (match) => match[1] ?? '',
  )
  const hasPlacemarks = blocks.length > 0
  const sourceBlocks = hasPlacemarks ? blocks : [xml]

  for (const block of sourceBlocks) {
    const name = hasPlacemarks ? extractText(block, 'name') : ''
    const description = hasPlacemarks
      ? extractText(block, 'description')
      : ''
    const media = collectMediaPaths(block)
    const dataUriPhotos = collectDataUriPhotos(block, 'point-photo')
    for (const match of block.matchAll(geometryPattern)) {
      const kind = (match[1] ?? '').toLowerCase()
      const parsed = parseCoordinates(decodeXml(match[2] ?? ''))
      if (parsed.length === 0) continue
      if (kind === 'point') {
        const point = parsed[0]!
        points.push(point)
        pointMeta.push({
          point,
          name,
          description,
          imagePaths: media.images,
          audioPaths: media.audio,
          videoPaths: media.video,
          dataUriPhotos,
        })
        continue
      }
      if (parsed.length >= 2) segments.push(parsed)
    }
  }

  // Глобальные ссылки/картинки — как раньше, по всему KML.
  const globalMedia = collectMediaPaths(xml)
  const imagePaths = globalMedia.images
  const dataUriPhotos = collectDataUriPhotos(xml, 'photo')

  return { segments, points, imagePaths, dataUriPhotos, pointMeta }
}

/** MIME картинки по сигнатуре; не картинка — `null`. */
function imageMime(data: Uint8Array): string | null {
  if (data.length < 12) return null
  if (data[0] === 0xff && data[1] === 0xd8) return 'image/jpeg'
  if (
    data[0] === 0x89 &&
    data[1] === 0x50 &&
    data[2] === 0x4e &&
    data[3] === 0x47
  ) {
    return 'image/png'
  }
  const ascii = (start: number, end: number): string =>
    String.fromCharCode(...data.subarray(start, end))
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') {
    return 'image/webp'
  }
  return null
}

function isZipSignature(head: Uint8Array): boolean {
  return (
    head.length >= 4 &&
    head[0] === 0x50 &&
    head[1] === 0x4b &&
    (head[2] === 0x03 || head[2] === 0x05 || head[2] === 0x07) &&
    (head[3] === 0x04 || head[3] === 0x06 || head[3] === 0x08)
  )
}

/** Похож ли файл на ZIP/KMZ (по первым байтам, а не по расширению). */
export async function isZipFile(file: Blob): Promise<boolean> {
  const head = await readBlob(file, 0, Math.min(4, file.size))
  return isZipSignature(head)
}

function findZipEntry(
  rawPath: string,
  entries: ReadonlyMap<string, ZipEntryMeta>,
  kmlDirectory: string,
): ZipEntryMeta | undefined {
  const candidates = [
    rawPath,
    kmlDirectory !== '' ? `${kmlDirectory}${rawPath}` : rawPath,
  ]
  return candidates
    .map((candidate) => entries.get(candidate.toLowerCase()))
    .find((candidate): candidate is ZipEntryMeta => candidate !== undefined)
}

/** Разобрать KMZ: геометрия, фото и описание точек; аудио/видео лениво. */
export async function parseKmzFile(file: Blob): Promise<ParsedLocalTrack> {
  const zip = await openZip(file)
  const kmlEntry =
    zip.entries.find((entry) => entry.name.toLowerCase() === 'doc.kml') ??
    zip.entries.find((entry) => entry.name.toLowerCase().endsWith('.kml'))
  if (!kmlEntry) throw new Error('В KMZ нет файла KML')

  const xml = new TextDecoder('utf-8')
    .decode(await zip.readEntry(kmlEntry))
    .replace(/^\uFEFF/, '')
  const parsed = parseKml(xml)

  const entries = new Map<string, ZipEntryMeta>()
  for (const entry of zip.entries) {
    entries.set(entry.name.toLowerCase(), entry)
  }
  const kmlDirectory = kmlEntry.name.includes('/')
    ? kmlEntry.name.slice(0, kmlEntry.name.lastIndexOf('/') + 1)
    : ''

  const photos: KmzPhoto[] = []
  const seenPaths = new Set<string>()
  for (const rawPath of parsed.imagePaths) {
    if (photos.length >= MAX_KMZ_PHOTOS) break
    const entry = findZipEntry(rawPath, entries, kmlDirectory)
    if (!entry || seenPaths.has(entry.name.toLowerCase())) continue
    seenPaths.add(entry.name.toLowerCase())
    let data: Uint8Array
    try {
      data = await zip.readEntry(entry)
    } catch {
      continue
    }
    const mime = imageMime(data)
    if (mime === null) continue
    photos.push({
      name: entry.name.split('/').pop() ?? entry.name,
      path: entry.name,
      mime,
      data,
    })
  }
  for (const photo of parsed.dataUriPhotos) {
    if (photos.length >= MAX_KMZ_PHOTOS) break
    photos.push(photo)
  }

  const pointEntries: KmzPointEntry[] = []
  for (const meta of parsed.pointMeta) {
    const pointPhotos: KmzPhoto[] = [...meta.dataUriPhotos]
    const seenPointPaths = new Set<string>()
    for (const rawPath of meta.imagePaths) {
      if (pointPhotos.length >= MAX_KMZ_PHOTOS) break
      const entry = findZipEntry(rawPath, entries, kmlDirectory)
      if (!entry || seenPointPaths.has(entry.name.toLowerCase())) continue
      seenPointPaths.add(entry.name.toLowerCase())
      let data: Uint8Array
      try {
        data = await zip.readEntry(entry)
      } catch {
        continue
      }
      const mime = imageMime(data)
      if (mime === null) continue
      pointPhotos.push({
        name: entry.name.split('/').pop() ?? entry.name,
        path: entry.name,
        mime,
        data,
      })
    }

    const resolveMedia = (
      rawPaths: readonly string[],
      kind: 'audio' | 'video',
    ): KmzMediaRef[] => {
      const result: KmzMediaRef[] = []
      const seen = new Set<string>()
      for (const rawPath of rawPaths) {
        const entry = findZipEntry(rawPath, entries, kmlDirectory)
        if (!entry || seen.has(entry.name.toLowerCase())) continue
        seen.add(entry.name.toLowerCase())
        const mime =
          kind === 'audio'
            ? audioMime(rawPath) ?? audioMime(entry.name) ?? 'audio/mpeg'
            : videoMime(rawPath) ?? videoMime(entry.name) ?? 'video/mp4'
        result.push({
          name: entry.name.split('/').pop() ?? entry.name,
          path: entry.name,
          mime,
          kind,
        })
      }
      return result
    }

    pointEntries.push({
      ...meta.point,
      name: meta.name,
      description: meta.description,
      photos: pointPhotos,
      audio: resolveMedia(meta.audioPaths, 'audio'),
      video: resolveMedia(meta.videoPaths, 'video'),
    })
  }

  return {
    format: 'kmz',
    segments: parsed.segments,
    points: parsed.points,
    pointEntries,
    photos,
  }
}

/**
 * Дочитать одно вложение KMZ для воспроизведения (аудио/видео выбранной
 * точки). В сеть и на сервер эти байты не уходят: только в `<audio>/<video>`.
 */
export async function readKmzAttachment(
  file: Blob,
  path: string,
): Promise<Uint8Array | null> {
  const zip = await openZip(file)
  const target = normalizeEntryName(path)
  if (target === null) return null
  const entry = zip.entries.find(
    (item) => item.name.toLowerCase() === target.toLowerCase(),
  )
  if (!entry) return null
  try {
    return await zip.readEntry(entry)
  } catch {
    return null
  }
}

/** Разобрать обычный KML (без ZIP): геометрия и только data-URI фото. */
export async function parseKmlFile(file: Blob): Promise<ParsedLocalTrack> {
  const text = new TextDecoder('utf-8')
    .decode(new Uint8Array(await file.arrayBuffer()))
    .replace(/^\uFEFF/, '')
  const parsed = parseKml(text)
  return {
    format: 'kml',
    segments: parsed.segments,
    points: parsed.points,
    pointEntries: parsed.pointMeta.map((meta) => ({
      ...meta.point,
      name: meta.name,
      description: meta.description,
      photos: meta.dataUriPhotos,
      audio: [],
      video: [],
    })),
    photos: parsed.dataUriPhotos,
  }
}

/**
 * Собрать минимальный KML из геометрии, разобранной в браузере.
 *
 * Координаты пишем без округления (`String(number)`), чтобы повторная
 * загрузка того же файла давала те же точки и защита от дублей сработала.
 * Медиа в этот KML не попадают — на сервер едет только геометрия.
 */
export function buildTrackKml(segments: KmzPoint[][]): string {
  const lines = segments
    .filter((segment) => segment.length >= 2)
    .map((segment) =>
      segment.map((point) => `${point.lng},${point.lat}`).join(' '),
    )
  const geometryXml =
    lines.length === 1
      ? `    <LineString><coordinates>${lines[0]}</coordinates></LineString>`
      : lines.length > 1
        ? `    <MultiGeometry>\n${lines
            .map(
              (line) =>
                `      <LineString><coordinates>${line}</coordinates></LineString>`,
            )
            .join('\n')}\n    </MultiGeometry>`
        : ''
  return `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
  <Document>
    <Placemark>
${geometryXml}
    </Placemark>
  </Document>
</kml>
`
}

/**
 * Минимальный KML с одной выбранной точкой для сервера (18.12.2026).
 *
 * Название и описание уходят отдельным полем формы (их собирает клиент),
 * а здесь только геометрия; координаты не округляем — как у `buildTrackKml`.
 */
export function buildPointKml(point: KmzPoint): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
  <Document>
    <Placemark>
      <Point><coordinates>${point.lng},${point.lat}</coordinates></Point>
    </Placemark>
  </Document>
</kml>
`
}

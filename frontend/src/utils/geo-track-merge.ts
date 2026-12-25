import type { GeoFeature } from '@/types/geo'
import type { KmzPoint } from '@/utils/kmz'

/**
 * Узловые точки и длинные дубли нового трека (25.12.2026).
 *
 * Контакт нового трека с существующим ищем в круге 10 м по **всем вершинам**
 * нового трека, включая внутренние: пересечения и сближения треков — это
 * тоже узлы, а развилка существующего трека в круге имеет приоритет над
 * вершиной и сегментом. Приоритет точки привязки: конец существующего трека →
 * развилка → его вершина → ближайшая точка сегмента. Кандидаты одного
 * приоритета — по расстоянию. Сети `main`/`ski` не смешиваются.
 *
 * Длинный дубль — участок нового трека, который идёт вдоль существующего:
 * в среднем не дальше 5 м от его линии, с заметным продвижением вдоль неё.
 * Такой участок заменяется сегментом существующего трека. Существующие
 * треки не меняются, меняется только геометрия нового.
 *
 * Отдельно ищем новые точки-развилки в круге существующей развилки своей
 * сети: такую точку публиковать не нужно, всё совмещается на развилке
 * существующего трека.
 *
 * Модуль чистый: принятие решений (`соединить` / `не соединять`) и
 * применение правок к геометрии живут здесь, чтобы их можно было проверить
 * отдельно от формы.
 */

export const TRACK_CONTACT_RADIUS_M = 10
/** Среднее расстояние, при котором участок считается идущим вдоль линии. */
export const TRACK_DUPLICATE_AVERAGE_M = 5
/** Длинным дублем считаем участок не короче этой длины. */
export const TRACK_DUPLICATE_MIN_LENGTH_M = 20
/** Насколько продвижение вдоль линии должно совпадать с длиной участка. */
const DUPLICATE_PROGRESS_RATIO = 0.8
const SKI_TYPE_CODE = 'ski_track'
const EARTH_RADIUS_M = 6_371_000
const METERS_PER_DEGREE = 111_320
const EPS = 1e-9

export type TrackNetwork = 'main' | 'ski'
export type TrackContactKind = 'end' | 'fork' | 'vertex' | 'segment'
export type TrackNodeDecision = 'join' | 'skip' | null

/** Сеть топологии по коду линейного типа — как на бэкенде. */
export function trackNetworkForTypeCode(typeCode: string): TrackNetwork {
  return typeCode === SKI_TYPE_CODE ? 'ski' : 'main'
}

export interface TrackLineSource {
  id: string
  name: string
  network: TrackNetwork
  approved: boolean
  typeCode: string
  /** Компоненты линии в порядке геометрии. */
  lines: KmzPoint[][]
}

export interface TrackForkSource {
  id: string
  trackId: string
  lat: number
  lng: number
}

/** Существующая развилка в круге новой точки-развилки (25.12.2026). */
export interface TrackForkMatch extends TrackForkSource {
  trackName: string
  distanceMeters: number
}

/**
 * Ближайшая развилка существующего трека своей сети в круге 10 м от точки.
 *
 * Если новая точка помечена «Развилкой», а рядом уже есть развилка чужого
 * (существующего) трека, новую точку публиковать не нужно: всё совмещается
 * на развилке существующего трека. Сеть берём по типу трека-родителя.
 */
export function findNearbyFork(
  point: KmzPoint,
  sources: readonly TrackLineSource[],
  forks: readonly TrackForkSource[],
  network: TrackNetwork,
): TrackForkMatch | null {
  const sourceById = new Map(
    sources
      .filter((source) => source.network === network)
      .map((source) => [source.id, source]),
  )
  let best: TrackForkMatch | null = null
  for (const fork of forks) {
    const source = sourceById.get(fork.trackId)
    if (source === undefined) continue
    const distance = trackDistanceMeters(point, fork)
    if (distance > TRACK_CONTACT_RADIUS_M) continue
    const candidate: TrackForkMatch = {
      id: fork.id,
      trackId: fork.trackId,
      lat: fork.lat,
      lng: fork.lng,
      trackName: source.name,
      distanceMeters: distance,
    }
    if (
      best === null ||
      distance < best.distanceMeters - EPS ||
      (Math.abs(distance - best.distanceMeters) <= EPS &&
        candidate.id.localeCompare(best.id) < 0)
    ) {
      best = candidate
    }
  }
  return best
}

export interface TrackContact {
  key: string
  segmentIndex: number
  pointIndex: number
  original: KmzPoint
  target: KmzPoint
  distanceMeters: number
  kind: TrackContactKind
  trackId: string
  trackName: string
  forkId?: string
}

export interface TrackDuplicateSection {
  segmentIndex: number
  startIndex: number
  endIndex: number
  sourceId: string
  sourceName: string
  sourceApproved: boolean
  pathLengthMeters: number
  averageDistanceMeters: number
}

interface NearestOnSegment {
  point: KmzPoint
  distance: number
  t: number
}

interface LineLocation {
  point: KmzPoint
  distance: number
  segmentIndex: number
  t: number
  /** Положение по длине дуги от начала линии, метры. */
  position: number
}

interface DuplicateRun extends TrackDuplicateSection {
  lineIndex: number
  /** Исходная линия существующего трека, вдоль которой идёт дубль. */
  line: KmzPoint[]
  /** Положения проекций вершин участка на этой линии. */
  positions: number[]
  locations: LineLocation[]
}

interface Candidate {
  priority: number
  distance: number
  kind: TrackContactKind
  trackId: string
  trackName: string
  forkId?: string
  target: KmzPoint
}

export function trackDistanceMeters(
  first: { lat: number; lng: number },
  second: { lat: number; lng: number },
): number {
  const lat1 = (first.lat * Math.PI) / 180
  const lat2 = (second.lat * Math.PI) / 180
  const dLat = ((second.lat - first.lat) * Math.PI) / 180
  const dLng = ((second.lng - first.lng) * Math.PI) / 180
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) * Math.sin(dLng / 2)
  const clamped = Math.min(1, Math.max(0, a))
  return 2 * EARTH_RADIUS_M * Math.asin(Math.sqrt(clamped))
}

/** Проекция точки на отрезок в локальных метрах вокруг этой точки. */
function nearestOnSegment(
  point: KmzPoint,
  a: KmzPoint,
  b: KmzPoint,
): NearestOnSegment {
  const cosLat = Math.cos((point.lat * Math.PI) / 180)
  const ax = (a.lng - point.lng) * METERS_PER_DEGREE * cosLat
  const ay = (a.lat - point.lat) * METERS_PER_DEGREE
  const bx = (b.lng - point.lng) * METERS_PER_DEGREE * cosLat
  const by = (b.lat - point.lat) * METERS_PER_DEGREE
  const dx = bx - ax
  const dy = by - ay
  const lengthSquared = dx * dx + dy * dy
  const rawT =
    lengthSquared > 0 ? -(ax * dx + ay * dy) / lengthSquared : 0
  const t = Math.min(1, Math.max(0, rawT))
  const projected = {
    lat: a.lat + (b.lat - a.lat) * t,
    lng: a.lng + (b.lng - a.lng) * t,
  }
  return {
    point: projected,
    distance: trackDistanceMeters(point, projected),
    t,
  }
}

function lineCumulative(line: readonly KmzPoint[]): number[] {
  const result = [0]
  for (let index = 1; index < line.length; index += 1) {
    result.push(
      result[index - 1]! +
        trackDistanceMeters(line[index - 1]!, line[index]!),
    )
  }
  return result
}

/** Ближайшая точка линии и положение проекции по длине дуги. */
function locateOnLine(
  point: KmzPoint,
  line: readonly KmzPoint[],
  cumulative: readonly number[],
): LineLocation {
  let best: LineLocation | null = null
  for (let index = 0; index + 1 < line.length; index += 1) {
    const hit = nearestOnSegment(point, line[index]!, line[index + 1]!)
    const position =
      cumulative[index]! +
      hit.t * (cumulative[index + 1]! - cumulative[index]!)
    if (best === null || hit.distance < best.distance) {
      best = {
        point: hit.point,
        distance: hit.distance,
        segmentIndex: index,
        t: hit.t,
        position,
      }
    }
  }
  return (
    best ?? {
      point: { ...line[0]! },
      distance: trackDistanceMeters(point, line[0]!),
      segmentIndex: 0,
      t: 0,
      position: 0,
    }
  )
}

/** Компоненты линии из GeoJSON гео-объекта. */
function featureLines(feature: GeoFeature): KmzPoint[][] {
  const geometry = feature.geometry
  if (geometry.type === 'Point') return []
  const lines =
    geometry.type === 'LineString'
      ? [geometry.coordinates]
      : geometry.coordinates
  return lines
    .map((line) =>
      line.map(([lng, lat]) => ({ lng: Number(lng), lat: Number(lat) })),
    )
    .filter((line) => line.length >= 2)
}

/** Существующие линейные треки одной сети из выборки карты. */
export function existingTrackSourcesFromFeatures(
  features: readonly GeoFeature[],
  network: TrackNetwork,
): TrackLineSource[] {
  const result: TrackLineSource[] = []
  for (const feature of features) {
    const typeCode = feature.properties.type.code
    if (trackNetworkForTypeCode(typeCode) !== network) continue
    const lines = featureLines(feature)
    if (lines.length === 0) continue
    result.push({
      id: feature.id,
      name: feature.properties.name,
      network,
      approved: feature.properties.review?.approvedAt != null,
      typeCode,
      lines,
    })
  }
  return result.sort((first, second) => first.id.localeCompare(second.id))
}

/** Рамка вокруг сегментов с запасом в градусах. */
export function segmentsBBox(
  segments: readonly (readonly KmzPoint[])[],
  marginDegrees: number,
): {
  minLon: number
  minLat: number
  maxLon: number
  maxLat: number
} {
  const lngs: number[] = []
  const lats: number[] = []
  for (const segment of segments) {
    for (const point of segment) {
      lngs.push(point.lng)
      lats.push(point.lat)
    }
  }
  return {
    minLon: Math.min(...lngs) - marginDegrees,
    minLat: Math.min(...lats) - marginDegrees,
    maxLon: Math.max(...lngs) + marginDegrees,
    maxLat: Math.max(...lats) + marginDegrees,
  }
}

/**
 * Найти участки, идущие вдоль существующих линий. Внутри одной линии
 * дублем считается последовательность вершин, у которых среднее расстояние
 * до линии ≤5 м, вершины не дальше 10 м, а продвижение вдоль линии
 * составляет не меньше 80 % длины участка.
 */
function findDuplicateRuns(
  segments: readonly (readonly KmzPoint[])[],
  sources: readonly TrackLineSource[],
): DuplicateRun[] {
  const result: DuplicateRun[] = []

  for (let segmentIndex = 0; segmentIndex < segments.length; segmentIndex += 1) {
    const points = segments[segmentIndex]!
    if (points.length < 2) continue

    const candidates: DuplicateRun[] = []

    for (const source of sources) {
      for (let lineIndex = 0; lineIndex < source.lines.length; lineIndex += 1) {
        const line = source.lines[lineIndex]!
        if (line.length < 2) continue
        const cumulative = lineCumulative(line)
        const locations = points.map((point) =>
          locateOnLine(point, line, cumulative),
        )

        for (let start = 0; start < points.length - 1; start += 1) {
          if (locations[start]!.distance > TRACK_CONTACT_RADIUS_M) continue
          let pathLength = 0
          let distanceSum = locations[start]!.distance
          let farthest = -1
          let farthestAverage = 0
          let farthestLength = 0
          for (let end = start + 1; end < points.length; end += 1) {
            const current = locations[end]!
            if (current.distance > TRACK_CONTACT_RADIUS_M) break
            pathLength += trackDistanceMeters(points[end - 1]!, points[end]!)
            distanceSum += current.distance
            if (pathLength < TRACK_DUPLICATE_MIN_LENGTH_M) continue
            const average = distanceSum / (end - start + 1)
            if (average > TRACK_DUPLICATE_AVERAGE_M) continue
            const progress = Math.abs(
              current.position - locations[start]!.position,
            )
            if (progress / pathLength < DUPLICATE_PROGRESS_RATIO) continue
            if (!directionConsistent(points, locations, start, end)) continue
            farthest = end
            farthestAverage = average
            farthestLength = pathLength
          }
          if (farthest > start) {
            candidates.push({
              segmentIndex,
              startIndex: start,
              endIndex: farthest,
              sourceId: source.id,
              sourceName: source.name,
              sourceApproved: source.approved,
              pathLengthMeters: farthestLength,
              averageDistanceMeters: farthestAverage,
              lineIndex,
              line,
              positions: [],
              locations,
            })
          }
        }
      }
    }

    // Выбираем непересекающиеся участки слева направо: утверждённый трек
    // важнее неутверждённого, затем длиннее участок, затем меньше среднее.
    candidates.sort((first, second) => {
      if (first.sourceApproved !== second.sourceApproved) {
        return first.sourceApproved ? -1 : 1
      }
      if (second.startIndex !== first.startIndex) {
        return first.startIndex - second.startIndex
      }
      if (second.pathLengthMeters !== first.pathLengthMeters) {
        return second.pathLengthMeters - first.pathLengthMeters
      }
      if (second.endIndex !== first.endIndex) {
        return second.endIndex - first.endIndex
      }
      return first.sourceId.localeCompare(second.sourceId)
    })

    let cursor = 0
    while (cursor < points.length - 1) {
      const candidate = candidates.find(
        (item) => item.startIndex === cursor && item.endIndex > cursor,
      )
      if (candidate === undefined) {
        cursor += 1
        continue
      }
      const startLocation = candidate.locations[candidate.startIndex]!
      const endLocation = candidate.locations[candidate.endIndex]!
      result.push({
        segmentIndex,
        startIndex: candidate.startIndex,
        endIndex: candidate.endIndex,
        sourceId: candidate.sourceId,
        sourceName: candidate.sourceName,
        sourceApproved: candidate.sourceApproved,
        pathLengthMeters: candidate.pathLengthMeters,
        averageDistanceMeters: candidate.averageDistanceMeters,
        lineIndex: candidate.lineIndex,
        line: candidate.line,
        positions: [
          startLocation.position,
          endLocation.position,
        ],
        locations: candidate.locations.slice(
          candidate.startIndex,
          candidate.endIndex + 1,
        ),
      })
      cursor = candidate.endIndex + 1
    }
  }

  return result
}

/** Проекции не «болтаются» назад относительно общего хода по линии. */
function directionConsistent(
  points: readonly KmzPoint[],
  locations: readonly LineLocation[],
  start: number,
  end: number,
): boolean {
  const progress = Math.abs(
    locations[end]!.position - locations[start]!.position,
  )
  if (progress <= EPS) return false
  const direction = Math.sign(
    locations[end]!.position - locations[start]!.position,
  )
  for (let index = start; index < end; index += 1) {
    if (direction === 0) return false
    const delta = locations[index + 1]!.position - locations[index]!.position
    const step = trackDistanceMeters(points[index]!, points[index + 1]!)
    if (delta * direction < 0 && Math.abs(delta) > 0.25 * step) {
      return false
    }
  }
  return true
}

/** Участки длинных дублей на геометрии нового трека. */
export function findTrackDuplicateSections(
  segments: readonly (readonly KmzPoint[])[],
  sources: readonly TrackLineSource[],
): TrackDuplicateSection[] {
  return findDuplicateRuns(segments, sources).map((run) => ({
    segmentIndex: run.segmentIndex,
    startIndex: run.startIndex,
    endIndex: run.endIndex,
    sourceId: run.sourceId,
    sourceName: run.sourceName,
    sourceApproved: run.sourceApproved,
    pathLengthMeters: run.pathLengthMeters,
    averageDistanceMeters: run.averageDistanceMeters,
  }))
}

/**
 * Найти узловые точки нового трека.
 *
 * Вершины, попавшие в длинный дубль, узлами не считаются: этот участок
 * заменяется автоматически и вопрос «соединять ли» к нему не относится.
 */
export function detectTrackContacts(
  segments: readonly (readonly KmzPoint[])[],
  sources: readonly TrackLineSource[],
  forks: readonly TrackForkSource[],
  network: TrackNetwork,
): TrackContact[] {
  const duplicateSegments = new Set<string>()
  for (const run of findDuplicateRuns(segments, sources)) {
    for (let index = run.startIndex; index <= run.endIndex; index += 1) {
      duplicateSegments.add(`${run.segmentIndex}:${index}`)
    }
  }

  const networkSources = sources.filter((source) => source.network === network)
  const sourceById = new Map(networkSources.map((source) => [source.id, source]))
  const networkForks = forks.filter((fork) => sourceById.has(fork.trackId))
  const result: TrackContact[] = []

  for (let segmentIndex = 0; segmentIndex < segments.length; segmentIndex += 1) {
    const points = segments[segmentIndex]!
    // Узловыми считаем все вершины нового трека: пересечение или сближение
    // с существующим треком может быть и на внутренней вершине. Вершины
    // длинного дубля пропускаем — этот участок заменяется автоматически.
    for (let pointIndex = 0; pointIndex < points.length; pointIndex += 1) {
      const point = points[pointIndex]!
      if (duplicateSegments.has(`${segmentIndex}:${pointIndex}`)) continue

      const candidates: Candidate[] = []

      // а) конец существующего трека в круге 10 м
      for (const source of networkSources) {
        for (const line of source.lines) {
          for (const endpoint of [line[0]!, line[line.length - 1]!]) {
            const distance = trackDistanceMeters(point, endpoint)
            if (distance > TRACK_CONTACT_RADIUS_M) continue
            candidates.push({
              priority: 0,
              distance,
              kind: 'end',
              trackId: source.id,
              trackName: source.name,
              target: { ...endpoint },
            })
          }
        }
      }

      // б) развилка существующего трека в круге
      for (const fork of networkForks) {
        const distance = trackDistanceMeters(point, fork)
        if (distance > TRACK_CONTACT_RADIUS_M) continue
        const source = sourceById.get(fork.trackId)!
        candidates.push({
          priority: 1,
          distance,
          kind: 'fork',
          trackId: source.id,
          trackName: source.name,
          forkId: fork.id,
          target: { lat: fork.lat, lng: fork.lng },
        })
      }

      // в) ближайшая вершина существующего трека в круге
      for (const source of networkSources) {
        for (const line of source.lines) {
          for (const vertex of line) {
            const distance = trackDistanceMeters(point, vertex)
            if (distance > TRACK_CONTACT_RADIUS_M) continue
            candidates.push({
              priority: 2,
              distance,
              kind: 'vertex',
              trackId: source.id,
              trackName: source.name,
              target: { ...vertex },
            })
          }
        }
      }

      // г) если вершин в круге нет — ближайшая точка сегмента
      if (candidates.length === 0) {
        for (const source of networkSources) {
          for (const line of source.lines) {
            for (let index = 0; index + 1 < line.length; index += 1) {
              const hit = nearestOnSegment(point, line[index]!, line[index + 1]!)
              if (hit.distance > TRACK_CONTACT_RADIUS_M) continue
              candidates.push({
                priority: 3,
                distance: hit.distance,
                kind: 'segment',
                trackId: source.id,
                trackName: source.name,
                target: hit.point,
              })
            }
          }
        }
      }

      if (candidates.length === 0) continue
      candidates.sort((first, second) => {
        if (first.priority !== second.priority) {
          return first.priority - second.priority
        }
        if (Math.abs(first.distance - second.distance) > EPS) {
          return first.distance - second.distance
        }
        return tieBreaker(first).localeCompare(tieBreaker(second))
      })
      const best = candidates[0]!
      result.push({
        key: `${segmentIndex}:${pointIndex}`,
        segmentIndex,
        pointIndex,
        original: { ...point },
        target: { ...best.target },
        distanceMeters: best.distance,
        kind: best.kind,
        trackId: best.trackId,
        trackName: best.trackName,
        ...(best.forkId !== undefined ? { forkId: best.forkId } : {}),
      })
    }
  }

  return dedupeContactsByTarget(result)
}

/**
 * Один узел на одно место привязки.
 *
 * Две соседние вершины нового трека могут обе попасть в круг одного конца,
 * развилки или вершины существующего трека. Если оставить оба узла, при
 * «соединить» обе вершины уедут в одну координату и склеят сегмент. Поэтому
 * на каждую точку-цель оставляем только ближайшую вершину (при равенстве —
 * более раннюю по порядку трека).
 */
function dedupeContactsByTarget(contacts: readonly TrackContact[]): TrackContact[] {
  const best = new Map<string, TrackContact>()
  for (const contact of contacts) {
    const key = `${contact.target.lat.toFixed(9)},${contact.target.lng.toFixed(9)}`
    const previous = best.get(key)
    if (
      previous === undefined ||
      contact.distanceMeters < previous.distanceMeters - EPS
    ) {
      best.set(key, contact)
    }
  }
  return contacts.filter(
    (contact) =>
      best.get(
        `${contact.target.lat.toFixed(9)},${contact.target.lng.toFixed(9)}`,
      ) === contact,
  )
}

function tieBreaker(candidate: Candidate): string {
  return `${candidate.trackId}|${candidate.forkId ?? ''}|${candidate.kind}|${candidate.target.lat}|${candidate.target.lng}`
}

/** Заменить участок дубля сегментом существующего трека в том же ходе. */
function replacementPoints(run: DuplicateRun): KmzPoint[] {
  const line = run.line
  const cumulative = lineCumulative(line)
  const start = run.locations[0]!
  const end = run.locations[run.locations.length - 1]!
  const forward = end.position >= start.position
  const from = forward ? start.position : end.position
  const to = forward ? end.position : start.position
  const result: KmzPoint[] = [{ ...start.point }]

  if (forward) {
    for (let index = 0; index < line.length; index += 1) {
      const position = cumulative[index]!
      if (position > from + EPS && position < to - EPS) {
        result.push({ ...line[index]! })
      }
    }
  } else {
    for (let index = line.length - 1; index >= 0; index -= 1) {
      const position = cumulative[index]!
      if (position > from + EPS && position < to - EPS) {
        result.push({ ...line[index]! })
      }
    }
  }
  result.push({ ...end.point })
  return dedupePoints(result)
}

function dedupePoints(points: readonly KmzPoint[]): KmzPoint[] {
  const result: KmzPoint[] = []
  for (const point of points) {
    const previous = result[result.length - 1]
    if (
      previous &&
      Math.abs(previous.lat - point.lat) < EPS &&
      Math.abs(previous.lng - point.lng) < EPS
    ) {
      continue
    }
    result.push(point)
  }
  return result
}

/**
 * Применить решения по узлам и заменить длинные дубли. Возвращает новую
 * геометрию; вход не меняется.
 */
export function resolveTrackSegments(
  segments: readonly (readonly KmzPoint[])[],
  contacts: readonly TrackContact[],
  decisions: Readonly<Record<string, TrackNodeDecision>>,
  sources: readonly TrackLineSource[],
): KmzPoint[][] {
  const result = segments.map((segment) =>
    segment.map((point) => ({ ...point })),
  )

  // Соединённый узел ставится ровно в выбранную точку существующего трека.
  for (const contact of contacts) {
    if (decisions[contact.key] !== 'join') continue
    const point = result[contact.segmentIndex]?.[contact.pointIndex]
    if (point === undefined) continue
    point.lat = contact.target.lat
    point.lng = contact.target.lng
  }

  // Длинные дубли заменяем сегментом существующего трека. Делаем это после
  // привязки узлов, чтобы соединённое начало не было перетёрто проекцией.
  const runs = findDuplicateRuns(result, sources)
  const runsBySegment = new Map<number, Map<number, DuplicateRun>>()
  for (const run of runs) {
    const byStart = runsBySegment.get(run.segmentIndex) ?? new Map()
    byStart.set(run.startIndex, run)
    runsBySegment.set(run.segmentIndex, byStart)
  }

  const resolved: KmzPoint[][] = []
  for (let segmentIndex = 0; segmentIndex < result.length; segmentIndex += 1) {
    const points = result[segmentIndex]!
    const byStart = runsBySegment.get(segmentIndex)
    if (byStart === undefined || byStart.size === 0) {
      resolved.push(dedupePoints(points))
      continue
    }
    const output: KmzPoint[] = []
    let index = 0
    while (index < points.length) {
      const run = byStart.get(index)
      if (run !== undefined) {
        output.push(...replacementPoints(run))
        index = run.endIndex + 1
      } else {
        output.push(points[index]!)
        index += 1
      }
    }
    resolved.push(dedupePoints(output))
  }
  return resolved
}

/** Точка на существующей линии, ближайшая к вершине нового трека. */
export function nearestPointOnSource(
  point: KmzPoint,
  source: TrackLineSource,
): KmzPoint | null {
  let best: NearestOnSegment | null = null
  for (const line of source.lines) {
    for (let index = 0; index + 1 < line.length; index += 1) {
      const hit = nearestOnSegment(point, line[index]!, line[index + 1]!)
      if (best === null || hit.distance < best.distance) best = hit
    }
  }
  return best?.point ?? null
}

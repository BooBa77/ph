import { describe, expect, it } from 'vitest'

import type { KmzPoint } from '@/utils/kmz'
import {
  detectTrackContacts,
  findNearbyFork,
  findTrackDuplicateSections,
  resolveTrackSegments,
  trackDistanceMeters,
  type TrackForkSource,
  type TrackLineSource,
} from '@/utils/geo-track-merge'

/**
 * Узлы и длинные дубли нового трека (25.12.2026).
 *
 * Проверяем приоритет привязки (конец → развилка → вершина → сегмент),
 * разделение сетей, решения «соединить»/«не соединять» и замену длинного
 * дубля сегментом существующего трека.
 */
const DEG_PER_METER = 1 / 111_320

function point(lngMeters: number, latMeters = 0): KmzPoint {
  return { lng: lngMeters * DEG_PER_METER, lat: latMeters * DEG_PER_METER }
}

function source(
  id: string,
  lines: KmzPoint[][],
  overrides: Partial<TrackLineSource> = {},
): TrackLineSource {
  return {
    id,
    name: `Трек ${id}`,
    network: 'main',
    approved: false,
    typeCode: 'trail',
    lines,
    ...overrides,
  }
}

const NEW_TRACK: KmzPoint[][] = [[point(0), point(100)]]

describe('geo-track-merge', () => {
  it('приоритет привязки: конец важнее развилки и вершины', () => {
    const existing = source('e', [[point(50), point(8)]])
    const forks: TrackForkSource[] = [
      { id: 'f', trackId: 'e', ...point(1) },
    ]
    const contacts = detectTrackContacts(
      NEW_TRACK,
      [existing],
      forks,
      'main',
    )

    expect(contacts).toHaveLength(1)
    expect(contacts[0]!.kind).toBe('end')
    expect(contacts[0]!.trackId).toBe('e')
    expect(contacts[0]!.target.lng).toBeCloseTo(point(8).lng, 12)
  })

  it('без конца в круге развилка важнее вершины', () => {
    const existing = source('e', [[point(-100), point(100)]])
    const vertexSource = source('v', [
      [point(-200, 3), point(0, 3), point(200, 3)],
    ])
    const forks: TrackForkSource[] = [
      { id: 'f', trackId: 'e', ...point(2) },
    ]
    const contacts = detectTrackContacts(
      [[point(0)]],
      [existing, vertexSource],
      forks,
      'main',
    )

    expect(contacts).toHaveLength(1)
    expect(contacts[0]!.kind).toBe('fork')
    expect(contacts[0]!.forkId).toBe('f')
  })

  it('вершина важнее ближайшей точки сегмента', () => {
    const existing = source('e', [
      [point(-50, 1), point(50, 1)],
      [point(50, 1), point(0, 3), point(100, 1)],
    ])
    const contacts = detectTrackContacts(
      [[point(0)]],
      [existing],
      [],
      'main',
    )

    expect(contacts).toHaveLength(1)
    expect(contacts[0]!.kind).toBe('vertex')
    expect(contacts[0]!.target.lng).toBeCloseTo(point(0).lng, 12)
    expect(contacts[0]!.target.lat).toBeCloseTo(point(0, 3).lat, 12)
  })

  it('если вершин в круге нет — ближайшая точка сегмента', () => {
    const existing = source('e', [[point(-50, 1), point(50, 1)]])
    const contacts = detectTrackContacts(
      [[point(0)]],
      [existing],
      [],
      'main',
    )

    expect(contacts).toHaveLength(1)
    expect(contacts[0]!.kind).toBe('segment')
    expect(contacts[0]!.target.lng).toBeCloseTo(point(0).lng, 12)
    expect(contacts[0]!.target.lat).toBeCloseTo(point(0, 1).lat, 12)
  })

  it('внутренняя вершина рядом с существующим треком — тоже узел', () => {
    const existing = source('e', [
      [point(-50, 1), point(0, 1), point(50, 1)],
    ])
    const newTrack: KmzPoint[][] = [[point(-100), point(0, 1), point(100)]]
    const contacts = detectTrackContacts(
      newTrack,
      [existing],
      [],
      'main',
    )

    expect(contacts).toHaveLength(1)
    expect(contacts[0]).toMatchObject({
      kind: 'vertex',
      segmentIndex: 0,
      pointIndex: 1,
    })
    expect(contacts[0]!.target.lat).toBeCloseTo(point(0, 1).lat, 12)
  })

  it('ближайшая развилка в круге важнее внутренней вершины и сегмента', () => {
    const existing = source('e', [
      [point(-50, 1), point(50, 1)],
    ])
    const forks: TrackForkSource[] = [
      { id: 'f', trackId: 'e', ...point(1, 1) },
    ]
    const contacts = detectTrackContacts(
      [[point(-100), point(0), point(100)]],
      [existing],
      forks,
      'main',
    )

    expect(contacts).toHaveLength(1)
    expect(contacts[0]).toMatchObject({
      kind: 'fork',
      forkId: 'f',
      pointIndex: 1,
    })
  })

  it('новая точка-развилка находит существующую развилку своей сети в круге', () => {
    const existing = source('e', [[point(0), point(50)]])
    const forks: TrackForkSource[] = [
      { id: 'f', trackId: 'e', ...point(2) },
    ]
    const match = findNearbyFork(point(1), [existing], forks, 'main')
    expect(match).toMatchObject({
      id: 'f',
      trackId: 'e',
      trackName: 'Трек e',
    })
    expect(match?.distanceMeters).toBeCloseTo(1, 1)
    expect(findNearbyFork(point(20), [existing], forks, 'main')).toBeNull()
    expect(findNearbyFork(point(1), [existing], forks, 'ski')).toBeNull()
  })

  it('две вершины у одной цели — один узел, ближайшая вершина', () => {
    const existing = source('e', [[point(-100), point(0)]])
    const newTrack: KmzPoint[][] = [[point(9), point(2), point(100)]]
    const contacts = detectTrackContacts(
      newTrack,
      [existing],
      [],
      'main',
    )
    expect(contacts).toHaveLength(1)
    expect(contacts[0]).toMatchObject({
      kind: 'end',
      pointIndex: 1,
    })
    expect(contacts[0]!.distanceMeters).toBeCloseTo(2, 1)
  })

  it('сети main и ski не смешиваются', () => {
    const ski = source(
      's',
      [[point(50), point(8)]],
      { network: 'ski', typeCode: 'ski_track' },
    )
    const main = source('m', [[point(50), point(8)]])
    expect(
      detectTrackContacts([[point(0)]], [ski], [], 'main'),
    ).toHaveLength(0)
    expect(
      detectTrackContacts([[point(0)]], [main], [], 'ski'),
    ).toHaveLength(0)
    expect(
      detectTrackContacts([[point(0)]], [ski], [], 'ski'),
    ).toHaveLength(1)
  })

  it('«соединить» ставит вершину в точку существующего, «не соединять» — нет', () => {
    const existing = source('e', [[point(50), point(8)]])
    const contacts = detectTrackContacts(NEW_TRACK, [existing], [], 'main')
    expect(contacts).toHaveLength(1)
    const contact = contacts[0]!

    const joined = resolveTrackSegments(
      NEW_TRACK,
      contacts,
      { [contact.key]: 'join' },
      [existing],
    )
    expect(joined[0]![0]!.lng).toBeCloseTo(point(8).lng, 12)
    expect(joined[0]![0]!.lat).toBeCloseTo(0, 12)

    const skipped = resolveTrackSegments(
      NEW_TRACK,
      contacts,
      { [contact.key]: 'skip' },
      [existing],
    )
    expect(skipped[0]![0]!.lng).toBeCloseTo(point(0).lng, 12)
  })

  it('длинный дубль заменяется сегментом существующего трека', () => {
    const existing = source('e', [
      [point(0), point(500), point(900)],
    ])
    // Новый трек идёт вдоль существующего с шумом 1–2 м.
    const duplicate: KmzPoint[][] = [
      [
        point(50, 1),
        point(300, 2),
        point(600, 1),
        point(850, 2),
      ],
    ]
    const sections = findTrackDuplicateSections(duplicate, [existing])
    expect(sections).toHaveLength(1)
    expect(sections[0]!.sourceId).toBe('e')
    // Узлами этот участок не считается: его заменяют автоматически.
    expect(detectTrackContacts(duplicate, [existing], [], 'main')).toHaveLength(
      0,
    )

    const resolved = resolveTrackSegments(duplicate, [], {}, [existing])
    expect(resolved[0]!.length).toBeGreaterThanOrEqual(2)
    expect(resolved[0]![0]!.lat).toBeCloseTo(0, 6)
    expect(resolved[0]![resolved[0]!.length - 1]!.lat).toBeCloseTo(0, 6)
    expect(
      resolved[0]!.some(
        (item) =>
          Math.abs(item.lng - point(500).lng) < 1e-12 &&
          Math.abs(item.lat) < 1e-12,
      ),
    ).toBe(true)
  })

  it('дубль предпочитает уже утверждённый трек', () => {
    const draft = source('draft', [[point(0), point(100)]], {
      approved: false,
    })
    const approved = source('approved', [[point(0), point(100)]], {
      approved: true,
    })
    const sections = findTrackDuplicateSections(
      [[point(0, 1), point(100, 1)]],
      [draft, approved],
    )
    expect(sections).toHaveLength(1)
    expect(sections[0]!.sourceId).toBe('approved')
  })

  it('расстояние считается по местности в метрах', () => {
    expect(trackDistanceMeters(point(0), point(10))).toBeCloseTo(10, 1)
  })
})

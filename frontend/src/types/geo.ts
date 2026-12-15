/**
 * Гео-слой «Треки и маршруты» (15.12.2026).
 *
 * Объекты приходят с бэкенда GeoJSON-ом по bbox видимого окна. Это
 * отдельный слой, не связанный с существующим справочником «Объекты»
 * (`objects` с nature.baikal.ru): здесь типы задают вид геометрии и стиль.
 */
export type GeoGeometryKind = 'point' | 'line'

export interface GeoType {
  code: string
  name: string
  geometryKind: GeoGeometryKind
  icon: string
  color: string
  sortOrder: number
}

export interface GeoBbox {
  minLon: number
  minLat: number
  maxLon: number
  maxLat: number
}

export interface GeoFeatureAuthor {
  id: string
  displayName: string
}

export interface GeoFeatureProperties {
  id: string
  name: string
  type: GeoType
  author: GeoFeatureAuthor
  createdAt: string
  updatedAt: string
  description: string | null
  photos: string[]
}

export type GeoGeometry =
  | { type: 'Point'; coordinates: [number, number] }
  | { type: 'LineString'; coordinates: [number, number][] }
  | { type: 'MultiLineString'; coordinates: [number, number][][] }

export interface GeoFeature {
  type: 'Feature'
  id: string
  geometry: GeoGeometry
  properties: GeoFeatureProperties
}

export interface GeoFeatureCollection {
  type: 'FeatureCollection'
  features: GeoFeature[]
}

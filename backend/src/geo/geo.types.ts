/**
 * Типы ответа API гео-слоя «Треки и маршруты» (15.12.2026).
 *
 * Наружу объекты отдаются GeoJSON: фронт рисует их Leaflet-ом, а GPX
 * собирается на бэкенде из тех же выборок. Геометрия — только `Point`
 * и `LineString`; `MultiLineString` поддержан в экспорте на случай будущих
 * данных, но CHECK миграции 136 его пока не пускает.
 */
export type GeoGeometryKind = 'point' | 'line';

export interface GeoTypeDto {
  code: string;
  name: string;
  geometryKind: GeoGeometryKind;
  icon: string;
  color: string;
  sortOrder: number;
}

export interface GeoFeatureAuthorDto {
  id: string;
  displayName: string;
}

export interface GeoFeatureProperties {
  id: string;
  name: string;
  type: GeoTypeDto;
  author: GeoFeatureAuthorDto;
  createdAt: string;
  updatedAt: string;
  description: string | null;
  photos: string[];
}

export type GeoGeometry =
  | { type: 'Point'; coordinates: [number, number] }
  | { type: 'LineString'; coordinates: [number, number][] }
  | { type: 'MultiLineString'; coordinates: [number, number][][] };

export interface GeoFeatureDto {
  type: 'Feature';
  id: string;
  geometry: GeoGeometry;
  properties: GeoFeatureProperties;
}

export interface GeoFeatureCollectionDto {
  type: 'FeatureCollection';
  features: GeoFeatureDto[];
}

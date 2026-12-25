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
  avatarUrl: string | null;
}

export interface GeoPhotoDto {
  id: string;
  url: string;
}

export interface GeoReviewAssigneeDto {
  id: string;
  displayName: string;
  avatarUrl: string | null;
}

/** Предложение фото в чате объекта (18.12.2026, шаг 6). */
export interface GeoPhotoProposalDto {
  id: string;
  /**
   * Адрес предложенного фото. Обычному пользователю не отдаётся (`null`):
   * видеть предложенное фото может только Топограф.
   */
  photoUrl: string | null;
  /** Можно ли принять или отклонить предложение (только Топограф). */
  canDecide: boolean;
}

/** Сообщение чата трека (15.12.2026). */
export interface GeoMessageDto {
  id: string;
  body: string;
  createdAt: string;
  author: GeoFeatureAuthorDto;
  /** `user` — обычное сообщение, `system` — след правки утверждённого трека. */
  kind: 'user' | 'system';
  /** Предложение фото, если сообщение завело его; иначе `null`. */
  photoProposal: GeoPhotoProposalDto | null;
}

/** Состояние приёмки трека; `null` — объект вне приёмки (демо/старые линии). */
export interface GeoReviewDto {
  round: number;
  dueAt: string | null;
  approvedAt: string | null;
  approvedBy: GeoReviewAssigneeDto | null;
  assignees: GeoReviewAssigneeDto[];
}

/** Участник похода в карточке «Похода» (18.12.2026, шаг 7). */
export interface GeoTripParticipantDto {
  id: string;
  displayName: string;
  avatarUrl: string | null;
  isOrganizer: boolean;
  isVirtual: boolean;
}

/**
 * Свойства похода для типа «Поход» в «Тропах» (18.12.2026, шаг 7).
 *
 * Это read-only представление итогового трека завершённого похода:
 * имя похода, обложка, даты, состав и ссылка на альманах (её собирает
 * фронт по `id`). Сам id похода — отдельное поле, а не часть имени.
 * Геометрия в ответе одна и приходит из `trip_tracks.geom`; свойства
 * читаются из `trips` и не копируются в `geo_objects`.
 */
export interface GeoTripDto {
  id: string;
  name: string;
  coverUrl: string | null;
  startsAt: string | null;
  endsAt: string | null;
  participants: GeoTripParticipantDto[];
}

export interface GeoFeatureProperties {
  id: string;
  name: string;
  type: GeoTypeDto;
  author: GeoFeatureAuthorDto;
  createdAt: string;
  updatedAt: string;
  description: string | null;
  /** Длина линии в метрах (PostGIS `ST_Length(geom::geography)`); у точки `null`. */
  lengthMeters: number | null;
  photos: string[];
  photoItems: GeoPhotoDto[];
  review: GeoReviewDto | null;
  /** Свойства похода для типа «Поход»; у обычного гео-объекта `null`. */
  trip: GeoTripDto | null;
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

/** Развилка трека (`geo_track_forks`), которую вернул `POST tracks/:id/forks`. */
export interface GeoTrackForkDto {
  id: string;
  trackId: string;
  arms: 3 | 4 | 5 | 6;
  description: string | null;
  photoUrl: string | null;
  createdAt: string;
}

/**
 * Развилка для показа на карте (25.12.2026, `GET /geo/forks`).
 *
 * То же, что `GeoTrackForkDto`, плюс координаты точки: карте нужны `lng` и
 * `lat`, а не GeoJSON. Показываются все развилки окна, без фильтра по
 * утверждению: они видны всем ещё до привязки к узлам топологии.
 */
export interface GeoTrackForkMapDto {
  id: string;
  trackId: string;
  arms: 3 | 4 | 5 | 6;
  lng: number;
  lat: number;
  description: string | null;
  photoUrl: string | null;
  createdAt: string;
}

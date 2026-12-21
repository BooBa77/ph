import { apiDownload, apiFetch } from '@/api/client'
import type {
  NewRouteTrack,
  RouteDto,
  RouteFormPayload,
  RouteListDto,
  RouteRatingDto,
  RouteTrackPatch,
  RouteTracksDto,
  RouteTrackDto,
  RouteVisitsDto,
} from '@/types/routes'
import type { TrackMovementType } from '@/types/tracks'
import { buildRouteListQuery, type RouteListQuery } from '@/utils/routes'

/**
 * API «Маршрутов» (21.12.2026).
 *
 * Список, карточка, правка, рейтинг, прохождения и GPS-треки. Мутации
 * рейтинга и прохождений отвечают только изменившимися числами/флагами,
 * а треки — секцией целиком, как у похода.
 */
export function listRoutes(params: Partial<RouteListQuery> = {}): Promise<RouteListDto> {
  const query = buildRouteListQuery(params)
  return apiFetch<RouteListDto>(`/routes${query ? `?${query}` : ''}`)
}

export function getRoute(id: string): Promise<RouteDto> {
  return apiFetch<RouteDto>(`/routes/${encodeURIComponent(id)}`)
}

export function createRoute(body: RouteFormPayload): Promise<RouteDto> {
  return apiFetch<RouteDto>('/routes', {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

export function updateRoute(
  id: string,
  body: RouteFormPayload,
): Promise<RouteDto> {
  return apiFetch<RouteDto>(`/routes/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(body),
  })
}

export function deleteRoute(id: string): Promise<void> {
  return apiFetch<void>(`/routes/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  })
}

export function setRouteVote(
  id: string,
  vote: 1 | -1,
): Promise<RouteRatingDto> {
  return apiFetch<RouteRatingDto>(`/routes/${encodeURIComponent(id)}/vote`, {
    method: 'PUT',
    body: JSON.stringify({ vote }),
  })
}

export function clearRouteVote(id: string): Promise<RouteRatingDto> {
  return apiFetch<RouteRatingDto>(`/routes/${encodeURIComponent(id)}/vote`, {
    method: 'DELETE',
  })
}

export function getRouteVisits(id: string): Promise<RouteVisitsDto> {
  return apiFetch<RouteVisitsDto>(`/routes/${encodeURIComponent(id)}/visits`)
}

export function markRouteVisited(id: string): Promise<{ ok: true }> {
  return apiFetch<{ ok: true }>(`/routes/${encodeURIComponent(id)}/visit`, {
    method: 'POST',
  })
}

export function cancelRouteVisited(id: string): Promise<{ ok: true }> {
  return apiFetch<{ ok: true }>(`/routes/${encodeURIComponent(id)}/visit`, {
    method: 'DELETE',
  })
}

export function getRouteTracks(id: string): Promise<RouteTracksDto> {
  return apiFetch<RouteTracksDto>(`/routes/${encodeURIComponent(id)}/tracks`)
}

export function createRouteTrack(
  id: string,
  body: NewRouteTrack,
): Promise<RouteTracksDto> {
  return apiFetch<RouteTracksDto>(`/routes/${encodeURIComponent(id)}/tracks`, {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

export function createRouteTrackFromGpx(
  id: string,
  name: string,
  file: File,
  movementType?: TrackMovementType,
): Promise<RouteTracksDto> {
  const body = new FormData()
  body.append('name', name)
  body.append('file', file)
  if (movementType !== undefined) body.append('movementType', movementType)

  return apiFetch<RouteTracksDto>(`/routes/${encodeURIComponent(id)}/tracks/gpx`, {
    method: 'POST',
    body,
  })
}

export function updateRouteTrack(
  id: string,
  trackId: string,
  body: RouteTrackPatch,
): Promise<RouteTracksDto> {
  return apiFetch<RouteTracksDto>(
    `/routes/${encodeURIComponent(id)}/tracks/${encodeURIComponent(trackId)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(body),
    },
  )
}

export function deleteRouteTrack(id: string, trackId: string): Promise<void> {
  return apiFetch<void>(
    `/routes/${encodeURIComponent(id)}/tracks/${encodeURIComponent(trackId)}`,
    { method: 'DELETE' },
  )
}

export function downloadRouteTrackGpx(
  id: string,
  trackId: string,
): Promise<Blob> {
  return apiDownload(
    `/routes/${encodeURIComponent(id)}/tracks/${encodeURIComponent(trackId)}/gpx`,
  )
}

/** Тип нужен странице треков для проверки строки, импортирован здесь для ясности. */
export type RouteTrack = RouteTrackDto

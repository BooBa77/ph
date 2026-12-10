import { apiFetch } from '@/api/client'
import type {
  NewTripTrack,
  TripTrackPatch,
  TripTracks,
} from '@/types/tracks'

/**
 * Треки похода (12.12.2026).
 *
 * Пять ручек, и каждая мутация отвечает секцией целиком: добавил трек,
 * одобрил, поправил описание — экран получает согласованный список, права
 * и карту. Собирать состояние из двух источников не нужно.
 */
export function getTripTracks(tripId: string): Promise<TripTracks> {
  return apiFetch<TripTracks>(`/trips/${tripId}/tracks`)
}

/** Добавить трек: любой участник, кроме приглашённого и отказавшегося. */
export function createTripTrack(
  tripId: string,
  body: NewTripTrack,
): Promise<TripTracks> {
  return apiFetch<TripTracks>(`/trips/${tripId}/tracks`, {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

/** Описание и способ перемещения — только автор похода. */
export function updateTripTrack(
  tripId: string,
  trackId: string,
  body: TripTrackPatch,
): Promise<TripTracks> {
  return apiFetch<TripTracks>(`/trips/${tripId}/tracks/${trackId}`, {
    method: 'PATCH',
    body: JSON.stringify(body),
  })
}

/** Оставить трек (одобрить) — только автор похода; повтор идемпотентен. */
export function approveTripTrack(
  tripId: string,
  trackId: string,
): Promise<TripTracks> {
  return apiFetch<TripTracks>(`/trips/${tripId}/tracks/${trackId}/approve`, {
    method: 'POST',
  })
}

/** Удалить трек — только автор похода; сервер отвечает 204 и на повтор. */
export function deleteTripTrack(
  tripId: string,
  trackId: string,
): Promise<void> {
  return apiFetch<void>(`/trips/${tripId}/tracks/${trackId}`, {
    method: 'DELETE',
  })
}

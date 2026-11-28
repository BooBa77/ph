import { apiFetch } from '@/api/client'
import type { TripFilter, TripFilterValues } from '@/types/trips'

/**
 * Шаблоны фильтра ленты походов (28.11.2026).
 *
 * Ручки работают от токена: человек видит и правит только свои шаблоны,
 * чужой id — 404. Список приходит вместе с именами людей: в базе лежат
 * только id, а чипсу на экране нужно имя.
 */
export async function listTripFilters(): Promise<TripFilter[]> {
  const response = await apiFetch<{ filters: TripFilter[] }>('/trip-filters')
  return response.filters
}

export async function createTripFilter(body: {
  name: string
  values: TripFilterValues
  notify?: boolean
}): Promise<TripFilter> {
  return apiFetch<TripFilter>('/trip-filters', {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

export async function updateTripFilter(
  id: string,
  body: { name?: string; values?: TripFilterValues; notify?: boolean },
): Promise<TripFilter> {
  return apiFetch<TripFilter>(`/trip-filters/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(body),
  })
}

export async function removeTripFilter(id: string): Promise<void> {
  await apiFetch<void>(`/trip-filters/${id}`, { method: 'DELETE' })
}

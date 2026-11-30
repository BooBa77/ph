import { apiFetch } from '@/api/client'
import type { TripFilter, TripFilterState, TripFilterValues } from '@/types/trips'

/**
 * Шаблоны фильтра ленты походов (28.11.2026) и текущий фильтр (30.11.2026).
 *
 * Ручки работают от токена: человек видит и правит только свои шаблоны,
 * чужой id — 404. Список приходит вместе с именами людей: в базе лежат
 * только id, а чипсу на экране нужно имя. Текущий фильтр — отдельная
 * строка на человека: `GET`/`PUT /trip-filters/current`.
 */
export async function listTripFilters(): Promise<TripFilter[]> {
  const response = await apiFetch<{ filters: TripFilter[] }>('/trip-filters')
  return response.filters
}

/** Текущий фильтр человека; если строки нет, сервер заводит её сам. */
export async function getTripFilterState(): Promise<TripFilterState> {
  return apiFetch<TripFilterState>('/trip-filters/current')
}

/** Сохранить текущий фильтр. Это делает каждое «Применить». */
export async function saveTripFilterState(body: {
  values: TripFilterValues
  baseFilterId: string | null
  notify: boolean
}): Promise<TripFilterState> {
  return apiFetch<TripFilterState>('/trip-filters/current', {
    method: 'PUT',
    body: JSON.stringify(body),
  })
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

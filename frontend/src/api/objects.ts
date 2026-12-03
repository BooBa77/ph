import { apiFetch } from '@/api/client'
import type { GeoObject, ObjectRelations } from '@/types/trips'

/**
 * GET /api/objects
 *
 * Справочник географических объектов — цели походов. Ищет по подстроке
 * имени; без `search` отдаёт первые по алфавиту.
 *
 * Возвращает только список: обёртка `{ objects: [...] }` — подробность
 * ответа бэкенда, и разворачивать её в каждом компоненте незачем.
 */
export async function listObjects(search?: string): Promise<GeoObject[]> {
  const query = search ? `?search=${encodeURIComponent(search)}` : ''
  const response = await apiFetch<{ objects: GeoObject[] }>(`/objects${query}`)
  return response.objects
}

/**
 * GET /api/objects?ids=1,2,3
 *
 * Конкретные объекты по id — когда текст уже написан и содержит ссылки
 * `[[object:N]]`, а показать надо имена. Один запрос вместо двадцати.
 */
export async function listObjectsByIds(ids: string[]): Promise<GeoObject[]> {
  if (ids.length === 0) return []

  const response = await apiFetch<{ objects: GeoObject[] }>(
    `/objects?ids=${encodeURIComponent(ids.join(','))}`,
  )
  return response.objects
}

/**
 * GET /api/objects/:id/children
 *
 * Дочерние объекты: что лежит внутри района, хребта или другого родителя.
 * Отдельный запрос, а не поле в объекте: у района бывают сотни детей,
 * и тянуть их в каждый ответ поиска незачем.
 */
export async function listObjectChildren(id: string): Promise<GeoObject[]> {
  const response = await apiFetch<{ objects: GeoObject[] }>(
    `/objects/${encodeURIComponent(id)}/children`,
  )
  return response.objects
}

/**
 * GET /api/objects/:id/relations
 *
 * Походы, в чьих маршрутах был объект, и люди, которые там побывали.
 * Один запрос на два списка: под карточкой это один блок, и два состояния
 * загрузки на одном экране не нужны. Видимость походов сервер проверяет
 * сам — приватный поход постороннему не придёт ни в одном из списков.
 */
export async function getObjectRelations(id: string): Promise<ObjectRelations> {
  return apiFetch<ObjectRelations>(`/objects/${encodeURIComponent(id)}/relations`)
}

import { apiDownload, apiFetch } from '@/api/client'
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
export interface ListObjectsOptions {
  /** Показать объекты-зеркала маршрутов (фильтр цели похода). */
  includeRoutes?: boolean
  /** Показать мягко удалённые объекты (фильтр цели похода). */
  includeDeleted?: boolean
}

export async function listObjects(
  search?: string,
  options: ListObjectsOptions = {},
): Promise<GeoObject[]> {
  const params = new URLSearchParams()
  if (search) params.set('search', search)
  if (options.includeRoutes) params.set('includeRoutes', 'true')
  if (options.includeDeleted) params.set('includeDeleted', 'true')
  const query = params.toString()

  const response = await apiFetch<{ objects: GeoObject[] }>(
    query ? `/objects?${query}` : '/objects',
  )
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
 * GET /api/objects?type=район — все районы справочника.
 *
 * Исследователю район выбирается списком, а не поиском: их 28, и искать
 * по подстроке — лишний шаг. Сервер фильтрует по точному типу, поэтому
 * одноимённая вершина в список не попадёт.
 */
export async function listDistricts(): Promise<GeoObject[]> {
  const response = await apiFetch<{ objects: GeoObject[] }>(
    `/objects?type=${encodeURIComponent('район')}&limit=200`,
  )
  return response.objects
}

/**
 * GET /api/objects?author=<uuid> — объекты, созданные человеком
 * (06.12.2026).
 *
 * Заказчик: в разделе «Объекты» — секция «Мои объекты», а в чужом профиле
 * тот же список этого человека. Отдельной ручки нет: формат ответа тот же,
 * что у поиска (`GeoObjectDto`), отличается только выборка — по
 * `author_user_id`, свежие сверху.
 */
export async function listObjectsByAuthor(authorId: string): Promise<GeoObject[]> {
  const response = await apiFetch<{ objects: GeoObject[] }>(
    `/objects?author=${encodeURIComponent(authorId)}&limit=200`,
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

/**
 * Ручная дата посещения: можно не помнить вовсе (все поля пустые), помнить
 * только год, год и месяц или полную дату (04.12.2026).
 */
export interface ObjectVisitInput {
  year?: number | null
  month?: number | null
  day?: number | null
}

/**
 * POST /api/objects/:id/visit — «я здесь был».
 *
 * Сервер сам решает, доступна ли отметка: только для точечных типов и только
 * пока человек не был здесь завершённым походом. Если поход есть, ответит
 * 409 и удалит ручную строку — интерфейс к этому моменту кнопку не рисует.
 */
export async function markObjectVisited(id: string, visit: ObjectVisitInput): Promise<void> {
  await apiFetch(`/objects/${encodeURIComponent(id)}/visit`, {
    method: 'POST',
    body: JSON.stringify(visit),
  })
}

/** DELETE /api/objects/:id/visit — снять свою ручную отметку. */
export async function cancelObjectVisited(id: string): Promise<void> {
  await apiFetch(`/objects/${encodeURIComponent(id)}/visit`, { method: 'DELETE' })
}

/**
 * Обмен справочником книгой XLSX (04.12.2026).
 *
 * Заказчик правит объекты в Excel: 4200 строк в вебе редактировать
 * неудобно. Сервер отдаёт книгу «как есть», принимает её обратно,
 * показывает план (что создастся, что изменится, где ошибки) и только
 * после «Применить» пишет в базу.
 */
export interface ObjectsImportChange {
  field: string
  from: string | null
  to: string | null
}

export type ObjectsImportStatus = 'create' | 'update' | 'unchanged' | 'skip' | 'error'

export interface ObjectsImportItem {
  rowNumber: number
  status: ObjectsImportStatus
  name: string
  targetId: string | null
  changes: ObjectsImportChange[]
  errors: string[]
}

export interface ObjectsImportTotals {
  rows: number
  create: number
  update: number
  unchanged: number
  skip: number
  error: number
}

export interface ObjectsImportPreview {
  sheet: string
  totals: ObjectsImportTotals
  items: ObjectsImportItem[]
}

export interface ObjectsImportReport {
  created: number
  updated: number
  unchanged: number
  skipped: number
  errors: number
}

/** GET /api/objects/export.xlsx — вся книга справочника. */
export async function exportObjectsXlsx(): Promise<Blob> {
  return apiDownload('/objects/export.xlsx')
}

/** POST /api/objects/import/preview — план по загруженной книге, без записи. */
export async function previewObjectsImport(file: File): Promise<ObjectsImportPreview> {
  const form = new FormData()
  form.append('file', file)

  return apiFetch<ObjectsImportPreview>('/objects/import/preview', {
    method: 'POST',
    body: form,
  })
}

/** POST /api/objects/import/apply — применить книгу к справочнику. */
export async function applyObjectsImport(file: File): Promise<ObjectsImportReport> {
  const form = new FormData()
  form.append('file', file)

  return apiFetch<ObjectsImportReport>('/objects/import/apply', {
    method: 'POST',
    body: form,
  })
}

/**
 * POST /api/objects/:id/coordinates — картограф уточняет точку
 * (05.12.2026).
 *
 * Ссылка nakarte.me с объектом в центре карты. Сервер берёт из неё
 * координаты, ставит источник `exact` и масштаб из зума. Право проверяет
 * бэкенд по группе `cartographers`.
 */
export async function refineObjectCoordinates(
  id: string,
  nakarteUrl: string,
): Promise<GeoObject> {
  return apiFetch<GeoObject>(`/objects/${encodeURIComponent(id)}/coordinates`, {
    method: 'POST',
    body: JSON.stringify({ nakarteUrl }),
  })
}

/** Что присылает исследователь, добавляя объект (05.12.2026). */
export interface CreateObjectInput {
  /** Пусто — имя возьмётся из подписи точки в ссылке. */
  name?: string
  type: string
  parentId: string
  nakarteUrl: string
}

/**
 * POST /api/objects — исследователь добавляет объект (05.12.2026).
 *
 * Тип и район выбирает человек, координаты и (если подписана) имя даёт
 * ссылка nakarte.me с одной точкой. Сервер проверяет группу `researchers`,
 * пишет объект и событие в историю проекта одной транзакцией.
 */
export async function createObject(input: CreateObjectInput): Promise<GeoObject> {
  return apiFetch<GeoObject>('/objects', {
    method: 'POST',
    body: JSON.stringify(input),
  })
}

/**
 * Правка своего объекта автором (05.12.2026).
 *
 * Менять можно имя, тип, район и координаты ссылкой nakarte.me. Сервер
 * проверяет авторство по `objects.author_user_id` и отвечает 403, если
 * объект чужой или импортированный. `nakarteUrl` не передан — координаты
 * остаются как были.
 */
export interface UpdateObjectInput {
  name?: string
  type?: string
  parentId?: string
  nakarteUrl?: string
}

export async function updateObject(
  id: string,
  input: UpdateObjectInput,
): Promise<GeoObject> {
  return apiFetch<GeoObject>(`/objects/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  })
}

/**
 * DELETE /api/objects/:id — удалить свой объект.
 *
 * Сервер удаляет только если на объект ничего не ссылается; иначе 409
 * с объяснением, что мешает (дети, походы, маршрут).
 */
export async function deleteObject(id: string): Promise<void> {
  await apiFetch(`/objects/${encodeURIComponent(id)}`, { method: 'DELETE' })
}

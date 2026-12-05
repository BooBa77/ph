import { apiFetch } from '@/api/client'

/**
 * «Географическое сообщество» в админке (05.12.2026).
 *
 * Заказчик: членство картографов и исследователей до сих пор заводилось
 * только SQL. Сервер отдаёт группы и участников, ищет человека по имени
 * и переключает членство. Право — `isAdminUser`: чужим ручки отвечают 403,
 * а экран показывает тот же отказ, что и «Обмен книгой».
 */
export interface CommunityMember {
  id: string
  displayName: string
  avatarUrl: string | null
  groups: string[]
}

export interface CommunityGroup {
  code: string
  title: string
}

export interface CommunityList {
  groups: CommunityGroup[]
  members: CommunityMember[]
}

/**
 * Строка истории сообщества (05.12.2026).
 *
 * Одна форма на два вида событий: объектные (`object_created`,
 * `object_coordinates_refined`, `object_updated`, `object_deleted`) и
 * членство (`group_assigned`, `group_revoked`). У объектных есть
 * `objectId`/`objectName`, у членства — `targetName`/`groupTitle`.
 * `createdAt` — ISO: дату форматирует экран, как «Следы».
 */
export interface CommunityHistoryItem {
  id: string
  createdAt: string
  event: string
  actorName: string
  targetName: string | null
  groupTitle: string | null
  objectId: string | null
  objectName: string | null
}

export interface CommunityHistory {
  items: CommunityHistoryItem[]
  hasMore: boolean
}

/** GET /api/objects/admin/community — все группы и участники. */
export async function getCommunity(): Promise<CommunityList> {
  return apiFetch<CommunityList>('/objects/admin/community')
}

/**
 * GET /api/objects/admin/community/history — история, свежие сверху.
 *
 * `before` — id последней полученной строки: страница берётся строго
 * глубже него. `limit` не больше 100 — так его ограничивает сервер.
 */
export async function getCommunityHistory(
  before?: string,
  limit = 50,
): Promise<CommunityHistory> {
  const params = new URLSearchParams()
  if (before !== undefined) params.set('before', before)
  params.set('limit', String(limit))

  return apiFetch<CommunityHistory>(
    `/objects/admin/community/history?${params.toString()}`,
  )
}

/** GET /api/objects/admin/community/search?search= — поиск человека. */
export async function searchCommunityPeople(search: string): Promise<CommunityMember[]> {
  const query = encodeURIComponent(search.trim())
  const response = await apiFetch<{ users: CommunityMember[] }>(
    `/objects/admin/community/search?search=${query}`,
  )
  return response.users
}

/** PUT /api/objects/admin/community/:userId/groups/:code — назначить. */
export async function assignCommunityGroup(
  userId: string,
  code: string,
): Promise<CommunityMember> {
  return apiFetch<CommunityMember>(
    `/objects/admin/community/${encodeURIComponent(userId)}/groups/${encodeURIComponent(code)}`,
    { method: 'PUT' },
  )
}

/** DELETE /api/objects/admin/community/:userId/groups/:code — отозвать. */
export async function revokeCommunityGroup(userId: string, code: string): Promise<void> {
  await apiFetch(
    `/objects/admin/community/${encodeURIComponent(userId)}/groups/${encodeURIComponent(code)}`,
    { method: 'DELETE' },
  )
}

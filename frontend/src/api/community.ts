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

/** GET /api/objects/admin/community — все группы и участники. */
export async function getCommunity(): Promise<CommunityList> {
  return apiFetch<CommunityList>('/objects/admin/community')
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

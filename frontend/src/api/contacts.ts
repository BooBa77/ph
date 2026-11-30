import { apiFetch } from '@/api/client'

/**
 * «Контакты»: одногруппники и кастомные группы (30.11.2026).
 *
 * Заказчик: «В эту группу попадают участники, с которыми пользователь
 * сходил в поход… нельзя добавлять вручную, но можно исключить… создание/
 * редактирование/удаление кастомных групп».
 *
 * Сервер считает одногруппников из походов, поэтому списка «добавить
 * вручную» здесь нет вовсе: только чтение, исключение и возврат.
 */
export interface ContactPerson {
  userId: string
  displayName: string
  avatarUrl: string | null
}

/** Человек, с которым уже сходили: сколько раз и когда в последний. */
export interface TripMate extends ContactPerson {
  tripsCount: number
  lastTripAt: string
}

/** Ответ секции «Одногруппники»: список и исключённые, ждущие возврата. */
export interface TripMateList {
  mates: TripMate[]
  excluded: ContactPerson[]
}

/** Человек в кастомной группе. */
export interface ContactGroupMember extends ContactPerson {
  addedAt: string
}

/** Кастомная группа: имя и состав. */
export interface ContactGroup {
  id: string
  name: string
  createdAt: string
  members: ContactGroupMember[]
}

/**
 * Одногруппники и исключённые.
 *
 * Живёт отдельным запросом от родных: источники разные (семья —
 * `family_links`, одногруппники — завершённые походы), и склеивать их
 * значило бы тащить походы в запрос про семью.
 */
export async function listTripMates(): Promise<TripMateList> {
  return apiFetch<TripMateList>('/users/me/contacts/trip-mates')
}

/** Исключить человека из «Одногруппников». Повтор — не ошибка. */
export async function excludeTripMate(userId: string): Promise<void> {
  await apiFetch<void>(`/users/me/contacts/trip-mates/${userId}/exclude`, {
    method: 'POST',
  })
}

/** Вернуть исключённого: снять отметку. */
export async function restoreTripMate(userId: string): Promise<void> {
  await apiFetch<void>(`/users/me/contacts/trip-mates/${userId}/exclude`, {
    method: 'DELETE',
  })
}

export async function listContactGroups(): Promise<ContactGroup[]> {
  const response = await apiFetch<{ groups: ContactGroup[] }>(
    '/users/me/contacts/groups',
  )
  return response.groups
}

export async function createContactGroup(name: string): Promise<ContactGroup> {
  return apiFetch<ContactGroup>('/users/me/contacts/groups', {
    method: 'POST',
    body: JSON.stringify({ name }),
  })
}

export async function renameContactGroup(
  groupId: string,
  name: string,
): Promise<ContactGroup> {
  return apiFetch<ContactGroup>(`/users/me/contacts/groups/${groupId}`, {
    method: 'PATCH',
    body: JSON.stringify({ name }),
  })
}

export async function removeContactGroup(groupId: string): Promise<void> {
  await apiFetch<void>(`/users/me/contacts/groups/${groupId}`, {
    method: 'DELETE',
  })
}

export async function addContactGroupMember(
  groupId: string,
  userId: string,
): Promise<ContactGroupMember> {
  return apiFetch<ContactGroupMember>(
    `/users/me/contacts/groups/${groupId}/members`,
    {
      method: 'POST',
      body: JSON.stringify({ userId }),
    },
  )
}

export async function removeContactGroupMember(
  groupId: string,
  userId: string,
): Promise<void> {
  await apiFetch<void>(
    `/users/me/contacts/groups/${groupId}/members/${userId}`,
    { method: 'DELETE' },
  )
}

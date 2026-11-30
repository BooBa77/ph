<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'

import {
  addContactGroupMember,
  createContactGroup,
  listContactGroups,
  removeContactGroup,
  removeContactGroupMember,
  renameContactGroup,
  type ContactGroup,
} from '@/api/contacts'
import { ApiError } from '@/api/errors'
import { searchUsers, type UserSearchResult } from '@/api/users'
import UserAvatar from '@/components/ui/UserAvatar.vue'

/**
 * Кастомные группы в «Контактах» (30.11.2026).
 *
 * Заказчик: «Добавляем функционал создания/редактирования/удаления
 * кастомных групп. Ничего сложного — наименование группы, добавление/
 * удаление участников. Родню пропускаем».
 *
 * Поэтому здесь ровно две вещи: **имя** и **состав**. Ни ролей, ни
 * общего бюджета, ни снаряжения — группа это ярлык для своего списка
 * людей. Родные остаются отдельной секцией и этим шагом не менялись.
 *
 * Состав ищется по именам людей с аккаунтом (тот же `GET /users?search=`,
 * что «Добавить родного»): человека без аккаунта в группу не добавить —
 * сервер отвечает 400, им управляет владелец, и связаться с ним нельзя.
 *
 * Состояние секции помнит родитель: в «Контактах» один ключ
 * `ph.contacts.open`.
 */
defineProps<{ open: boolean }>()

const emit = defineEmits<{ toggle: [event: Event] }>()

/** Минимальная длина поиска — как в «Родных»: по одной букве не ищем. */
const MIN_LENGTH = 2

/** Пауза перед поиском: на каждую букву в сервер незачем. */
const SEARCH_DELAY_MS = 300

/**
 * Свёрнутость групп (30.11.2026).
 *
 * Заказчик: «созданная группа в секции Группы должна быть сворачиваемой».
 * Сворачивается **каждая группа отдельно**, а не вся секция: при десятке
 * групп список иначе не окинуть глазом. Ключ — id группы, поэтому «Группы»
 * и «Одногруппники» не делят состояние; новый ключ-запись — «открыта».
 */
const GROUPS_OPEN_KEY = 'ph.contacts.groups.open'

const groupsOpen = ref<Record<string, boolean>>(readGroupsOpen())

function readGroupsOpen(): Record<string, boolean> {
  try {
    const raw = window.localStorage.getItem(GROUPS_OPEN_KEY)
    if (raw === null) return {}

    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {}

    const result: Record<string, boolean> = {}
    for (const [key, value] of Object.entries(parsed)) {
      if (typeof value === 'boolean') result[key] = value
    }

    return result
  } catch {
    // Мусор в хранилище — все группы открыты, а не спрятаны.
    return {}
  }
}

function writeGroupsOpen(next: Record<string, boolean>): void {
  try {
    window.localStorage.setItem(GROUPS_OPEN_KEY, JSON.stringify(next))
  } catch {
    // Хранилище недоступно — помним до перезагрузки. Секция живёт.
  }
}

/** Группа открыта, пока человек явно её не свернул. */
function isGroupOpen(groupId: string): boolean {
  return groupsOpen.value[groupId] !== false
}

function onGroupToggle(groupId: string, event: Event): void {
  const open = (event.target as HTMLDetailsElement).open
  if (isGroupOpen(groupId) === open) return

  const next = { ...groupsOpen.value, [groupId]: open }
  groupsOpen.value = next
  writeGroupsOpen(next)
}

/** Удалили группу — убираем и её состояние, чтобы хранилище не росло. */
function forgetGroupState(groupId: string): void {
  if (!(groupId in groupsOpen.value)) return

  const next = { ...groupsOpen.value }
  delete next[groupId]
  groupsOpen.value = next
  writeGroupsOpen(next)
}

const groups = ref<ContactGroup[]>([])

const isLoading = ref(true)
const loadError = ref<string | null>(null)
const actionError = ref<string | null>(null)
const notice = ref<string | null>(null)

/** Создание: форма по кнопке «Новая группа». */
const creating = ref(false)
const newName = ref('')
const isCreating = ref(false)

/** Переименование — в строке заголовка группы, без модалки. */
const editingId = ref<string | null>(null)
const editName = ref('')
const isRenaming = ref(false)

/** Удаление в два клика: группа уносит состав. */
const confirmingDeleteId = ref<string | null>(null)

/** Куда добавляем человека: одна открытая форма на секцию. */
const addingToId = ref<string | null>(null)
const addSearch = ref('')
const searchResults = ref<UserSearchResult[]>([])
const isSearching = ref(false)
const searchError = ref<string | null>(null)
const addingUserId = ref<string | null>(null)

/** Действие над группой: блокирует кнопки её строки, а не всей секции. */
const busyId = ref<string | null>(null)

let searchTimer: ReturnType<typeof setTimeout> | undefined

const canCreate = computed(
  () => newName.value.trim().length >= MIN_LENGTH && !isCreating.value,
)

function errorText(problem: unknown, fallback: string): string {
  return problem instanceof ApiError ? problem.message : fallback
}

async function load(): Promise<void> {
  isLoading.value = true
  loadError.value = null

  try {
    groups.value = await listContactGroups()
  } catch (problem) {
    loadError.value = errorText(problem, 'Не удалось загрузить группы')
  } finally {
    isLoading.value = false
  }
}

onMounted(load)

onUnmounted(() => {
  if (searchTimer) clearTimeout(searchTimer)
})

function resetFeedback(): void {
  actionError.value = null
  notice.value = null
}

// ─────────────────────────── создание ───────────────────────────

function toggleCreating(): void {
  creating.value = !creating.value
  newName.value = ''
  resetFeedback()
}

async function create(): Promise<void> {
  const name = newName.value.trim()
  if (name.length < MIN_LENGTH || isCreating.value) return

  isCreating.value = true
  resetFeedback()

  try {
    const group = await createContactGroup(name)
    groups.value = [...groups.value, group]
    newName.value = ''
    creating.value = false
    notice.value = `Группа «${group.name}» заведена`
  } catch (problem) {
    actionError.value = errorText(problem, 'Не удалось завести группу')
  } finally {
    isCreating.value = false
  }
}

// ─────────────────────────── переименование ───────────────────────────

function startEditing(group: ContactGroup): void {
  editingId.value = group.id
  editName.value = group.name
  resetFeedback()
}

function cancelEditing(): void {
  editingId.value = null
  editName.value = ''
}

async function saveName(group: ContactGroup): Promise<void> {
  const name = editName.value.trim()
  if (name.length < MIN_LENGTH || isRenaming.value) return

  isRenaming.value = true
  resetFeedback()

  try {
    const saved = await renameContactGroup(group.id, name)
    groups.value = groups.value.map((item) => (item.id === saved.id ? saved : item))
    editingId.value = null
    notice.value = 'Название группы сохранено'
  } catch (problem) {
    actionError.value = errorText(problem, 'Не удалось переименовать группу')
  } finally {
    isRenaming.value = false
  }
}

// ─────────────────────────── удаление ───────────────────────────

async function removeGroup(group: ContactGroup): Promise<void> {
  if (confirmingDeleteId.value !== group.id) {
    confirmingDeleteId.value = group.id
    return
  }

  confirmingDeleteId.value = null
  busyId.value = group.id
  resetFeedback()

  try {
    await removeContactGroup(group.id)
    groups.value = groups.value.filter((item) => item.id !== group.id)
    forgetGroupState(group.id)
    notice.value = `Группа «${group.name}» удалена`
  } catch (problem) {
    actionError.value = errorText(problem, 'Не удалось удалить группу')
  } finally {
    busyId.value = null
  }
}

// ─────────────────────────── состав ───────────────────────────

async function toggleAdding(group: ContactGroup): Promise<void> {
  if (addingToId.value === group.id) {
    closeAdding()
    return
  }

  addingToId.value = group.id
  addSearch.value = ''
  searchResults.value = []
  searchError.value = null
  editingId.value = null
  resetFeedback()
}

function closeAdding(): void {
  addingToId.value = null
  addSearch.value = ''
  searchResults.value = []
  searchError.value = null

  if (searchTimer) clearTimeout(searchTimer)
}

/** Кого ещё нет в группе — чтобы список не предлагал добавить повторно. */
const availableResults = computed(() => {
  const group = groups.value.find((item) => item.id === addingToId.value)
  if (!group) return []

  const inGroup = new Set(group.members.map((member) => member.userId))
  return searchResults.value.filter((person) => !inGroup.has(person.id))
})

async function searchPeople(): Promise<void> {
  const text = addSearch.value.trim()

  if (text.length < MIN_LENGTH) {
    searchResults.value = []
    searchError.value = null
    return
  }

  isSearching.value = true
  searchError.value = null

  try {
    searchResults.value = await searchUsers(text)
  } catch {
    searchError.value = 'Не удалось выполнить поиск.'
    searchResults.value = []
  } finally {
    isSearching.value = false
  }
}

watch(addSearch, () => {
  if (addingToId.value === null) return

  if (searchTimer) clearTimeout(searchTimer)
  searchTimer = setTimeout(searchPeople, SEARCH_DELAY_MS)
})

async function addPerson(group: ContactGroup, person: UserSearchResult): Promise<void> {
  if (addingUserId.value !== null) return

  addingUserId.value = person.id
  resetFeedback()

  try {
    const member = await addContactGroupMember(group.id, person.id)
    groups.value = groups.value.map((item) => {
      if (item.id !== group.id) return item
      const exists = item.members.some((row) => row.userId === member.userId)
      return {
        ...item,
        members: exists ? item.members : [...item.members, member],
      }
    })

    // Убрали из выдачи: имя уже в составе, второй раз его не предлагаем.
    searchResults.value = searchResults.value.filter((row) => row.id !== person.id)
    notice.value = `«${person.displayName}» теперь в группе`
  } catch (problem) {
    actionError.value = errorText(problem, 'Не удалось добавить человека')
  } finally {
    addingUserId.value = null
  }
}

async function removePerson(group: ContactGroup, userId: string, displayName: string): Promise<void> {
  if (busyId.value !== null) return

  busyId.value = group.id
  resetFeedback()

  try {
    await removeContactGroupMember(group.id, userId)
    groups.value = groups.value.map((item) =>
      item.id === group.id
        ? { ...item, members: item.members.filter((row) => row.userId !== userId) }
        : item,
    )
    notice.value = `«${displayName}» больше нет в группе`
  } catch (problem) {
    actionError.value = errorText(problem, 'Не удалось убрать человека')
  } finally {
    busyId.value = null
  }
}

function membersLabel(count: number): string {
  const last = count % 10
  const tens = count % 100

  if (last === 1 && tens !== 11) return `${count} человек`
  if (last >= 2 && last <= 4 && (tens < 12 || tens > 14)) return `${count} человека`

  return `${count} человек`
}
</script>

<template>
  <!-- Сиреневая секция: личные ярлыки, не семья и не поход. -->
  <details
    :open="open"
    class="flex flex-col gap-3 rounded-2xl border border-violet-300 bg-violet-100 p-3"
    data-test="contacts-groups"
    @toggle="emit('toggle', $event)"
  >
    <summary class="cursor-pointer select-none text-sm font-medium text-violet-900">
      <span class="inline-block max-w-full truncate align-bottom">
        Группы
        <span
          v-if="groups.length > 0"
          class="ml-2 rounded-full bg-white px-2 py-0.5 text-xs font-normal text-violet-900"
          data-test="groups-count"
        >
          {{ groups.length }}
        </span>
      </span>
    </summary>

    <div class="flex flex-col gap-3 rounded-xl border border-border bg-white p-3">
      <p class="text-xs text-muted" data-test="groups-hint">
        Личные группы, используются для удобства поиска походов
      </p>

      <p v-if="isLoading" class="text-sm text-muted" data-test="groups-loading">
        Загружаем…
      </p>
      <p v-else-if="loadError" class="text-sm text-red-600" data-test="groups-error">
        {{ loadError }}
      </p>

      <template v-else>
        <p v-if="actionError" class="text-sm text-red-600" data-test="groups-action-error">
          {{ actionError }}
        </p>
        <p v-if="notice" class="text-sm text-green-700" data-test="groups-notice">
          {{ notice }}
        </p>

        <div class="flex flex-wrap items-center gap-2">
          <button
            type="button"
            class="cursor-pointer rounded-xl border border-violet-700 bg-violet-700 px-3 py-2 text-sm text-white transition-opacity hover:opacity-90"
            data-test="group-create-toggle"
            @click="toggleCreating"
          >
            {{ creating ? 'Скрыть' : 'Новая группа' }}
          </button>
        </div>

        <form
          v-if="creating"
          class="flex flex-wrap items-end gap-2"
          data-test="group-create-form"
          @submit.prevent="create"
        >
          <label class="flex min-w-0 flex-1 flex-col gap-1 text-xs text-muted">
            Название группы
            <input
              v-model="newName"
              type="text"
              maxlength="60"
              placeholder="например, Коллеги по работе"
              class="w-full rounded-xl border border-border bg-field px-3 py-2 text-base text-text transition-colors focus:border-primary focus:outline-none md:text-sm"
              data-test="group-create-name"
            />
          </label>
          <button
            type="submit"
            class="cursor-pointer rounded-xl border border-violet-700 bg-violet-700 px-3 py-2 text-sm text-white transition-opacity hover:opacity-90 disabled:opacity-60"
            :disabled="!canCreate"
            data-test="group-create-submit"
          >
            {{ isCreating ? 'Заводим…' : 'Завести' }}
          </button>
        </form>

        <ul v-if="groups.length > 0" class="flex flex-col gap-2" data-test="groups-list">
          <li v-for="group in groups" :key="group.id" data-test="group-card">
            <!--
              Каждая группа — свой <details> (30.11.2026): заказчик просил,
              чтобы созданную группу можно было свернуть. Состояние
              запоминается по id группы в `ph.contacts.groups.open`.
            -->
            <details
              :open="isGroupOpen(group.id)"
              class="flex flex-col gap-2 rounded-xl border border-border bg-surface p-2"
              data-test="group-details"
              @toggle="onGroupToggle(group.id, $event)"
            >
              <summary class="flex cursor-pointer select-none items-center gap-2">
                <span class="shrink-0 text-xs text-muted" aria-hidden="true">
                  {{ isGroupOpen(group.id) ? '▾' : '▸' }}
                </span>
                <span class="min-w-0 flex-1 truncate text-sm font-medium text-text" data-test="group-name">
                  {{ group.name }}
                </span>
                <span class="shrink-0 text-xs text-muted" data-test="group-members-count">
                  {{ membersLabel(group.members.length) }}
                </span>
              </summary>

              <!--
                Действия — в теле, а не в summary: клик по «Править» или
                «Удалить» иначе сворачивал бы группу заодно с действием.
              -->
              <div class="flex flex-col gap-2 border-t border-border pt-2">
                <div v-if="editingId === group.id" class="flex flex-wrap items-end gap-2" data-test="group-rename-form">
              <label class="flex min-w-0 flex-1 flex-col gap-1 text-xs text-muted">
                Название
                <input
                  v-model="editName"
                  type="text"
                  maxlength="60"
                  class="w-full rounded-xl border border-border bg-field px-3 py-2 text-base text-text transition-colors focus:border-primary focus:outline-none md:text-sm"
                  data-test="group-rename-input"
                />
              </label>
              <button
                type="button"
                class="cursor-pointer rounded-xl border border-violet-700 bg-violet-700 px-3 py-2 text-sm text-white transition-opacity hover:opacity-90 disabled:opacity-60"
                :disabled="isRenaming || editName.trim().length < 2"
                data-test="group-rename-save"
                @click="saveName(group)"
              >
                {{ isRenaming ? 'Сохраняем…' : 'Сохранить' }}
              </button>
              <button
                type="button"
                class="cursor-pointer rounded-xl border border-border px-3 py-2 text-sm text-muted transition-colors hover:text-text"
                data-test="group-rename-cancel"
                @click="cancelEditing"
              >
                Отмена
              </button>
            </div>

            <div v-else class="flex flex-wrap items-center gap-2">
              <button
                type="button"
                class="cursor-pointer border-0 bg-transparent p-0 text-xs text-muted underline transition-colors hover:text-text"
                data-test="group-rename-toggle"
                @click="startEditing(group)"
              >
                Править
              </button>

              <button
                type="button"
                class="cursor-pointer rounded-lg border px-2 py-1 text-xs transition-colors disabled:opacity-60"
                :class="confirmingDeleteId === group.id
                  ? 'border-red-600 bg-red-600 text-white'
                  : 'border-border bg-white text-muted hover:border-red-600 hover:text-red-600'"
                :disabled="busyId !== null"
                data-test="group-delete"
                @click="removeGroup(group)"
              >
                {{ confirmingDeleteId === group.id ? 'Точно?' : 'Удалить' }}
              </button>
            </div>

            <!-- Состав группы. -->
            <ul v-if="group.members.length > 0" class="flex flex-col gap-1" data-test="group-members">
              <li
                v-for="member in group.members"
                :key="member.userId"
                class="flex items-center gap-2 rounded-lg px-1 py-1"
                data-test="group-member"
              >
                <UserAvatar :src="member.avatarUrl" :alt="member.displayName" :size="32" />
                <RouterLink
                  :to="{ name: 'person', params: { id: member.userId } }"
                  class="min-w-0 flex-1 truncate text-sm text-text"
                >
                  {{ member.displayName }}
                </RouterLink>
                <button
                  type="button"
                  class="shrink-0 cursor-pointer border-0 bg-transparent p-0 text-xs text-muted underline transition-colors hover:text-red-600 disabled:opacity-60"
                  :disabled="busyId !== null"
                  :aria-label="`Убрать «${member.displayName}» из группы`"
                  data-test="group-member-remove"
                  @click="removePerson(group, member.userId, member.displayName)"
                >
                  Убрать
                </button>
              </li>
            </ul>
            <p v-else class="text-xs text-muted" data-test="group-empty-members">
              Пока никого — добавь человека по имени.
            </p>

            <!-- Добавление: поиск по людям с аккаунтом. -->
            <button
              v-if="addingToId !== group.id"
              type="button"
              class="self-start cursor-pointer rounded-lg border border-violet-700 bg-white px-2 py-1 text-xs text-violet-900 transition-colors hover:bg-violet-700 hover:text-white"
              data-test="group-add-toggle"
              @click="toggleAdding(group)"
            >
              Добавить человека
            </button>

            <div v-else class="flex flex-col gap-2 rounded-lg border border-border bg-white p-2" data-test="group-add-form">
              <label class="flex flex-col gap-1 text-xs text-muted">
                Найти человека
                <input
                  v-model="addSearch"
                  type="search"
                  placeholder="Имя: «Иван»"
                  class="w-full rounded-xl border border-border bg-field px-3 py-2 text-base text-text transition-colors focus:border-primary focus:outline-none md:text-sm"
                  data-test="group-add-search"
                />
              </label>

              <p v-if="searchError" class="text-sm text-red-600" data-test="group-add-error">
                {{ searchError }}
              </p>
              <p v-else-if="isSearching" class="text-sm text-muted" data-test="group-add-loading">
                Ищем…
              </p>

              <ul v-else-if="availableResults.length > 0" class="flex flex-col gap-1" data-test="group-add-results">
                <li
                  v-for="person in availableResults"
                  :key="person.id"
                  class="flex items-center gap-2"
                >
                  <UserAvatar :src="person.avatarUrl" :alt="person.displayName" :size="32" />
                  <span class="min-w-0 flex-1 truncate text-sm text-text">
                    {{ person.displayName }}
                  </span>
                  <button
                    type="button"
                    class="shrink-0 cursor-pointer rounded-lg border border-violet-700 bg-white px-2 py-1 text-xs text-violet-900 transition-colors hover:bg-violet-700 hover:text-white disabled:opacity-60"
                    :disabled="addingUserId !== null"
                    data-test="group-add-option"
                    @click="addPerson(group, person)"
                  >
                    Добавить
                  </button>
                </li>
              </ul>

              <p
                v-else-if="addSearch.trim().length >= MIN_LENGTH"
                class="text-sm text-muted"
                data-test="group-add-empty"
              >
                Никого не нашлось.
              </p>
              <p v-else class="text-sm text-muted" data-test="group-add-hint">
                Начни вводить имя — от двух символов.
              </p>

              <button
                type="button"
                class="self-start cursor-pointer border-0 bg-transparent p-0 text-xs text-muted underline transition-colors hover:text-text"
                data-test="group-add-close"
                @click="closeAdding"
              >
                Закрыть поиск
              </button>
            </div>
              </div>
            </details>
          </li>
        </ul>

        <p v-else class="text-sm text-muted" data-test="groups-empty">
          Пока групп нет. Заведи первую — например, «Палаточники».
        </p>
      </template>
    </div>
  </details>
</template>

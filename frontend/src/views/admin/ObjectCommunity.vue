<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'

import {
  assignCommunityGroup,
  getCommunity,
  revokeCommunityGroup,
  searchCommunityPeople,
  type CommunityGroup,
  type CommunityMember,
} from '@/api/community'
import { ApiError } from '@/api/errors'
import UserAvatar from '@/components/ui/UserAvatar.vue'
import { useAuthStore } from '@/stores/auth'

/**
 * «Географическое сообщество» — админский экран групп объектов
 * (05.12.2026).
 *
 * Заказчик: членство картографов и исследователей заводилось только SQL.
 * Экран отвечает на три вопроса: кто входит в группы, кого найти по имени
 * и как переключить членство. Он не редактор профиля: показывает имя,
 * аватарку и группы, больше о человеке здесь ничего не нужно.
 *
 * Права — `isAdminUser` на бэкенде. `user.isAdmin` только рисует раздел:
 * чужой запрос всё равно получит 403, и экран покажет тот же отказ.
 */
const auth = useAuthStore()
const isAdmin = computed(() => auth.user?.isAdmin === true)

const groups = ref<CommunityGroup[]>([])
const members = ref<CommunityMember[]>([])
const isLoading = ref(false)
const error = ref<string | null>(null)

/** Поиск: пустой результат отличается от «ещё не искали». */
const searchQuery = ref('')
const searchResults = ref<CommunityMember[] | null>(null)
const isSearching = ref(false)
const searchError = ref<string | null>(null)

/** Какая кнопка сейчас работает: `memberId:code`, чтобы не гасить все. */
const pendingKey = ref<string | null>(null)

onMounted(() => {
  if (isAdmin.value) void load()
})

function problemText(problem: unknown, fallback: string): string {
  return problem instanceof ApiError ? problem.message : fallback
}

async function load(): Promise<void> {
  if (isLoading.value) return

  isLoading.value = true
  error.value = null

  try {
    const data = await getCommunity()
    groups.value = data.groups
    members.value = data.members
  } catch (problem) {
    error.value = problemText(problem, 'Не удалось загрузить сообщество')
  } finally {
    isLoading.value = false
  }
}

/** Поиск запускается кнопкой или Enter: на каждую букву запрос не нужен. */
async function runSearch(): Promise<void> {
  const query = searchQuery.value.trim()
  if (query.length < 2 || isSearching.value) return

  isSearching.value = true
  searchError.value = null

  try {
    searchResults.value = await searchCommunityPeople(query)
  } catch (problem) {
    searchResults.value = []
    searchError.value = problemText(problem, 'Не удалось найти людей')
  } finally {
    isSearching.value = false
  }
}

function groupTitle(code: string): string {
  return groups.value.find((group) => group.code === code)?.title ?? code
}

function hasGroup(member: CommunityMember, code: string): boolean {
  return member.groups.includes(code)
}

function actionLabel(member: CommunityMember, group: CommunityGroup): string {
  return hasGroup(member, group.code)
    ? `Отозвать «${group.title}»`
    : `Назначить «${group.title}»`
}

/**
 * Назначить или отозвать группу. После успеха перечитываем список и,
 * если поиск открыт, повторяем его: иначе у найденного человека осталась
 * бы старая подсказка, а список участников уже обновился.
 */
async function toggleGroup(member: CommunityMember, group: CommunityGroup): Promise<void> {
  const key = `${member.id}:${group.code}`
  if (pendingKey.value !== null) return

  pendingKey.value = key
  error.value = null
  searchError.value = null

  try {
    if (hasGroup(member, group.code)) {
      await revokeCommunityGroup(member.id, group.code)
    } else {
      await assignCommunityGroup(member.id, group.code)
    }

    await load()
    if (searchResults.value !== null) await runSearch()
  } catch (problem) {
    const text = problemText(problem, 'Не удалось изменить группу')

    if (searchResults.value !== null) searchError.value = text
    else error.value = text
  } finally {
    pendingKey.value = null
  }
}
</script>

<template>
  <main>
    <h1 class="text-2xl font-bold text-text">Географическое сообщество</h1>

    <template v-if="isAdmin">
      <p class="mt-2 max-w-2xl text-sm text-muted">
        Кто уточняет координаты объектов (картографы) и кто добавляет новые
        объекты (исследователи). Группа — это право: бэкенд проверяет её при
        каждом действии, поэтому снятие действует сразу.
      </p>

      <p v-if="error" class="mt-3 text-sm text-red-600" data-test="community-error">
        {{ error }}
      </p>

      <section class="mt-6 max-w-2xl" data-test="community-search">
        <h2 class="text-lg font-semibold text-text">Найти человека</h2>
        <p class="mt-1 text-sm text-muted">
          Введите хотя бы две буквы имени. Поиск идёт по имени профиля, а не
          по почте: почту админка не показывает.
        </p>

        <div class="mt-2 flex flex-wrap gap-2">
          <input
            v-model="searchQuery"
            type="search"
            maxlength="50"
            placeholder="Например, Борис"
            class="min-w-0 flex-1 rounded-xl border border-border bg-field px-3 py-2 text-base text-text transition-colors focus:border-primary focus:outline-none"
            data-test="community-search-input"
            @keyup.enter="runSearch"
          />
          <button
            type="button"
            class="cursor-pointer rounded-lg border border-primary px-3 py-1.5 text-sm font-medium text-primary transition-colors hover:bg-primary/5 disabled:opacity-60"
            :disabled="isSearching || searchQuery.trim().length < 2"
            data-test="community-search-submit"
            @click="runSearch"
          >
            {{ isSearching ? 'Ищем…' : 'Найти' }}
          </button>
        </div>

        <p
          v-if="searchError"
          class="mt-2 text-sm text-red-600"
          data-test="community-search-error"
        >
          {{ searchError }}
        </p>

        <ul
          v-if="searchResults !== null"
          class="mt-3 space-y-2"
          data-test="community-search-results"
        >
          <li
            v-for="person in searchResults"
            :key="person.id"
            class="rounded-xl border border-border bg-surface p-3"
            data-test="community-search-result"
          >
            <div class="flex items-center gap-2">
              <UserAvatar :src="person.avatarUrl" :size="32" :alt="person.displayName" />
              <span class="min-w-0 flex-1 truncate text-sm text-text">
                {{ person.displayName }}
              </span>
            </div>

            <div class="mt-2 flex flex-wrap gap-2">
              <button
                v-for="group in groups"
                :key="group.code"
                type="button"
                class="cursor-pointer rounded-lg border px-2 py-1 text-xs transition-colors disabled:opacity-60"
                :class="
                  hasGroup(person, group.code)
                    ? 'border-primary bg-primary/5 text-primary'
                    : 'border-border text-muted hover:border-primary hover:text-text'
                "
                :disabled="pendingKey !== null"
                :data-test="`community-toggle-${group.code}`"
                @click="toggleGroup(person, group)"
              >
                {{ actionLabel(person, group) }}
              </button>
            </div>
          </li>

          <li
            v-if="searchResults.length === 0"
            class="text-sm text-muted"
            data-test="community-search-empty"
          >
            Никого не нашли. Проверьте имя.
          </li>
        </ul>
      </section>

      <section class="mt-8 max-w-2xl" data-test="community-members">
        <div class="flex flex-wrap items-baseline justify-between gap-2">
          <h2 class="text-lg font-semibold text-text">Участники</h2>
          <button
            type="button"
            class="cursor-pointer text-sm text-muted underline decoration-border underline-offset-2 transition-colors hover:text-text"
            :disabled="isLoading"
            data-test="community-refresh"
            @click="load"
          >
            {{ isLoading ? 'Обновляем…' : 'Обновить' }}
          </button>
        </div>

        <p v-if="isLoading && members.length === 0" class="mt-2 text-sm text-muted">
          Загружаем…
        </p>

        <p
          v-else-if="members.length === 0"
          class="mt-2 text-sm text-muted"
          data-test="community-members-empty"
        >
          Пока никого: назначьте группу через поиск выше.
        </p>

        <ul v-else class="mt-2 space-y-2">
          <li
            v-for="person in members"
            :key="person.id"
            class="rounded-xl border border-border bg-surface p-3"
            data-test="community-member"
          >
            <div class="flex items-center gap-2">
              <UserAvatar :src="person.avatarUrl" :size="32" :alt="person.displayName" />
              <span class="min-w-0 flex-1 truncate text-sm text-text">
                {{ person.displayName }}
              </span>
              <span class="flex flex-wrap gap-1">
                <span
                  v-for="code in person.groups"
                  :key="code"
                  class="rounded-full bg-primary/10 px-2 py-0.5 text-xs text-primary"
                  data-test="community-member-group"
                >
                  {{ groupTitle(code) }}
                </span>
              </span>
            </div>

            <div class="mt-2 flex flex-wrap gap-2">
              <button
                v-for="group in groups"
                :key="group.code"
                type="button"
                class="cursor-pointer rounded-lg border px-2 py-1 text-xs transition-colors disabled:opacity-60"
                :class="
                  hasGroup(person, group.code)
                    ? 'border-primary bg-primary/5 text-primary'
                    : 'border-border text-muted hover:border-primary hover:text-text'
                "
                :disabled="pendingKey !== null"
                :data-test="`community-member-toggle-${group.code}`"
                @click="toggleGroup(person, group)"
              >
                {{ actionLabel(person, group) }}
              </button>
            </div>
          </li>
        </ul>
      </section>
    </template>

    <!--
      Не админу — тот же текст, что отвечает сервер. Адрес открыт, но делать
      здесь нечего; пустой список читался бы как «сломалось».
    -->
    <p v-else class="mt-3 text-sm text-red-600" data-test="community-forbidden">
      Раздел только для администратора.
    </p>
  </main>
</template>

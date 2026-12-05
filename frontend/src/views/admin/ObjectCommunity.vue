<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'

import {
  assignCommunityGroup,
  getCommunity,
  getCommunityHistory,
  revokeCommunityGroup,
  searchCommunityPeople,
  type CommunityGroup,
  type CommunityHistoryItem,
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

/**
 * История (05.12.2026).
 *
 * Грузится лениво: первый запрос — только когда секцию раскрыли. Экран
 * открывают ради состава, а история — справочная лента, которая растёт.
 * Курсор — id последней строки (не смещение): новое событие во время
 * листания не сдвигает страницу. Состояние «ещё не грузили» отдельное:
 * пустая история отличается от «запрос ещё не ушёл».
 */
const historyItems = ref<CommunityHistoryItem[]>([])
const historyLoaded = ref(false)
const historyLoading = ref(false)
const historyError = ref<string | null>(null)
const historyHasMore = ref(false)
const historyDetails = ref<HTMLDetailsElement | null>(null)

/** Названия групп в творительном падеже для строки «назначен …». */
const ROLE_BY_TITLE: Record<string, string> = {
  Картографы: 'картографом',
  Исследователи: 'исследователем',
}

/** Что человек сделал с объектом — глагол строки истории. */
const OBJECT_VERBS: Record<string, string> = {
  object_created: 'добавил объект',
  object_coordinates_refined: 'уточнил координаты',
  object_updated: 'изменил объект',
  object_deleted: 'удалил объект',
}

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
    resetHistoryAfterAction()
  } catch (problem) {
    const text = problemText(problem, 'Не удалось изменить группу')

    if (searchResults.value !== null) searchError.value = text
    else error.value = text
  } finally {
    pendingKey.value = null
  }
}

/** Первая страница истории — при первом раскрытии секции. */
async function loadHistory(): Promise<void> {
  if (historyLoading.value) return

  historyLoading.value = true
  historyError.value = null

  try {
    const data = await getCommunityHistory()
    historyItems.value = data.items
    historyHasMore.value = data.hasMore
    historyLoaded.value = true
  } catch (problem) {
    // Не отмечаем загруженной: закрыть и раскрыть снова — это повтор.
    historyError.value = problemText(problem, 'Не удалось загрузить историю')
  } finally {
    historyLoading.value = false
  }
}

/** Следующая страница: курсор — id последней строки на экране. */
async function loadMoreHistory(): Promise<void> {
  if (historyLoading.value || !historyHasMore.value) return

  const last = historyItems.value.at(-1)
  if (last === undefined) return

  historyLoading.value = true
  historyError.value = null

  try {
    const data = await getCommunityHistory(last.id)
    historyItems.value = [...historyItems.value, ...data.items]
    historyHasMore.value = data.hasMore
  } catch (problem) {
    historyError.value = problemText(problem, 'Не удалось загрузить историю')
  } finally {
    historyLoading.value = false
  }
}

function onHistoryToggle(event: Event): void {
  const target = event.target as HTMLDetailsElement
  if (target.open && !historyLoaded.value) void loadHistory()
}

/**
 * После назначения или отзыва состав изменился — история устарела.
 * Если секция открыта, перечитываем её сразу; если закрыта, следующий
 * раскрытый показ загрузит свежую. Уже загруженная лента не остаётся
 * с прежним составом.
 */
function resetHistoryAfterAction(): void {
  if (!historyLoaded.value) return

  historyLoaded.value = false
  historyItems.value = []
  historyHasMore.value = false

  if (historyDetails.value?.open === true) void loadHistory()
}

function pad2(value: number): string {
  return String(value).padStart(2, '0')
}

/** «05.12.2026» — тот же числовой формат, что у дат «Следов». */
function formatHistoryDate(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''

  return `${pad2(date.getDate())}.${pad2(date.getMonth() + 1)}.${date.getFullYear()}`
}

function roleAssigned(groupTitle: string | null): string {
  if (groupTitle === null) return 'в группу'
  return ROLE_BY_TITLE[groupTitle] ?? `в группу «${groupTitle}»`
}

function objectVerb(event: string): string {
  return OBJECT_VERBS[event] ?? 'изменил справочник'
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

      <!--
        История (05.12.2026). Под участниками, свёрнута: экран открывают
        ради состава, а лента — справка. Ленивая загрузка при первом
        раскрытии; «Показать ещё» догружает по курсору.
      -->
      <section class="mt-8 max-w-2xl">
        <details
          ref="historyDetails"
          class="rounded-xl border border-border bg-surface"
          data-test="community-history"
          @toggle="onHistoryToggle"
        >
          <summary
            class="cursor-pointer select-none px-3 py-2 text-sm font-semibold text-text"
            data-test="community-history-summary"
          >
            История действий и назначений
          </summary>

          <div class="border-t border-border px-3 py-2">
            <p
              v-if="historyError"
              class="text-sm text-red-600"
              data-test="community-history-error"
            >
              {{ historyError }}
            </p>

            <p
              v-if="historyLoading && historyItems.length === 0"
              class="text-sm text-muted"
              data-test="community-history-loading"
            >
              Загружаем…
            </p>

            <p
              v-else-if="historyLoaded && historyItems.length === 0"
              class="text-sm text-muted"
              data-test="community-history-empty"
            >
              Пока пусто: действий картографов и исследователей ещё не было.
            </p>

            <template v-else-if="historyItems.length > 0">
              <ul class="flex flex-col" data-test="community-history-list">
                <li
                  v-for="item in historyItems"
                  :key="item.id"
                  class="flex flex-col gap-0.5 border-b border-border py-2 text-sm last:border-b-0"
                  data-test="community-history-item"
                >
                  <span class="text-xs text-muted">
                    {{ formatHistoryDate(item.createdAt) }}
                  </span>

                  <span class="text-text" data-test="community-history-text">
                    <template v-if="item.event === 'group_assigned'">
                      {{ item.targetName ?? 'Человек' }} назначен
                      {{ roleAssigned(item.groupTitle) }}
                      (админ: {{ item.actorName }})
                    </template>

                    <template v-else-if="item.event === 'group_revoked'">
                      {{ item.targetName ?? 'Человек' }}: группа
                      «{{ item.groupTitle ?? '…' }}» снята
                      (админ: {{ item.actorName }})
                    </template>

                    <template v-else>
                      {{ item.actorName }} {{ objectVerb(item.event) }}
                      <template v-if="item.objectName === null">объект</template>
                      <template v-else-if="item.objectId === null">
                        «{{ item.objectName }}»
                      </template>
                      <template v-else>
                        «<RouterLink
                          :to="{ path: '/objects', query: { object: item.objectId } }"
                          class="text-primary underline decoration-primary/40 underline-offset-2"
                          data-test="community-history-object"
                        >{{ item.objectName }}</RouterLink>»
                      </template>
                    </template>
                  </span>
                </li>
              </ul>

              <button
                v-if="historyHasMore"
                type="button"
                class="mt-2 cursor-pointer rounded-lg border border-primary px-3 py-1.5 text-sm font-medium text-primary transition-colors hover:bg-primary/5 disabled:opacity-60"
                :disabled="historyLoading"
                data-test="community-history-more"
                @click="loadMoreHistory"
              >
                {{ historyLoading ? 'Загружаем…' : 'Показать ещё' }}
              </button>
            </template>
          </div>
        </details>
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

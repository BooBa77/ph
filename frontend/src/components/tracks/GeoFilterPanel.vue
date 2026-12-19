<script setup lang="ts">
import { computed, ref, watch } from 'vue'

import { listUsersByIds, searchUsers, type UserSearchResult } from '@/api/users'
import UserAvatar from '@/components/ui/UserAvatar.vue'
import { geoPointIconSvg } from '@/components/tracks/geo-type-icons'
import { SKI_TYPE_CODE } from '@/utils/geo-tracks'
import type { GeoSeason, GeoType } from '@/types/geo'

/**
 * Фильтр «Троп» (16.12.2026; семантика выбора и сезонность — 17.12.2026;
 * сворачиваемые секции и «все» в заголовках — 18.12.2026).
 *
 * Три блока:
 * 1) сворачиваемые линейные типы; «все» — в заголовке справа;
 * 2) сворачиваемые точечные типы с SVG-иконками; «все» — там же;
 * 3) сворачиваемый «автор» — кнопка «мои» и выбранные люди с именами
 *    и аватарками.
 *
 * Семантика: отмеченный тип показывается, снятый скрыт; пустой набор
 * выбранных типов значит «не показывать ничего». Пустой набор авторов
 * по-прежнему значит «все авторы». У «Лыжни» рядом сезон: эта зима,
 * прошлая или все; список доступен только при отмеченной «Лыжне».
 * «Лыжня» в линейных последняя, а выпадающий сезон объединён с её
 * чекбоксом в одну строку. Компонент один на обычный и полноэкранный
 * режим страницы.
 */
const props = withDefaults(
  defineProps<{
    types: GeoType[]
    /** Выбранные коды типов; пусто — не показывать ничего. */
    modelValue: string[]
    /** Выбранные id авторов; пусто — все авторы. */
    authors?: string[]
    /** Сезон «Лыжни»: по умолчанию «эта зима». */
    skiSeason?: GeoSeason
    currentUser?: {
      id: string
      displayName: string
      avatarUrl?: string | null
    } | null
  }>(),
  {
    authors: () => [],
    skiSeason: 'current',
    currentUser: null,
  },
)

const emit = defineEmits<{
  (event: 'update:modelValue', value: string[]): void
  (event: 'update:authors', value: string[]): void
  (event: 'update:skiSeason', value: GeoSeason): void
}>()

const lineTypes = computed(() =>
  props.types.filter((type) => type.geometryKind === 'line'),
)
const pointTypes = computed(() =>
  props.types.filter((type) => type.geometryKind === 'point'),
)
const lineCodes = computed(() => lineTypes.value.map((type) => type.code))
const pointCodes = computed(() => pointTypes.value.map((type) => type.code))

/**
 * Линейные типы в порядке справочника, но «Лыжня» — последней: у неё
 * в общей строке ещё и выпадающий сезон, и в середине она рвёт ряд.
 */
const orderedLineTypes = computed(() => {
  const sorted = [...lineTypes.value].sort(
    (left, right) => left.sortOrder - right.sortOrder,
  )
  return [
    ...sorted.filter((type) => type.code !== SKI_TYPE_CODE),
    ...sorted.filter((type) => type.code === SKI_TYPE_CODE),
  ]
})

/**
 * Секция фильтра целиком скрывается/раскрывается; по умолчанию открыта.
 * Состояние можно задать снаружи: при открытии правки «Тропы» сворачивают
 * фильтр, чтобы форма оказалась на виду (19.12.2026).
 */
const open = defineModel<boolean>('open', { default: true })
/** Секции типов сворачиваются независимо друг от друга. */
const lineOpen = ref(true)
const pointOpen = ref(true)
/** Блок «автор» скрывается отдельно. */
const publishedOpen = ref(false)


const search = ref('')
const searching = ref(false)
const searchError = ref<string | null>(null)
const results = ref<UserSearchResult[]>([])
let searchRequest = 0

interface KnownUser {
  displayName: string
  avatarUrl: string | null
}

/** Выбранные люди: имя и аватарка, а не UUID. */
const knownUsers = ref<Record<string, KnownUser>>({})

function rememberUser(user: {
  id: string
  displayName: string
  avatarUrl?: string | null
}): void {
  knownUsers.value = {
    ...knownUsers.value,
    [user.id]: {
      displayName: user.displayName,
      avatarUrl: user.avatarUrl ?? null,
    },
  }
}

watch(
  () => props.currentUser,
  (user) => {
    if (user) rememberUser(user)
  },
  { immediate: true },
)

/**
 * Подтянуть имена и аватарки выбранных авторов по id.
 *
 * Нужно и после восстановления состояния из sessionStorage, и после
 * повторного открытия фильтра (второй экземпляр в полноэкранном режиме):
 * в состоянии храним только id, справочник людей в нём не копируем.
 */
async function resolveAuthors(ids: string[]): Promise<void> {
  const missing = ids.filter((id) => knownUsers.value[id] === undefined)
  if (missing.length === 0) return
  try {
    const users = await listUsersByIds(missing)
    for (const user of users) rememberUser(user)
  } catch {
    // Не удалось — хотя бы не показываем голый UUID как основное имя.
  }
}

watch(
  () => props.authors,
  (ids) => {
    void resolveAuthors(ids)
  },
  { immediate: true },
)

function toggleType(code: string): void {
  const next = props.modelValue.includes(code)
    ? props.modelValue.filter((item) => item !== code)
    : [...props.modelValue, code]
  emit('update:modelValue', next)
}

function groupState(codes: string[]): {
  checked: boolean
  partial: boolean
} {
  const selected = codes.filter((code) => props.modelValue.includes(code)).length
  return {
    checked: codes.length > 0 && selected === codes.length,
    partial: selected > 0 && selected < codes.length,
  }
}

const lineGroup = computed(() => groupState(lineCodes.value))
const pointGroup = computed(() => groupState(pointCodes.value))

function toggleGroup(codes: string[], checked: boolean): void {
  if (checked) {
    const merged = new Set([...props.modelValue, ...codes])
    emit('update:modelValue', [...merged])
  } else {
    const hidden = new Set(codes)
    emit(
      'update:modelValue',
      props.modelValue.filter((code) => !hidden.has(code)),
    )
  }
}

const seasonProxy = computed({
  get: () => props.skiSeason,
  set: (value: GeoSeason) => emit('update:skiSeason', value),
})

function isSkiType(type: GeoType): boolean {
  return type.code === SKI_TYPE_CODE
}

function typeIcon(type: GeoType): string | null {
  return geoPointIconSvg(type.icon, type.color, 18)
}

function addAuthor(
  id: string,
  name: string,
  avatarUrl: string | null = null,
): void {
  rememberUser({ id, displayName: name, avatarUrl })
  if (props.authors.includes(id)) return
  emit('update:authors', [...props.authors, id])
}

function removeAuthor(id: string): void {
  emit(
    'update:authors',
    props.authors.filter((item) => item !== id),
  )
}

function toggleMine(): void {
  if (!props.currentUser) return
  const id = props.currentUser.id
  if (props.authors.includes(id)) removeAuthor(id)
  else
    addAuthor(
      id,
      props.currentUser.displayName,
      props.currentUser.avatarUrl ?? null,
    )
}

/** Выбрать пользователя из результатов поиска. */
function pickUser(user: UserSearchResult): void {
  addAuthor(user.id, user.displayName, user.avatarUrl)
  results.value = []
  search.value = ''
}

async function runSearch(): Promise<void> {
  const query = search.value.trim()
  const seq = ++searchRequest
  searchError.value = null
  if (query.length < 2) {
    results.value = []
    searching.value = false
    return
  }
  searching.value = true
  try {
    const found = await searchUsers(query)
    if (seq !== searchRequest) return
    results.value = found
  } catch (error) {
    if (seq !== searchRequest) return
    results.value = []
    searchError.value =
      error instanceof Error ? error.message : 'Не удалось найти людей'
  } finally {
    if (seq === searchRequest) searching.value = false
  }
}

const selectedAuthorNames = computed(() =>
  props.authors.map((id) => ({
    id,
    name: knownUsers.value[id]?.displayName ?? id,
    avatarUrl: knownUsers.value[id]?.avatarUrl ?? null,
  })),
)

const mineSelected = computed(
  () =>
    props.currentUser !== null && props.authors.includes(props.currentUser.id),
)
</script>

<template>
  <section
    class="rounded-2xl border border-border bg-surface p-3"
    data-test="geo-filter"
  >
    <div class="flex flex-wrap items-center justify-between gap-2">
      <button
        type="button"
        class="inline-flex cursor-pointer items-center gap-1.5 text-sm font-semibold text-text"
        :aria-expanded="open"
        data-test="geo-filter-toggle"
        @click="open = !open"
      >
        <span>Фильтр</span>
        <span class="text-xs text-muted">{{ open ? '▾' : '▸' }}</span>
      </button>
    </div>

    <div v-if="open" class="mt-3 flex flex-col gap-3" data-test="geo-types">
      <!-- 1. Линейные типы: сворачиваемая секция, «все» — в заголовке справа. -->
      <details
        v-if="lineTypes.length > 0"
        :open="lineOpen"
        class="rounded-xl border border-border bg-bg/40 p-2"
        data-test="geo-filter-line"
        @toggle="lineOpen = ($event.target as HTMLDetailsElement).open"
      >
        <summary
          class="flex cursor-pointer select-none items-center justify-between gap-2 text-sm text-muted"
          data-test="geo-filter-line-toggle"
        >
          <span>Линейные</span>
          <label
            class="inline-flex cursor-pointer items-center gap-1.5 text-xs"
            data-test="geo-filter-line-group"
            @click.stop
          >
            <input
              type="checkbox"
              :checked="lineGroup.checked"
              :indeterminate.prop="lineGroup.partial"
              class="accent-primary"
              data-test="geo-filter-line-all"
              @click.stop
              @change="
                toggleGroup(
                  lineCodes,
                  ($event.target as HTMLInputElement).checked,
                )
              "
            />
            <span>все</span>
          </label>
        </summary>
        <div class="mt-2 flex flex-wrap items-center gap-2">
          <div
            v-for="type in orderedLineTypes"
            :key="type.code"
            class="inline-flex items-center gap-1.5 rounded-full border border-border px-2.5 py-1 text-sm text-text"
            :class="isSkiType(type) ? 'pr-1' : ''"
            :data-test="`geo-filter-line-item-${type.code}`"
          >
            <label class="inline-flex cursor-pointer items-center gap-1.5">
              <input
                type="checkbox"
                :checked="modelValue.includes(type.code)"
                class="accent-primary"
                :value="type.code"
                data-test="geo-type"
                @change="toggleType(type.code)"
              />
              <span
                class="inline-block h-2.5 w-2.5 rounded-full"
                :style="{ backgroundColor: type.color }"
              />
              <span>{{ type.name }}</span>
            </label>
            <select
              v-if="isSkiType(type)"
              v-model="seasonProxy"
              class="rounded-lg border border-border bg-field px-2 py-1 text-xs text-text outline-none focus:border-primary disabled:cursor-not-allowed disabled:opacity-50"
              :disabled="!modelValue.includes(type.code)"
              aria-label="Сезон лыжни"
              data-test="geo-filter-ski-season"
            >
              <option value="current">эта зима</option>
              <option value="previous">прошлая</option>
              <option value="all">все</option>
            </select>
          </div>
        </div>
      </details>

      <!-- 2. Точечные типы: сворачиваемая секция и SVG-иконки типов. -->
      <details
        v-if="pointTypes.length > 0"
        :open="pointOpen"
        class="rounded-xl border border-border bg-bg/40 p-2"
        data-test="geo-filter-point"
        @toggle="pointOpen = ($event.target as HTMLDetailsElement).open"
      >
        <summary
          class="flex cursor-pointer select-none items-center justify-between gap-2 text-sm text-muted"
          data-test="geo-filter-point-toggle"
        >
          <span>Точечные</span>
          <label
            class="inline-flex cursor-pointer items-center gap-1.5 text-xs"
            data-test="geo-filter-point-group"
            @click.stop
          >
            <input
              type="checkbox"
              :checked="pointGroup.checked"
              :indeterminate.prop="pointGroup.partial"
              class="accent-primary"
              data-test="geo-filter-point-all"
              @click.stop
              @change="
                toggleGroup(
                  pointCodes,
                  ($event.target as HTMLInputElement).checked,
                )
              "
            />
            <span>все</span>
          </label>
        </summary>
        <div class="mt-2 flex flex-wrap items-center gap-2">
          <label
            v-for="type in pointTypes"
            :key="type.code"
            class="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-border px-2.5 py-1 text-sm text-text"
          >
            <input
              type="checkbox"
              :checked="modelValue.includes(type.code)"
              class="accent-primary"
              :value="type.code"
              data-test="geo-type"
              @change="toggleType(type.code)"
            />
            <span
              v-if="typeIcon(type) !== null"
              class="inline-flex h-[18px] w-[18px] items-center justify-center"
              data-test="geo-type-icon"
              v-html="typeIcon(type)"
            />
            <span
              v-else
              class="inline-block h-2.5 w-2.5 rounded-full"
              :style="{ backgroundColor: type.color }"
            />
            <span>{{ type.name }}</span>
          </label>
        </div>
      </details>

      <!-- 3. «автор»: кнопка «мои» и выбор пользователей. -->
      <details
        :open="publishedOpen"
        class="rounded-xl border border-border bg-bg/40 p-2"
        data-test="geo-filter-published"
        @toggle="publishedOpen = ($event.target as HTMLDetailsElement).open"
      >
        <summary
          class="cursor-pointer select-none text-sm text-muted"
          data-test="geo-filter-published-toggle"
        >
          автор
        </summary>
        <div class="mt-2 flex flex-col gap-2">
          <div class="flex flex-wrap items-center gap-2">
            <button
              v-if="currentUser"
              type="button"
              class="cursor-pointer rounded-xl border px-3 py-1.5 text-sm font-medium transition-colors"
              :class="
                mineSelected
                  ? 'border-primary bg-primary text-white'
                  : 'border-primary text-primary hover:bg-primary/5'
              "
              :aria-pressed="mineSelected"
              data-test="geo-filter-mine"
              @click="toggleMine"
            >
              мои
            </button>
            <span v-if="authors.length === 0" class="text-xs text-muted">
              Авторы не выбраны — показываем всех
            </span>
          </div>

          <div
            v-if="selectedAuthorNames.length > 0"
            class="flex flex-wrap gap-1.5"
            data-test="geo-filter-authors-selected"
          >
            <span
              v-for="author in selectedAuthorNames"
              :key="author.id"
              class="inline-flex items-center gap-1.5 rounded-full border border-border bg-surface px-2 py-0.5 text-xs text-text"
              data-test="geo-filter-author-chip"
            >
              <UserAvatar
                :src="author.avatarUrl"
                :alt="author.name"
                :size="18"
              />
              <span>{{ author.name }}</span>
              <button
                type="button"
                class="cursor-pointer text-muted hover:text-danger"
                :aria-label="`Убрать автора ${author.name}`"
                :data-test="`geo-filter-author-remove-${author.id}`"
                @click="removeAuthor(author.id)"
              >
                ×
              </button>
            </span>
          </div>

          <label class="flex flex-col gap-1 text-xs text-muted">
            Найти пользователя
            <input
              v-model="search"
              type="search"
              placeholder="Имя (не короче двух букв)"
              class="rounded-xl border border-border bg-field px-3 py-2 text-sm text-text outline-none focus:border-primary"
              data-test="geo-filter-user-search"
              @input="runSearch"
            />
          </label>
          <p
            v-if="searching"
            class="text-xs text-muted"
            data-test="geo-filter-user-search-loading"
          >
            Ищу…
          </p>
          <p
            v-if="searchError"
            class="text-xs text-danger"
            data-test="geo-filter-user-search-error"
          >
            {{ searchError }}
          </p>
          <ul
            v-if="results.length > 0"
            class="flex flex-col gap-1"
            data-test="geo-filter-user-results"
          >
            <li v-for="user in results" :key="user.id">
              <button
                type="button"
                class="flex w-full cursor-pointer items-center justify-between rounded-lg border border-border px-2 py-1 text-left text-sm text-text hover:bg-primary/5"
                :data-test="`geo-filter-user-result-${user.id}`"
                @click="pickUser(user)"
              >
                <span>{{ user.displayName }}</span>
                <span v-if="authors.includes(user.id)" class="text-xs text-muted">
                  уже выбран
                </span>
              </button>
            </li>
          </ul>
        </div>
      </details>
    </div>
  </section>
</template>

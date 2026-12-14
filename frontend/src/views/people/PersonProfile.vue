<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'

import { openDirectConversation } from '@/api/conversations'
import { ApiError } from '@/api/errors'
import { listObjectsByAuthor } from '@/api/objects'
import { getPublicProfileSections, getPublicUser, type PublicProfileSections } from '@/api/users'
import CreatedObjectsList from '@/components/objects/CreatedObjectsList.vue'
import PersonDishes from '@/components/people/PersonDishes.vue'
import PersonTripList from '@/components/people/PersonTripList.vue'
import PersonTripMates from '@/components/people/PersonTripMates.vue'
import PersonAchievements from '@/components/people/PersonAchievements.vue'
import { PERSON_SECTIONS, type PersonSectionKey } from '@/components/layout/person-sections'
import UserAvatar from '@/components/ui/UserAvatar.vue'
import { useConversationsStore } from '@/stores/conversations'
import { useViewedPersonStore } from '@/stores/viewedPerson'
import type { GeoObject } from '@/types/trips'

/**
 * Публичный профиль человека: имя, город и «на сайте с».
 *
 * **Чего здесь нет и почему.** Ни аллергий, ни телефона: это личное,
 * и человек показывает его сам — в своём профиле. Чужой профиль отвечает
 * на вопрос «кто это», а не «что у него со здоровьем». Спортивный опыт
 * с 02.12.2026 — исключение: он стал разделом **«Достижения»** (заказчик),
 * но только заполненная его часть; см. ниже.
 *
 * **Переписка — кнопкой, а не вторым чатом** (01.12.2026; переделано
 * 02.12.2026 по замечанию заказчика). Раньше под карточкой стоял тот же
 * `ConversationThread`, что и на `/messages/:id`, и полная переписка была
 * видна в двух местах — «глаза разбегаются». Теперь здесь одна кнопка
 * **«Переписка»** со счётчиком непрочитанных сообщений в углу; она ведёт
 * на `/messages/:id` — единственный полный чат. Это не второй мессенджер:
 * лента, отправка, правка, удаление и «Прочитано» остались там, в одном
 * месте.
 *
 * **Пустой диалог не создаётся просмотром.** Кнопка ищет мой личный диалог
 * с этим человеком в общем сторе ленты. Диалога нет — `POST
 * /api/conversations/direct` заводит его по нажатию: это осознанное
 * действие «начать переписку», а не побочный эффект захода в профиль.
 * Сервер разрешает личный диалог с любым человеком (01.12.2026), поэтому
 * заявка на участие и общий поход здесь ничего не ограничивают.
 *
 * **Прочитанное не гасится профилем.** Раньше заход в профиль на 1440
 * отмечал чат прочитанным; теперь отметка происходит только на экране
 * переписки, куда человек пришёл сам.
 *
 * **Публичные разделы (02.12.2026, часть 6 переработки переписки).**
 * Кроме «Профиля» у чужого человека есть «Достижения», «Походы», «Общие
 * походы» и «Одногруппники» — те же пункты, что в колонке и гамбургере.
 * Это положительный список публичного, а не «мой минус личное»: ни сумм,
 * ни залога, ни аллергий, ни телефона, ни настроек здесь нет и быть
 * не может. Разделы — отдельные адреса (`/people/:id/achievements` и т. д.),
 * их рисует этот же компонент: шапка человека общая, меняется только
 * содержимое по `meta.personSection`.
 *
 * **«Достижения» — только заполненное** (заказчик, 02.12.2026). Человек
 * заполняет спортивный опыт у себя, гость видит разряды, категории,
 * инструкторские допущения, лицензию и особые достижения. Пустые строки
 * не рисуются, пустые секции скрываются целиком — это делает
 * `PersonAchievements`. С 03.12.2026 там же ниже — завершённые походы
 * человека («Активность в PeakHunter»): закрытый поход остаётся в списке,
 * но без имени цели.
 *
 * **«Кулинарная книга» (14.12.2026).** Опубликованные рецепты человека —
 * ещё один публичный раздел, но, в отличие от остальных, со своим запросом
 * `GET /users/:id/dishes`: книга может быть большой, а `public-sections`
 * уже тянет походы, достижения и одногруппников. Пункт меню появляется
 * только при `publishedDishesCount > 0`; сама страница показывает лишь
 * непустые группы.
 *
 * **Два запроса, а не один.** Профиль (`GET /users/:id`) и публичные
 * разделы (`GET /users/:id/public-sections`) грузятся отдельно: если
 * разделы не пришли, человек всё равно виден и переписка работает.
 * Секундная поломка второго запроса не должна закрывать страницу.
 *
 * Для себя (`isSelf`) показываем ссылку в свой профиль: человек часто
 * попадает сюда из участников похода и хочет поправить, что видно другим.
 */
const route = useRoute()

/**
 * Человек — в общем сторе, а не в локальном `ref`: тот же ответ нужен
 * сайдбару и мобильному меню, которые живут в каркасе (01.12.2026).
 */
const viewed = useViewedPersonStore()
const person = computed(() => viewed.person)

const router = useRouter()
const feed = useConversationsStore()

const isLoading = ref(true)
const error = ref<string | null>(null)

/** Открытие переписки: ждём `openDirect` и перехода, чтобы не мигать кнопкой. */
const isOpeningChat = ref(false)
const chatError = ref<string | null>(null)

/**
 * Мой личный диалог с этим человеком — из общего стора ленты.
 *
 * Ленту держит правая колонка (и мобильная панель), поэтому отдельный
 * запрос здесь не нужен. `peer` есть только у `direct`; у походного чата
 * его нет, и он сюда не попадёт.
 */
const chatRow = computed(
  () => feed.rows.find((row) => row.kind === 'direct' && row.peer?.id === person.value?.id) ?? null,
)

/** Счётчик в углу кнопки — непрочитанные сообщения, а не чаты. */
const chatUnread = computed(() => chatRow.value?.unreadCount ?? 0)

/** Публичные разделы: один ответ на «Походы», «Общие», «Одногруппников». */
const sections = ref<PublicProfileSections | null>(null)
const sectionsLoading = ref(false)
const sectionsError = ref<string | null>(null)

/**
 * Объекты, которые человек создал (06.12.2026).
 *
 * Заказчик: в чужом профиле — раздел «Объекты», тот же список, что
 * «Мои объекты» в разделе, и та же строка {дата + район + тип + название}.
 * Пункт меню виден только у того, кто что-то завёл (`objectsCount`
 * в профиле), но загружаем список отдельно и по требованию: `public-sections`
 * уже тянет походы, достижения и одногруппников, и складывать в него ещё
 * один список ради раздела, который открывают редко, — лишний вес каждому
 * заходу в профиль.
 */
const personObjects = ref<GeoObject[]>([])
const personObjectsLoading = ref(false)
const personObjectsError = ref<string | null>(null)

async function loadPersonObjects(id: string): Promise<void> {
  personObjectsLoading.value = true
  personObjectsError.value = null

  try {
    personObjects.value = await listObjectsByAuthor(id)
  } catch {
    personObjects.value = []
    personObjectsError.value = 'Не удалось загрузить объекты'
  } finally {
    personObjectsLoading.value = false
  }
}

/**
 * Открытый раздел. Берётся из маршрута, а не из клика: адрес — источник
 * правды, поэтому ссылку на «Одногруппников» можно дать и открыть заново.
 */
const section = computed<PersonSectionKey>(
  () => (route.meta.personSection as PersonSectionKey | undefined) ?? 'profile',
)

const sectionTitle = computed(
  () => PERSON_SECTIONS.find((item) => item.key === section.value)?.label ?? 'Профиль',
)

const MONTH_YEAR = new Intl.DateTimeFormat('ru-RU', { month: 'long', year: 'numeric' })

/** «На сайте с марта 2026 года». */
const memberSince = computed(() => {
  if (!person.value) return ''

  const date = new Date(person.value.createdAt)
  return Number.isNaN(date.getTime()) ? '' : MONTH_YEAR.format(date)
})

/**
 * «Переписка»: открыть существующий диалог или завести его и уйти на экран.
 *
 * `POST /conversations/direct` идемпотентен: повторное нажатие найдёт тот же
 * диалог. Создание пустого диалога здесь — осознанное действие человека,
 * а не следствие просмотра профиля.
 */
async function openChat(): Promise<void> {
  const target = person.value

  if (!target || isOpeningChat.value) return

  isOpeningChat.value = true
  chatError.value = null

  try {
    const conversation = chatRow.value ?? (await openDirectConversation(target.id))

    await router.push({ name: 'messages', params: { id: conversation.id } })
  } catch (problem) {
    chatError.value = problem instanceof ApiError ? problem.message : 'Не удалось открыть переписку'
  } finally {
    isOpeningChat.value = false
  }
}

async function loadSections(id: string) {
  sectionsLoading.value = true
  sectionsError.value = null

  try {
    sections.value = await getPublicProfileSections(id)
  } catch {
    sectionsError.value = 'Не удалось загрузить разделы профиля'
  } finally {
    sectionsLoading.value = false
  }
}

async function load(id: string) {
  isLoading.value = true
  error.value = null
  chatError.value = null
  sections.value = null
  sectionsError.value = null
  sectionsLoading.value = false
  // Объекты предыдущего человека не должны мелькнуть в разделе нового.
  personObjects.value = []
  personObjectsError.value = null

  // Сбрасываем предыдущего человека до запроса: при переходе от Анны
  // к Борису сайдбар не должен показывать Анну, пока грузится Борис.
  viewed.setPerson(null)

  try {
    viewed.setPerson(await getPublicUser(id))
  } catch (problem) {
    error.value =
      problem instanceof ApiError && problem.status === 404
        ? 'Человек не найден'
        : 'Не удалось загрузить профиль'
  } finally {
    isLoading.value = false
  }

  // Разделы — независимый второй запрос: без них страница остаётся живой.
  if (!error.value) void loadSections(id)
}

watch(
  () => route.params.id,
  (id) => {
    if (typeof id === 'string') void load(id)
  },
  { immediate: true },
)

/**
 * Раздел «Объекты» грузится при первом открытии и на смену человека.
 *
 * `immediate` нужен для прямого захода по ссылке `/people/:id/objects`:
 * маршрут уже знает раздел, а человека ещё нет — второй проход watcher
 * дозапустит загрузку, когда профиль придёт.
 */
watch(
  [() => section.value, () => person.value?.id],
  ([current, id]) => {
    if (current !== 'objects' || id === undefined) return
    if (personObjects.value.length > 0 || personObjectsLoading.value) return
    void loadPersonObjects(id)
  },
  { immediate: true },
)

/**
 * Страница ушла — каркас не должен хранить «того, кого смотрели»:
 * иначе следующий заход на `/people/:id` до ответа сервера показал бы
 * в сайдбаре предыдущего человека.
 */
onUnmounted(() => viewed.setPerson(null))
</script>

<template>
  <section data-test="person">
    <RouterLink
      :to="{ name: 'people' }"
      class="mb-4 inline-block text-sm text-muted underline transition-colors hover:text-text"
      data-test="person-back"
    >
      ← Контакты
    </RouterLink>

    <p v-if="isLoading" class="text-sm text-muted" data-test="person-loading">Загружаем профиль…</p>

    <p v-else-if="error" class="text-sm text-muted" data-test="person-error">{{ error }}</p>

    <div v-else-if="person" class="flex flex-col gap-4">
      <div class="flex items-center gap-4">
        <UserAvatar :src="person.avatarUrl" :alt="person.displayName" :size="96" />

        <div class="flex min-w-0 flex-col gap-1">
          <h1 class="truncate text-2xl font-bold text-text" data-test="person-name">
            {{ person.displayName }}
          </h1>

          <p v-if="person.location" class="text-sm text-text" data-test="person-location">
            {{ person.location }}
          </p>

          <p v-if="memberSince" class="text-sm text-muted" data-test="person-since">
            На сайте с {{ memberSince }}
          </p>
        </div>
      </div>

      <RouterLink
        v-if="person.isSelf"
        :to="{ name: 'profile-personal' }"
        class="self-start rounded-xl border border-border bg-surface px-3 py-2 text-sm text-text no-underline transition-colors hover:border-primary"
        data-test="person-self-link"
      >
        Это ты — открыть свой профиль
      </RouterLink>

      <!--
        «Переписка» — одна кнопка, а не второй чат (заказчик, 02.12.2026).
        Полная переписка живёт только на `/messages/:id`; счётчик в углу —
        непрочитанные сообщения этого диалога.
      -->
      <section
        v-if="section === 'profile' && !person.isSelf"
        class="mt-2 flex flex-col gap-2"
        data-test="person-chat"
      >
        <div class="flex flex-col items-start gap-2">
          <button
            type="button"
            class="relative flex cursor-pointer items-center gap-2 rounded-xl border border-border bg-surface px-4 py-2 text-sm font-medium text-text transition-colors hover:border-primary disabled:cursor-not-allowed disabled:opacity-60"
            :disabled="isOpeningChat"
            :aria-label="
              chatUnread > 0
                ? `Переписка с ${person.displayName}, непрочитанных сообщений: ${chatUnread}`
                : `Переписка с ${person.displayName}`
            "
            data-test="person-chat-open"
            @click="openChat"
          >
            Переписка

            <span
              v-if="chatUnread > 0"
              class="absolute -right-2 -top-2 min-w-5 rounded-full bg-primary px-1.5 py-0.5 text-center text-xs font-medium leading-4 text-white"
              data-test="person-chat-unread"
            >
              {{ chatUnread }}
            </span>
          </button>

          <p v-if="chatError" class="text-xs text-red-600" data-test="person-chat-error">
            {{ chatError }}
          </p>
        </div>
      </section>

      <section
        v-else-if="section !== 'profile'"
        class="mt-2 flex flex-col gap-2"
        :data-test="`person-section-${section}`"
      >
        <div class="flex flex-col gap-1">
          <h2 class="text-lg font-semibold text-text" data-test="person-section-title">
            {{ sectionTitle }}
          </h2>

          <p v-if="section === 'trips'" class="text-sm text-muted">
            Походы человека, видимые вам: публичные и те, где вы вместе.
          </p>
          <p v-else-if="section === 'shared-trips'" class="text-sm text-muted">
            Походы, в которых вы оба идёте.
          </p>
          <p v-else-if="section === 'trip-mates'" class="text-sm text-muted">
            С кем {{ person.displayName }} сходил в завершённый поход.
          </p>
          <p v-else-if="section === 'objects'" class="text-sm text-muted">
            Объекты, которые {{ person.displayName }} добавил в справочник.
          </p>
          <p v-else-if="section === 'dishes'" class="text-sm text-muted">
            Опубликованные рецепты {{ person.displayName }}. Любой рецепт можно взять себе
            копией.
          </p>
        </div>

        <!--
          «Объекты» (06.12.2026): тот же список и та же строка, что в секции
          «Мои объекты» раздела, — дата, район, тип, название. Список не
          зависит от `public-sections`: он грузится своим запросом, и поломка
          достижений с походами не должна закрывать его.
        -->
        <CreatedObjectsList
          v-if="section === 'objects'"
          :objects="personObjects"
          :loading="personObjectsLoading"
          :error="personObjectsError"
          empty="Этот человек пока не добавил ни одного объекта."
        />

        <!--
          «Кулинарная книга» (14.12.2026) — как и «Объекты», своим запросом:
          `public-sections` про рецепты ничего не знает, и падение достижений
          с походами не должно закрывать книгу.
        -->
        <PersonDishes
          v-if="section === 'dishes'"
          :person-id="person.id"
          :can-copy="!person.isSelf"
        />

        <!-- Раздел «Объекты» не ждёт `public-sections`: у него свой запрос. -->
        <p
          v-if="sectionsLoading && section !== 'objects' && section !== 'dishes'"
          class="text-sm text-muted"
          data-test="person-sections-loading"
        >
          Загружаем разделы…
        </p>

        <div
          v-else-if="sectionsError && section !== 'objects' && section !== 'dishes'"
          class="flex flex-col items-start gap-2"
          data-test="person-sections-error"
        >
          <p class="text-sm text-muted">{{ sectionsError }}</p>

          <button
            type="button"
            class="cursor-pointer rounded-xl border border-border bg-field px-3 py-2 text-sm text-text transition-colors hover:border-primary"
            data-test="person-sections-retry"
            @click="loadSections(person.id)"
          >
            Повторить
          </button>
        </div>

        <!--
          «Объекты» рисуются выше и своим запросом, поэтому общая ветка
          публичных разделов их не касается: иначе сюда проваливался бы
          `v-else` «Одногруппников» и под списком объектов висела бы чужая
          пустая подпись (поймано живьём 05.12.2026).
        -->
        <template v-else-if="sections && section !== 'objects' && section !== 'dishes'">
          <PersonTripList
            v-if="section === 'trips'"
            :trips="sections.trips"
            empty="Походов, видимых вам, нет."
          />

          <PersonTripList
            v-else-if="section === 'shared-trips'"
            :trips="sections.sharedTrips"
            :empty="
              person.isSelf
                ? 'Это твой профиль: общие походы бывают с другим человеком.'
                : 'Общих походов пока нет.'
            "
          />

          <PersonAchievements
            v-else-if="section === 'achievements'"
            :experience="sections.sportExperience"
            :activity-trips="sections.activityTrips"
            :traces="sections.traces"
          />

          <PersonTripMates
            v-else
            :mates="sections.tripMates"
            empty="Одногруппников пока нет: они появляются после совместного завершённого похода."
          />
        </template>
      </section>
    </div>
  </section>
</template>

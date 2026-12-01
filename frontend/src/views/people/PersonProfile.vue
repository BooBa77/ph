<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue'
import { RouterLink, useRoute } from 'vue-router'

import { ApiError } from '@/api/errors'
import { getPublicUser } from '@/api/users'
import ConversationThread from '@/components/messages/ConversationThread.vue'
import UserAvatar from '@/components/ui/UserAvatar.vue'
import { useViewedPersonStore } from '@/stores/viewedPerson'
import type { Conversation } from '@/types/conversations'

/**
 * Публичный профиль человека: имя, город и «на сайте с».
 *
 * **Чего здесь нет и почему.** Ни аллергий, ни спортивного опыта, ни
 * телефона: это личное, и человек показывает его сам — в своём профиле.
 * Чужой профиль отвечает на вопрос «кто это», а не «что у него со
 * здоровьем».
 *
 * **Переписка прямо в профиле** (01.12.2026, заказчик: «обмен сообщениями
 * между пользователями — чат с человеком прямо здесь в Профиле»).
 * Под карточкой стоит тот же `ConversationThread`, что и на экране
 * `/messages/:id`: компонент ищет мой личный диалог с этим человеком и
 * показывает его. Второго мессенджера нет — лента, отправка, правка,
 * удаление, «Прочитано», денежные карточки и живость одни и те же.
 * Кнопка «Написать сообщение» убрана по решению заказчика: чат и так
 * виден, дублировать действие незачем. У своего профиля переписки нет.
 *
 * **Короткая версия — последние 5 сообщений** (02.12.2026). Профиль не
 * история: показываем пять последних, без «Показать более ранние» и без
 * догрузки при прокрутке. Поле ввода остаётся — быстрое сообщение прямо
 * здесь; полная история открывается ссылкой **«Вся переписка»** →
 * `/messages/:id`, каноническим экраном для мобильника.
 *
 * **Пустой диалог не создаётся просмотром.** `ConversationThread` ищет
 * существующий диалог в `GET /api/conversations`; если его не было,
 * показывает пустое состояние и поле ввода, а диалог заводится первым
 * отправленным сообщением. Иначе каждый заход в чужой профиль оставлял бы
 * пустую строку в базе.
 *
 * **Прочитанное — только когда чат виден.** На 1440 блок виден сразу, на
 * 390 он ниже карточки: заход в профиль не должен гасить непрочитанное,
 * которое человек ещё не видел. Это режим `readOnVisible` компонента.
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

const isLoading = ref(true)
const error = ref<string | null>(null)

/** id найденного диалога — для ссылки «Вся переписка». */
const chatId = ref<string | null>(null)

const MONTH_YEAR = new Intl.DateTimeFormat('ru-RU', { month: 'long', year: 'numeric' })

/** «На сайте с марта 2026 года». */
const memberSince = computed(() => {
  if (!person.value) return ''

  const date = new Date(person.value.createdAt)
  return Number.isNaN(date.getTime()) ? '' : MONTH_YEAR.format(date)
})

/** Компонент переписки сам ищет диалог; наверх отдаёт найденный или новый. */
function onChat(conversation: Conversation | null): void {
  chatId.value = conversation?.id ?? null
}

async function load(id: string) {
  isLoading.value = true
  error.value = null
  chatId.value = null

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
}

watch(
  () => route.params.id,
  (id) => {
    if (typeof id === 'string') void load(id)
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

    <p v-if="isLoading" class="text-sm text-muted" data-test="person-loading">
      Загружаем профиль…
    </p>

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
        Короткая переписка — последние 5 сообщений без истории
        (02.12.2026). Кнопки «Написать сообщение» нет: поле ввода уже
        здесь. Ссылка «Вся переписка» ведёт на полный экран `/messages/:id`.
      -->
      <section
        v-if="!person.isSelf"
        class="mt-2 flex flex-col gap-2"
        data-test="person-chat"
      >
        <div class="flex flex-wrap items-baseline justify-between gap-2">
          <h2 class="text-lg font-semibold text-text">Переписка</h2>

          <RouterLink
            v-if="chatId"
            :to="{ name: 'messages', params: { id: chatId } }"
            class="text-sm text-muted underline underline-offset-2 transition-colors hover:text-text"
            data-test="person-chat-open"
          >
            Вся переписка
          </RouterLink>
        </div>

        <ConversationThread
          :peer-user-id="person.id"
          :page-size="5"
          :show-history="false"
          read-on-visible
          list-class="max-h-[50vh] md:max-h-[420px]"
          @update:conversation="onChat"
        />
      </section>
    </div>
  </section>
</template>

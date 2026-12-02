<script setup lang="ts">
import { ref } from 'vue'

import ConversationSection from '@/components/messages/ConversationSection.vue'
import HomeFooter from '@/components/layout/HomeFooter.vue'
import { useAuthStore } from '@/stores/auth'
import { useConversationsStore } from '@/stores/conversations'

/**
 * Главная — приветствие и, до `xl`, секция «Сообщения» (02.12.2026).
 *
 * Заказчик: конверт в углу на телефоне мешает, когда всё прочитано.
 * Поэтому прочитанные диалоги живут здесь, на Главной, — секция доступна
 * всегда, даже без непрочитанных. На десктопе её нет (`xl:hidden`): там
 * тот же список стоит правой колонкой, второй был бы дублем.
 *
 * Разметку и поведение строки не копируем: это тот же
 * `ConversationSection`, что в колонке и мобильной панели, данные — общий
 * стор переписки. Раскрыта одна строка за раз, как везде.
 */
const auth = useAuthStore()
const feed = useConversationsStore()

const expandedChatId = ref<string | null>(null)

function expandChat(id: string): void {
  expandedChatId.value = expandedChatId.value === id ? null : id
}
</script>

<template>
  <!--
    Внешний контейнер (ширина, отступы) даёт общий каркас приложения:
    здесь только содержимое главной. min-h и mt-auto у футера — чтобы
    кнопка установки стояла внизу, а не висела посреди пустой страницы.
  -->
  <main class="flex min-h-[70vh] flex-col">
    <h1 class="text-3xl font-bold text-text">PeakHunter</h1>

    <p v-if="auth.user" class="mt-4 text-muted">
      Привет, <strong class="text-text">{{ auth.user.displayName }}</strong
      >!
    </p>

    <!--
      Только до 1280: на десктопе «Сообщения» уже стоят правой колонкой.
      Секция не зависит от непрочитанного — прочитанные диалоги тоже видны.
    -->
    <section
      v-if="auth.user"
      class="mt-6 xl:hidden"
      data-test="home-messages"
    >
      <ConversationSection
        :rows="feed.envelope"
        :open="true"
        :expanded-id="expandedChatId"
        test-prefix="home-messages"
        @expand="expandChat"
      />
    </section>

    <HomeFooter />
  </main>
</template>

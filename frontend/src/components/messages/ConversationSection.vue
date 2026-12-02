<script setup lang="ts">
import { computed } from 'vue'

import SidebarIcon from '@/components/ui/SidebarIcon.vue'
import ConversationRailRow from '@/components/messages/ConversationRailRow.vue'
import type { Conversation } from '@/types/conversations'
import { envelopeConversations, unreadChatsOf } from '@/utils/conversations'

/**
 * Раздел «Сообщения» правой колонки — «конвертик» (02.12.2026).
 *
 * Заказчик: вместо отдельных карточек p2p — одна сворачиваемая секция
 * с иконкой конверта и счётчиком, внутри **все** личные диалоги, включая
 * прочитанные. Строка и есть уведомление; карточек-дублей нет.
 *
 * **Счётчик раздела — непрочитанные чаты**, у строки — число непрочитанных
 * сообщений. Это разные числа, и заказчик попросил не смешивать их.
 *
 * **Раскрытие и прочтение — в строке.** Свёрнутая строка не читает,
 * раскрытая и видимая — читает: иначе вся колонка прочиталась бы сама.
 * Правила живут в `ConversationRailRow`, потому что там же видимость,
 * быстрый ответ и отметка.
 *
 * Раскрыта одна строка на всю колонку — `expandedId` приходит сверху:
 * панель 352 px двух раскрытых не выдерживает, как и секции уведомлений.
 */
const props = withDefaults(
  defineProps<{
    rows: Conversation[]
    open: boolean
    expandedId: string | null
    /** Префикс `data-test`: у колонки `rail`, у мобильной панели `mobile-messages`. */
    testPrefix: string
    /** Мобильная панель уже называет раздел в шапке — второй заголовок лишний. */
    showHeader?: boolean
  }>(),
  { showHeader: true },
)

const emit = defineEmits<{ toggle: []; expand: [id: string] }>()

/**
 * Строки раздела: личные, без скрытых прочитанных.
 *
 * Фильтр здесь, а не только у родителя: скрытие правит строку в сторе,
 * и компонент обязан пересчитать список сам — иначе строка осталась бы
 * на экране до следующего перечитывания.
 */
const visibleRows = computed(() => envelopeConversations(props.rows))

/** Счётчик раздела — непрочитанные чаты, а не сообщения. */
const unreadChats = computed(() => unreadChatsOf(visibleRows.value))
</script>

<template>
  <section
    v-if="visibleRows.length > 0"
    class="flex flex-col gap-1 rounded-xl border border-border bg-surface p-2"
    :data-test="`${testPrefix}-section-messages`"
  >
    <div v-if="showHeader !== false" class="flex items-center gap-1">
      <button
        type="button"
        class="flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-lg px-1 py-1 text-left hover:bg-bg"
        :aria-expanded="open"
        :data-test="`${testPrefix}-toggle-messages`"
        @click="emit('toggle')"
      >
        <span class="shrink-0 text-xs text-muted" aria-hidden="true">
          {{ open ? '▾' : '▸' }}
        </span>

        <!-- Конверт — знак раздела: та же иконка, что у кнопки на мобиле. -->
        <span
          class="block h-4 w-4 shrink-0 text-muted"
          aria-hidden="true"
          data-test="messages-icon"
        >
          <SidebarIcon name="mail" />
        </span>

        <span class="min-w-0 truncate text-sm font-medium text-text">Сообщения</span>

        <span
          v-if="unreadChats > 0"
          class="shrink-0 rounded-full bg-primary px-2 py-0.5 text-xs font-medium text-white"
          :data-test="`${testPrefix}-count-messages`"
        >
          {{ unreadChats }}
        </span>
      </button>
    </div>

    <template v-if="open">
      <ConversationRailRow
        v-for="row in visibleRows"
        :key="row.id"
        :row="row"
        :expanded="expandedId === row.id"
        :test-prefix="testPrefix"
        @toggle="emit('expand', row.id)"
      />
    </template>
  </section>
</template>

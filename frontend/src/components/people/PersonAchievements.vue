<script setup lang="ts">
import { computed } from 'vue'

import type { PublicActivityTrip, PublicTraces } from '@/api/users'
import AchievementTripCard from '@/components/people/AchievementTripCard.vue'
import PersonTraces from '@/components/people/PersonTraces.vue'
import { useSectionOpen } from '@/composables/useSectionOpen'
import { TOURISM_DISCIPLINES, TOURISM_KINDS, type SportExperience } from '@/types/sportExperience'

/**
 * «Достижения» чужого человека — только чтение.
 *
 * Заказчик 02.12.2026: раздел доступен в гостевом режиме. Разница с моим
 * профилем одна — гость ничего не заполняет и не видит пустого: строки
 * с `null` не рисуются, а секция, в которой не осталось ни одной строки,
 * скрывается целиком. Если пусто и там и там — короткая строка «пока нет»,
 * чтобы пункт меню не вёл в пустое место.
 *
 * **03.12.2026 — три доработки заказчика.** Подпись «Заполненное человеком:
 * разряды, категории и особые достижения» убрана: заголовок «Достижения»
 * говорит то же самое. Секции «Альпинизм и скайраннинг» и «Спортивный
 * туризм» стали сворачиваемыми (`useSectionOpen`) — состояние общее
 * с формой владельца. Ниже, за линией, появилась **«Активность
 * в PeakHunter»**: завершённые походы человека, свежие сверху. Закрытый
 * поход отсюда не исчезает — заказчик: «на диване не лежал, а где был
 * не ваше дело»; имя цели в таком случае скрыто (`AchievementTripCard`).
 *
 * Никаких новых полей здесь нет: показываем тот же спортивный опыт, что
 * человек заполняет у себя (`SportExperience`), плюс его походную историю
 * из того же ответа публичных разделов. Пищевые ограничения, аллергии
 * и телефон в ответ не попадают.
 *
 * **05.12.2026.** «Активность» стала сворачиваемой, под ней — «Следы»
 * (`PersonTraces`), но только когда они есть: пустую секцию гость
 * не видит, как и пустые строки разрядов.
 */
const props = defineProps<{
  /** Спортивный опыт человека. `null` — ничего не заполнял. */
  experience: SportExperience | null
  /** Завершённые походы человека, где он шёл. Свежие сверху. */
  activityTrips: PublicActivityTrip[]
  /** «Следы»: места из походов и отметок, уже по районам и типам. */
  traces: PublicTraces
}>()

/** Свёрнутость секций — тот же ключ, что у формы владельца. */
const { isOpen: isSectionOpen, onToggle: onSectionToggle } = useSectionOpen(
  'ph.achievements.sections.open',
)

/** Строка витрины: подпись слева и значение справа. */
interface AchievementRow {
  label: string
  value: string
  /** Ссылка на лицензию — единственное значение, которое ведёт наружу. */
  href?: string
}

/** «Особое достижение» — та же подпись, что в форме владельца. */
const ACHIEVEMENT_LABEL = 'Особое достижение'

/**
 * Добавить строку, если значение есть.
 *
 * Пустое — не показываем: это и есть правило «гость видит только
 * заполненное». Галочки-булевы приходят `false`, у них строка тоже не нужна.
 */
function push(
  rows: AchievementRow[],
  label: string,
  value: string | null | undefined,
  href?: string,
) {
  if (!value) return

  rows.push(href ? { label, value, href } : { label, value })
}

const alpinismRows = computed<AchievementRow[]>(() => {
  const alpinism = props.experience?.alpinism
  const rows: AchievementRow[] = []

  if (!alpinism) return rows

  push(rows, 'Разряд или звание', alpinism.rank)
  push(rows, 'Наивысшая категория в качестве участника', alpinism.maxParticipation)
  push(rows, 'Наивысшая категория в качестве руководителя', alpinism.maxLeadership)
  push(rows, 'Жетон «Спасение в горах»', alpinism.rescueToken ? 'есть' : null)
  push(rows, 'Инструктор-методист по альпинизму (ФАР)', alpinism.instructorMethodist)
  push(rows, 'Инструктор-проводник', alpinism.instructorGuide)

  const license = alpinism.instructorGuideLicense
  push(
    rows,
    'Лицензия госаттестации',
    license,
    // Ссылкой рисуем только настоящий адрес: в базе поле уже проверено,
    // но старые строки могли сохраниться до валидации, и `javascript:` или
    // просто текст не должны стать кликабельными.
    license?.startsWith('http') ? license : undefined,
  )

  push(
    rows,
    'Организатор детско-юношеского туризма (дополнительная профессиональная программа подготовки)',
    alpinism.youthTourismOrganizer ? 'да' : null,
  )
  push(
    rows,
    'Инструктор детско-юношеского туризма (дополнительное профессиональное образование)',
    alpinism.youthTourismInstructor ? 'да' : null,
  )
  push(rows, 'Скайраннинг: разряд', props.experience?.skyrunning.rank)

  for (const achievement of alpinism.achievements) {
    push(rows, ACHIEVEMENT_LABEL, achievement)
  }

  return rows
})

const tourismRows = computed<AchievementRow[]>(() => {
  const tourism = props.experience?.sportTourism
  const rows: AchievementRow[] = []

  if (!tourism) return rows

  push(rows, 'Разряд или звание', tourism.rank)

  for (const kind of TOURISM_KINDS) {
    const category = tourism.maxCategories[kind.key]
    push(rows, kind.label, category ? `${category} к.с.` : null)
  }

  for (const discipline of TOURISM_DISCIPLINES) {
    push(rows, discipline.label, tourism.disciplines[discipline.key])
  }

  for (const achievement of tourism.achievements) {
    push(rows, ACHIEVEMENT_LABEL, achievement)
  }

  return rows
})

const hasAchievements = computed(
  () => alpinismRows.value.length > 0 || tourismRows.value.length > 0,
)

const isEmpty = computed(
  () =>
    !hasAchievements.value &&
    props.activityTrips.length === 0 &&
    props.traces.total === 0,
)
</script>

<template>
  <div class="flex flex-col gap-1" data-test="person-achievements">
    <details
      v-if="alpinismRows.length > 0"
      :open="isSectionOpen('alpinism')"
      data-test="person-achievements-alpinism-details"
      @toggle="onSectionToggle('alpinism', $event)"
    >
      <summary
        class="flex cursor-pointer select-none items-center gap-2 text-base font-medium text-text"
      >
        <span class="shrink-0 text-xs text-muted" aria-hidden="true">
          {{ isSectionOpen('alpinism') ? '▾' : '▸' }}
        </span>
        <span data-test="person-achievements-alpinism">Альпинизм и скайраннинг</span>
      </summary>

      <dl class="mt-2">
        <div
          v-for="(row, index) in alpinismRows"
          :key="`alpinism-${index}`"
          class="flex flex-col gap-1 py-2 md:flex-row md:items-start md:gap-6"
          data-test="person-achievement-row"
        >
          <dt class="text-sm text-muted md:w-48 md:shrink-0">{{ row.label }}</dt>

          <dd class="min-w-0 break-words text-base text-text">
            <a
              v-if="row.href"
              :href="row.href"
              class="underline transition-colors hover:text-primary"
              target="_blank"
              rel="noopener noreferrer"
              data-test="person-achievement-link"
            >
              {{ row.value }}
            </a>
            <span v-else data-test="person-achievement-value">{{ row.value }}</span>
          </dd>
        </div>
      </dl>
    </details>

    <details
      v-if="tourismRows.length > 0"
      :open="isSectionOpen('tourism')"
      :class="alpinismRows.length > 0 ? 'mt-6 border-t border-border pt-6' : ''"
      data-test="person-achievements-tourism-details"
      @toggle="onSectionToggle('tourism', $event)"
    >
      <summary
        class="flex cursor-pointer select-none items-center gap-2 text-base font-medium text-text"
      >
        <span class="shrink-0 text-xs text-muted" aria-hidden="true">
          {{ isSectionOpen('tourism') ? '▾' : '▸' }}
        </span>
        <span data-test="person-achievements-tourism">Спортивный туризм</span>
      </summary>

      <dl class="mt-2">
        <div
          v-for="(row, index) in tourismRows"
          :key="`tourism-${index}`"
          class="flex flex-col gap-1 py-2 md:flex-row md:items-start md:gap-6"
          data-test="person-achievement-row"
        >
          <dt class="text-sm text-muted md:w-48 md:shrink-0">{{ row.label }}</dt>

          <dd class="min-w-0 break-words text-base text-text">
            <span data-test="person-achievement-value">{{ row.value }}</span>
          </dd>
        </div>
      </dl>
    </details>

    <!--
      «Активность в PeakHunter» — завершённые походы человека. Отделена
      линией от разрядов, как просил заказчик; закрытый поход остаётся
      здесь карточкой без цели и без ссылки. С 05.12.2026 секция
      сворачивается, как и у владельца профиля.
    -->
    <details
      v-if="activityTrips.length > 0"
      :open="isSectionOpen('activity')"
      :class="hasAchievements ? 'mt-8 border-t border-border pt-6' : ''"
      data-test="person-achievements-activity"
      @toggle="onSectionToggle('activity', $event)"
    >
      <summary
        class="flex cursor-pointer select-none items-center gap-2 text-base font-medium text-text"
      >
        <span class="shrink-0 text-xs text-muted" aria-hidden="true">
          {{ isSectionOpen('activity') ? '▾' : '▸' }}
        </span>
        <span>Активность в PeakHunter</span>
      </summary>

      <ul class="mt-2 flex flex-col gap-2">
        <li v-for="trip in activityTrips" :key="trip.id">
          <AchievementTripCard :trip="trip" />
        </li>
      </ul>
    </details>

    <!-- Гость видит «Следы» только когда они есть: пустая секция — не факт. -->
    <PersonTraces v-if="traces.total > 0" :traces="traces" />

    <p v-if="isEmpty" class="text-sm text-muted" data-test="person-achievements-empty">
      Достижений пока нет.
    </p>
  </div>
</template>

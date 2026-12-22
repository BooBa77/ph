<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'

import { getPublicProfileSections, type PublicActivityTrip, type PublicTraces } from '@/api/users'
import AchievementTripCard from '@/components/people/AchievementTripCard.vue'
import PersonTraces from '@/components/people/PersonTraces.vue'
import SelectField from '@/components/ui/SelectField.vue'
import EditableField from '@/components/ui/EditableField.vue'
import SportAchievementsField from '@/views/profile/sections/SportAchievementsField.vue'
import { useProfilePatch } from '@/composables/useProfilePatch'
import { useSectionOpen } from '@/composables/useSectionOpen'
import { useAuthStore } from '@/stores/auth'
import {
  ALPINISM_RANKS,
  INSTRUCTOR_GUIDE_RANKS,
  INSTRUCTOR_METHODIST_RANKS,
  MOUNTAIN_CATEGORIES,
  SKYRUNNING_RANKS,
  SPORT_ACHIEVEMENT_PLACEHOLDERS,
  TOURISM_CATEGORIES,
  TOURISM_DISCIPLINES,
  TOURISM_DISCIPLINE_RESULTS,
  TOURISM_KINDS,
  TOURISM_RANKS,
  type AlpinismRank,
  type InstructorGuideRank,
  type InstructorMethodistRank,
  type MountainCategory,
  type SkyrunningRank,
  type TourismCategory,
  type TourismDiscipline,
  type TourismDisciplineResult,
  type TourismKind,
  type TourismRank,
} from '@/types/sportExperience'

/**
 * Спортивный опыт — вкладка «Достижения» кабинета.
 *
 * Раньше жил внизу «Профиля»: девятнадцать списков растягивали страницу
 * так, что до возраста и аллергий приходилось листать экран-другой, а
 * «Профиль» переставал быть про себя сегодняшнего. Теперь это про то,
 * что человек прошёл, и лежит отдельно.
 *
 * С 02.12.2026 раздел называется «Достижения» (заказчик): к разрядам
 * и категориям добавились особые достижения — произвольное число строк
 * свободного текста в каждой секции. Адрес остался `/profile/sport`:
 * на него ведут ссылки, и переименование подписи не повод их ломать.
 *
 * **03.12.2026, замечания заказчика.** Секции «Альпинизм и скайраннинг»
 * и «Спортивный туризм» сворачиваются (`useSectionOpen`, состояние общее
 * с гостевым разделом). Ниже, за линией, — **«Моя активность
 * в PeakHunter»**: завершённые походы, где человек шёл, свежие сверху.
 * Данные для неё приходят тем же `public-sections`, что и гостю: одна
 * ручка — один порядок и один список, а не два расходящихся.
 *
 * **05.12.2026.** «Моя активность» тоже сворачивается, а под ней — «Следы»:
 * объекты из завершённых походов и ручных отметок, по районам и типам
 * (`PersonTraces`). Данные — тот же ответ, значит у себя и у гостя
 * одинаковые правила видимости закрытых походов.
 */
const auth = useAuthStore()
const { error, saveProfile } = useProfilePatch()

/** Свёрнутость секций — тот же ключ, что у гостевого раздела. */
const { isOpen: isSectionOpen, onToggle: onSectionToggle } = useSectionOpen(
  'ph.achievements.sections.open',
)

/**
 * Спортивный опыт. null — пользователь ещё ничего не заполнял:
 * строки в user_sport_experience нет, все списки показывают «— нет —».
 */
const experience = computed(() => auth.user?.sportExperience ?? null)
const alpinism = computed(() => experience.value?.alpinism ?? null)
const skyrunning = computed(() => experience.value?.skyrunning ?? null)
const tourism = computed(() => experience.value?.sportTourism ?? null)

// ─── Спортивный опыт ───
//
// Каждый обработчик шлёт только своё поле: PATCH на бэке частичный, и
// выбор в одном списке не должен стирать остальные значения.

async function saveAlpinismRank(value: AlpinismRank | null) {
  await saveProfile({ sportExperience: { alpinism: { rank: value } } })
}

async function saveAlpinismParticipation(value: MountainCategory | null) {
  await saveProfile({
    sportExperience: { alpinism: { maxParticipation: value } },
  })
}

async function saveAlpinismLeadership(value: MountainCategory | null) {
  await saveProfile({ sportExperience: { alpinism: { maxLeadership: value } } })
}

/** Жетон «Спасение в горах»: галочка, а не выпадающий список. */
async function saveRescueToken(value: boolean) {
  await saveProfile({ sportExperience: { alpinism: { rescueToken: value } } })
}

async function onRescueTokenChange(event: Event) {
  await saveRescueToken((event.target as HTMLInputElement).checked)
}

/** Инструктор-методист по альпинизму (ФАР). */
async function saveInstructorMethodist(value: InstructorMethodistRank | null) {
  await saveProfile({
    sportExperience: { alpinism: { instructorMethodist: value } },
  })
}

/** Инструктор-проводник: категория госаттестации. */
async function saveInstructorGuide(value: InstructorGuideRank | null) {
  await saveProfile({
    sportExperience: { alpinism: { instructorGuide: value } },
  })
}

/**
 * Ссылка на лицензию госаттестации. Пустая строка → null.
 *
 * Поле живёт в форме только при выбранной категории инструктора-проводника,
 * но в базе не зачищается вместе с ней: если категорию вернут, ссылка
 * окажется на месте.
 */
async function saveInstructorGuideLicense(value: string) {
  await saveProfile({
    sportExperience: {
      alpinism: { instructorGuideLicense: value === '' ? null : value },
    },
  })
}

/** Организатор детско-юношеского туризма. */
async function saveYouthOrganizer(value: boolean) {
  await saveProfile({
    sportExperience: { alpinism: { youthTourismOrganizer: value } },
  })
}

async function onYouthOrganizerChange(event: Event) {
  await saveYouthOrganizer((event.target as HTMLInputElement).checked)
}

/** Инструктор детско-юношеского туризма. */
async function saveYouthInstructor(value: boolean) {
  await saveProfile({
    sportExperience: { alpinism: { youthTourismInstructor: value } },
  })
}

async function onYouthInstructorChange(event: Event) {
  await saveYouthInstructor((event.target as HTMLInputElement).checked)
}

async function saveSkyrunningRank(value: SkyrunningRank | null) {
  await saveProfile({ sportExperience: { skyrunning: { rank: value } } })
}

async function saveTourismRank(value: TourismRank | null) {
  await saveProfile({ sportExperience: { sportTourism: { rank: value } } })
}

async function saveTourismCategory(kind: TourismKind, value: TourismCategory | null) {
  // Собираем объект, а не пишем computed-ключ в литерале: так тип
  // остаётся `Partial<Record<TourismKind, ...>>`, а не «любая строка».
  const maxCategories: Partial<Record<TourismKind, TourismCategory | null>> = {}
  maxCategories[kind] = value

  await saveProfile({ sportExperience: { sportTourism: { maxCategories } } })
}

async function saveTourismDiscipline(
  discipline: TourismDiscipline,
  value: TourismDisciplineResult | null,
) {
  const disciplines: Partial<Record<TourismDiscipline, TourismDisciplineResult | null>> = {}
  disciplines[discipline] = value

  await saveProfile({ sportExperience: { sportTourism: { disciplines } } })
}

/**
 * Особые достижения альпинизма и скайраннинга.
 *
 * Массив заменяет список целиком: строки добавляются и удаляются по одной,
 * а хранятся они одним значением — так «добавил и не сохранил» не оставляет
 * в базе полустрок.
 */
async function saveAlpinismAchievements(achievements: string[]) {
  await saveProfile({ sportExperience: { alpinism: { achievements } } })
}

/** Особые достижения спортивного туризма — тот же список, своя секция. */
async function saveTourismAchievements(achievements: string[]) {
  await saveProfile({ sportExperience: { sportTourism: { achievements } } })
}

// ─── Моя активность в PeakHunter ───
//
// Завершённые походы, где человек именно шёл: заказчик 03.12.2026 попросил
// показывать их в «Достижениях» ниже разрядов. Отдельный запрос не заводим:
// тот же `GET /users/:id/public-sections`, что отдаёт гостевой раздел, —
// так порядок, состав и правило «закрытая цель» у себя и у гостя совпадают.
const activityTrips = ref<PublicActivityTrip[]>([])

/**
 * «Следы» — объекты из завершённых походов и ручных отметок (05.12.2026).
 * Приходят тем же ответом, что активность: группировка по районам и типам
 * считается на сервере, здесь только показ.
 */
const traces = ref<PublicTraces>({ total: 0, routes: [], districts: [] })
const activityLoading = ref(true)
const activityError = ref<string | null>(null)

async function loadActivity(): Promise<void> {
  const id = auth.user?.id
  if (!id) {
    activityLoading.value = false
    return
  }

  activityLoading.value = true
  activityError.value = null

  try {
    const sections = await getPublicProfileSections(id)
    activityTrips.value = sections.activityTrips
    traces.value = sections.traces
  } catch {
    activityError.value = 'Не удалось загрузить активность и следы'
  } finally {
    activityLoading.value = false
  }
}

onMounted(loadActivity)
</script>

<template>
  <section>
    <h2 class="mb-2 text-xl font-semibold text-text">Достижения</h2>

    <p class="mb-2 text-sm text-muted">
      Заполняется по разрядным требованиям: отметь то, что уже выполнено. Особым достижением можно
      добавить то, чего в списках нет. Пустая строка списка — «нет».
    </p>

    <details
      :open="isSectionOpen('alpinism')"
      class="mt-8 border-t border-border pt-6"
      data-test="sport-section-alpinism"
      @toggle="onSectionToggle('alpinism', $event)"
    >
      <summary
        class="mb-2 flex cursor-pointer select-none items-center gap-2 text-base font-medium text-text"
      >
        <span class="shrink-0 text-xs text-muted" aria-hidden="true">
          {{ isSectionOpen('alpinism') ? '▾' : '▸' }}
        </span>
        <span>Альпинизм и скайраннинг</span>
      </summary>

      <div>
        <SelectField
          label="Разряд или звание"
          :model-value="alpinism?.rank ?? null"
          :options="ALPINISM_RANKS"
          @change="saveAlpinismRank"
        />

        <SelectField
          label="Наивысшая категория в качестве участника"
          :model-value="alpinism?.maxParticipation ?? null"
          :options="MOUNTAIN_CATEGORIES"
          @change="saveAlpinismParticipation"
        />

        <SelectField
          label="Наивысшая категория в качестве руководителя"
          :model-value="alpinism?.maxLeadership ?? null"
          :options="MOUNTAIN_CATEGORIES"
          @change="saveAlpinismLeadership"
        />

        <!--
        Жетон — галочка, а не список: «Спасение в горах» либо есть, либо нет.
        Подпись стоит прямо у галочки: отдельная колонка с тем же текстом
        слева дублировала его, а галочка выглядела подписью к чему-то ещё.
      -->
        <div class="py-3">
          <label class="flex cursor-pointer items-center gap-2 text-base text-text">
            <input
              type="checkbox"
              class="size-4 cursor-pointer accent-primary"
              :checked="alpinism?.rescueToken ?? false"
              @change="onRescueTokenChange"
            />
            <span>Жетон «Спасение в горах»</span>
          </label>
        </div>

        <SelectField
          label="Инструктор-методист по альпинизму (ФАР)"
          :model-value="alpinism?.instructorMethodist ?? null"
          :options="INSTRUCTOR_METHODIST_RANKS"
          @change="saveInstructorMethodist"
        />

        <SelectField
          label="Инструктор-проводник"
          :model-value="alpinism?.instructorGuide ?? null"
          :options="INSTRUCTOR_GUIDE_RANKS"
          @change="saveInstructorGuide"
        />

        <!--
        Ссылка на лицензию нужна только вместе с категорией
        инструктора-проводника: без неё это ссылка в никуда. Показываем
        поле ровно тогда, когда категория выбрана.
      -->
        <EditableField
          v-if="alpinism?.instructorGuide"
          label="Лицензия госаттестации"
          :model-value="alpinism.instructorGuideLicense ?? ''"
          :max-length="500"
          allow-empty
          placeholder="https://knd.gov.ru/license?id=…"
          @save="saveInstructorGuideLicense"
        />

        <div class="py-3">
          <label class="flex cursor-pointer items-center gap-2 text-base text-text">
            <input
              type="checkbox"
              class="size-4 cursor-pointer accent-primary"
              :checked="alpinism?.youthTourismOrganizer ?? false"
              @change="onYouthOrganizerChange"
            />
            <span>
              Организатор детско-юношеского туризма (дополнительная профессиональная программа
              подготовки)
            </span>
          </label>
        </div>

        <div class="py-3">
          <label class="flex cursor-pointer items-center gap-2 text-base text-text">
            <input
              type="checkbox"
              class="size-4 cursor-pointer accent-primary"
              :checked="alpinism?.youthTourismInstructor ?? false"
              @change="onYouthInstructorChange"
            />
            <span>
              Инструктор детско-юношеского туризма (дополнительное профессиональное образование)
            </span>
          </label>
        </div>

        <SelectField
          label="Скайраннинг: разряд"
          :model-value="skyrunning?.rank ?? null"
          :options="SKYRUNNING_RANKS"
          @change="saveSkyrunningRank"
        />

        <SportAchievementsField
          section="alpinism"
          :placeholder="SPORT_ACHIEVEMENT_PLACEHOLDERS.alpinism"
          :achievements="alpinism?.achievements ?? []"
          @save="saveAlpinismAchievements"
        />
      </div>
    </details>

    <details
      :open="isSectionOpen('tourism')"
      class="mt-8 border-t border-border pt-6"
      data-test="sport-section-tourism"
      @toggle="onSectionToggle('tourism', $event)"
    >
      <summary
        class="mb-2 flex cursor-pointer select-none items-center gap-2 text-base font-medium text-text"
      >
        <span class="shrink-0 text-xs text-muted" aria-hidden="true">
          {{ isSectionOpen('tourism') ? '▾' : '▸' }}
        </span>
        <span>Спортивный туризм</span>
      </summary>

      <div>
        <SelectField
          label="Разряд или звание"
          :model-value="tourism?.rank ?? null"
          :options="TOURISM_RANKS"
          @change="saveTourismRank"
        />
      </div>

      <p class="mt-4 mb-1 text-sm text-muted">
        Максимальные категории сложности пройденных походов по видам туризма:
      </p>

      <div>
        <SelectField
          v-for="kind in TOURISM_KINDS"
          :key="kind.key"
          :label="kind.label"
          :model-value="tourism?.maxCategories[kind.key] ?? null"
          :options="TOURISM_CATEGORIES"
          @change="saveTourismCategory(kind.key, $event)"
        />
      </div>

      <p class="mt-4 mb-1 text-sm text-muted">
        Выполненные нормативы в дисциплинах группы «дистанция»:
      </p>

      <div>
        <SelectField
          v-for="discipline in TOURISM_DISCIPLINES"
          :key="discipline.key"
          :label="discipline.label"
          :model-value="tourism?.disciplines[discipline.key] ?? null"
          :options="TOURISM_DISCIPLINE_RESULTS"
          @change="saveTourismDiscipline(discipline.key, $event)"
        />
      </div>

      <SportAchievementsField
        section="tourism"
        :placeholder="SPORT_ACHIEVEMENT_PLACEHOLDERS.tourism"
        :achievements="tourism?.achievements ?? []"
        @save="saveTourismAchievements"
      />
    </details>

    <p v-if="error" class="mt-4 text-sm text-red-600">
      {{ error }}
    </p>

    <!--
      «Моя активность в PeakHunter» — завершённые походы. Заказчик просил
      поставить секцию ниже разрядов и отделить линией; с 05.12.2026 она
      сворачивается, как разряды, и под ней идут «Следы». Закрытый поход
      здесь тоже есть, но без цели и без ссылки: участие — факт, место —
      нет.
    -->
    <details
      :open="isSectionOpen('activity')"
      class="mt-8 border-t border-border pt-6"
      data-test="sport-activity"
      @toggle="onSectionToggle('activity', $event)"
    >
      <summary
        class="flex cursor-pointer select-none items-center gap-2 text-base font-medium text-text"
      >
        <span class="shrink-0 text-xs text-muted" aria-hidden="true">
          {{ isSectionOpen('activity') ? '▾' : '▸' }}
        </span>
        <span>Моя активность в PeakHunter</span>
      </summary>

      <p v-if="activityLoading" class="mt-2 text-sm text-muted">Загружаем походы…</p>

      <p v-else-if="activityError" class="mt-2 text-sm text-red-600">
        {{ activityError }}
      </p>

      <p v-else-if="activityTrips.length === 0" class="mt-2 text-sm text-muted">
        Завершённых походов пока нет.
      </p>

      <ul v-else class="mt-2 flex flex-col gap-2">
        <li v-for="trip in activityTrips" :key="trip.id">
          <AchievementTripCard :trip="trip" />
        </li>
      </ul>
    </details>

    <PersonTraces :traces="traces" />
  </section>
</template>

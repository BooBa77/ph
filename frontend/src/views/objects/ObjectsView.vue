<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'

import { getObjectRelations, listObjectChildren, listObjectsByIds } from '@/api/objects'
import GeoObjectPicker from '@/components/ui/GeoObjectPicker.vue'
import UserAvatar from '@/components/ui/UserAvatar.vue'
import type {
  GeoObject,
  ObjectRelationPerson,
  ObjectRelationTrip,
  ObjectRelations,
} from '@/types/trips'
import { formatTripDate, tripDatesText } from '@/utils/tripDisplay'

/**
 * «Объекты» — справочник мест, куда идут в поход (03.12.2026).
 *
 * Заказчик: новый раздел сайдбара с иконкой заснеженной вершины. На странице
 * выбор объекта, затем карточка: тип, название, местоположение и ссылка на
 * «Природу Байкала». **Координаты нужны ради карты**, поэтому карта —
 * отдельный блок, а не строка в тексте.
 *
 * **Выбранный объект живёт в адресе** (`?object=<id>`), а не только в памяти:
 * ссылку на объект можно послать, а перезагрузка не сбрасывает карточку.
 * Читаем адрес и при заходе, и при «назад» — поэтому подписка на `route`,
 * а не одноразовый разбор при монтировании.
 *
 * **Точность показывается честно.** У сайта два источника координат: точные
 * GPS-точки (`exact`) и пересчёт со схемы района (`scheme`). Второе — ошибка
 * в сотни метров, и рисовать его как точное нельзя: в горах по такой точке
 * ходят не туда. Поэтому у приближения стоит «≈», подпись «по схеме сайта»
 * и карта на шаг шире.
 *
 * **Карта — nakarte.me во фрейме** (03.12.2026, выбор заказчика). Цифры
 * координат из карточки убраны: он сказал, что они не нужны, а нужна карта.
 * Свой движок не поднимаем: `iframe` с точкой в адресе не требует ни тайлов,
 * ни ключей. Ссылка «Открыть на nakarte.me» — на случай, если фрейм не
 * загрузился или нужен весь экран.
 *
 * **Район — это тоже объект.** Заказчик (03.12.2026): район в карточке должен
 * быть кликабельным и открывать свой объект. Переход по районам — это стек,
 * поэтому после него появляется «Назад»: вернуться к горе, с которой начали,
 * иначе путь «вершина → район → соседний район» становится тупиком. Выбор
 * через поиск начинает стек заново.
 *
 * **Описания и фотографии не копируются** — только факты (тип, имя, район,
 * координаты) и ссылка на источник. Отдельной подписи про источник нет:
 * замечание заказчика 03.12.2026 — достаточно ссылки «Открыть объект
 * на nature.baikal.ru».
 *
 * **Под карточкой — два списка (03.12.2026):** «Походы» — завершённые
 * походы, в чьи маршруты попадал объект, и «Бывалые туристы», которые там
 * побывали. Их считает сервер одним ответом
 * (`GET /api/objects/:id/relations`) и сам проверяет видимость похода:
 * приватный поход постороннему не придёт ни в одном из списков.
 * Списки — продолжение карточки, а не отдельный экран, поэтому живут под
 * ней и грузятся вместе с детьми.
 *
 * **Поход представляют участники, а не цель** (замечание 03.12.2026):
 * под объектом цель почти всегда совпадает с его именем, поэтому в строке
 * имена идущих людей, организатор первым. «Завершён» не пишется — других
 * походов в этом списке нет. Между участниками и датами — короткий маршрут,
 * если он заполнен: готовую строку без markdown и токенов отдаёт сервер.
 */
const route = useRoute()
const router = useRouter()

const selected = ref<GeoObject | null>(null)
const isLoading = ref(false)
const error = ref<string | null>(null)

/** Посещённые объекты: последний — тот, куда вернёт «Назад». */
const trail = ref<string[]>([])
const canGoBack = computed(() => trail.value.length > 0)

/** Дочерние объекты открытого родителя и состояние их загрузки. */
const children = ref<GeoObject[]>([])
const childrenLoaded = ref(false)
const expandedGroups = ref<Set<string>>(new Set())

/** Походы и люди вокруг открытого объекта — один ответ сервера. */
const relations = ref<ObjectRelations | null>(null)
const showAllTrips = ref(false)
const showAllPeople = ref(false)

/**
 * Сколько строк показывать в списке до «Показать все».
 *
 * У района бывает 877 детей (Тункинские Гольцы), а у популярной вершины
 * копятся сотни походов; рисовать всё сразу — значит отдать браузеру
 * тысячу кнопок ради карточки, которую пролистали насквозь. Десять —
 * порог, названный заказчиком и для детей, и для этих списков.
 */
const LIST_LIMIT = 10

/** Группы по типу: порядок задан бэкендом (тип, потом имя). */
const childGroups = computed(() => {
  const groups = new Map<string, GeoObject[]>()

  for (const child of children.value) {
    const list = groups.get(child.type)
    if (list) list.push(child)
    else groups.set(child.type, [child])
  }

  return [...groups].map(([type, objects]) => ({ type, objects }))
})

/**
 * Блок карты — только у листа. У района, хребта и любого другого родителя
 * карты нет: «район» — это не точка, а область, и фрейм с одной точкой
 * выдавал бы её за координату. Заказчик это подтвердил (03.12.2026).
 *
 * Пока дети не пришли, блок не рисуем вовсе: иначе у района на миг
 * появлялась бы «карта без координат», а потом прыгала в список детей.
 */
const showMapBlock = computed(
  () => childrenLoaded.value && children.value.length === 0,
)

/** Списки вокруг объекта: что пришло и сколько всего нашлось. */
const trips = computed(() => relations.value?.trips.items ?? [])
const tripsTotal = computed(() => relations.value?.trips.total ?? 0)
const people = computed(() => relations.value?.people.items ?? [])
const peopleTotal = computed(() => relations.value?.people.total ?? 0)

/** Первые десять строк, пока список не раскрыли целиком. */
const visibleTrips = computed(() =>
  showAllTrips.value ? trips.value : trips.value.slice(0, LIST_LIMIT),
)
const visiblePeople = computed(() =>
  showAllPeople.value ? people.value : people.value.slice(0, LIST_LIMIT),
)

/**
 * Пустые секции не рисуются вовсе: «Походы (0)» под каждой вершиной —
 * это шум. В списке походов только завершённые, в «Бывалых туристах» —
 * те, кто в них шёл; если объект был только в планах, не будет ни одной
 * секции.
 */
const hasRelations = computed(() => trips.value.length > 0 || people.value.length > 0)

/** Пара координат, если она есть: так дальше не приходится проверять дважды. */
const coordinates = computed(() => {
  const object = selected.value
  if (object?.latitude == null || object.longitude == null) return null
  return { lat: object.latitude, lng: object.longitude }
})

const hasCoordinates = computed(() => coordinates.value !== null)

/**
 * Карта — nakarte.me во фрейме (03.12.2026).
 *
 * Заказчик: цифры координат человеку не нужны, они искались ради карты;
 * способ — «попробовать фрейм с картой в секции объекта».
 *
 * Точка задаётся параметром `nktp=широта/долгота/имя` (путевая точка),
 * положение — `m=зум/широта/долгота`, контролы свернуть — `min=1/1/1/1`;
 * формат из https://docs.nakarte.me/hashParams.html. Слои не задаём: пусть
 * остаётся тот, что сайт показывает по умолчанию.
 *
 * **Приближение открываем на шаг шире.** Точка `scheme` ошибается на сотни
 * метров; масштаб 13 рисовал бы её как точную. Ширина карты — часть честной
 * пометки, а не украшение.
 */
const nakarteUrl = computed(() => {
  const point = coordinates.value
  const object = selected.value
  if (point === null || object === null) return null

  const zoom = object.coordSource === 'scheme' ? 12 : 13
  const name = encodeURIComponent(object.name)
  return `https://nakarte.me/#m=${zoom}/${point.lat}/${point.lng}&nktp=${point.lat}/${point.lng}/${name}&min=1/1/1/1`
})

async function loadObject(id: string, remember?: string): Promise<void> {
  isLoading.value = true
  error.value = null

  try {
    const found = await listObjectsByIds([id])
    selected.value = found[0] ?? null
    if (!found[0]) {
      error.value = 'Такого объекта нет в справочнике'
      return
    }

    if (remember !== undefined) trail.value = [...trail.value, remember]
  } catch {
    selected.value = null
    error.value = 'Не удалось загрузить объект'
  } finally {
    isLoading.value = false
  }
}

/** Id объекта из адреса: мусор в query — это «ничего не выбрано», не падение. */function objectIdFromQuery(): string | null {
  const value = route.query.object
  return typeof value === 'string' && value.length > 0 ? value : null
}

onMounted(() => {
  const id = objectIdFromQuery()
  if (id !== null) void loadObject(id)
})

watch(
  () => route.query.object,
  (value) => {
    const id = typeof value === 'string' && value.length > 0 ? value : null

    if (id === null) {
      selected.value = null
      error.value = null
      return
    }

    // Выбор уже показан — второй запрос за тем же объектом не нужен.
    if (selected.value?.id === id) return
    void loadObject(id)
  },
)

/**
 * Выбрали объект: показываем сразу и пишем id в адрес.
 *
 * `replace`, а не `push`: выбор объекта — это состояние экрана, а не шаг,
 * на который хочется возвращаться кнопкой «назад». Иначе десяток просмотров
 * превращает историю браузера в свалку.
 */
function choose(object: GeoObject): void {
  // Новый поиск — новая точка отсчёта: «Назад» вело бы в прошлую цепочку.
  trail.value = []
  selected.value = object
  error.value = null
  void router.replace({ query: { ...route.query, object: object.id } })
}

/**
 * Район в карточке — это объект справочника. Открываем его как обычный выбор,
 * но запоминаем, откуда пришли: район — родитель, а не сосед по списку.
 */
async function openParent(): Promise<void> {
  const current = selected.value
  if (current?.parentId == null || isLoading.value) return

  const parentId = current.parentId
  await loadObject(parentId, current.id)
  if (selected.value?.id !== parentId) return

  void router.replace({ query: { ...route.query, object: parentId } })
}

/** «Назад»: шаг по стеку районов, а не назад в истории браузера. */
async function goBack(): Promise<void> {
  const previous = trail.value.at(-1)
  if (previous === undefined || isLoading.value) return

  await loadObject(previous)
  if (selected.value?.id !== previous) return

  trail.value = trail.value.slice(0, -1)
  void router.replace({ query: { ...route.query, object: previous } })
}

/**
 * Дети грузятся на каждый выбор, а не при первом раскрытии: по их числу
 * решается, показывать ли карту. Запрос один и маленький; ответ у района
 * ещё и полезен сразу, без второго клика.
 *
 * Номер запроса отсекает гонку: если человек быстро переключил объект,
 * ответ на предыдущий не должен переписать детей текущего.
 */
let childrenRequest = 0

async function loadChildren(id: string): Promise<void> {
  const request = ++childrenRequest

  children.value = []
  childrenLoaded.value = false
  expandedGroups.value = new Set()

  try {
    const found = await listObjectChildren(id)
    if (request !== childrenRequest) return
    children.value = found
  } catch {
    // Дети — дополнение к карточке, а не её смысл: без них карта и ссылки
    // остаются, и падать в общую ошибку объекта из-за них нельзя.
    if (request !== childrenRequest) return
    children.value = []
  } finally {
    if (request === childrenRequest) childrenLoaded.value = true
  }
}

/**
 * Походы и люди грузятся на каждый выбор — параллельно с детьми.
 *
 * Ответ нужен сразу: это продолжение карточки, а не вкладка, которую
 * открывают вручную. Сбой не превращается в общую ошибку объекта — карточка
 * остаётся, просто без списков: объект важнее своей истории.
 *
 * Номер запроса отсекает гонку при быстром переключении: ответ на прошлый
 * объект не должен переписать списки текущего.
 */
let relationsRequest = 0

async function loadRelations(id: string): Promise<void> {
  const request = ++relationsRequest

  relations.value = null
  showAllTrips.value = false
  showAllPeople.value = false

  try {
    const found = await getObjectRelations(id)
    if (request !== relationsRequest) return
    relations.value = found
  } catch {
    if (request !== relationsRequest) return
    relations.value = null
  }
}

watch(
  () => selected.value?.id,
  (id) => {
    if (id === undefined) {
      children.value = []
      childrenLoaded.value = false
      relations.value = null
      return
    }

    void loadChildren(id)
    void loadRelations(id)
  },
)

function isGroupOpen(type: string): boolean {
  return expandedGroups.value.has(type)
}

/** Первые `LIST_LIMIT` детей, пока группу не раскрыли целиком. */
function visibleChildren(group: { type: string; objects: GeoObject[] }): GeoObject[] {
  return isGroupOpen(group.type) ? group.objects : group.objects.slice(0, LIST_LIMIT)
}

function toggleGroup(type: string): void {
  const next = new Set(expandedGroups.value)
  if (next.has(type)) next.delete(type)
  else next.add(type)
  expandedGroups.value = next
}

function toggleTrips(): void {
  showAllTrips.value = !showAllTrips.value
}

function togglePeople(): void {
  showAllPeople.value = !showAllPeople.value
}

/**
 * Подпись строки похода: только даты.
 *
 * «Завершён» убран замечанием заказчика 03.12.2026: список состоит только
 * из завершённых походов, и подпись повторяла бы это в каждой строке.
 * Поход без дат подписывается честно — «Без дат», а не пустым местом.
 */
function tripWhen(trip: ObjectRelationTrip): string {
  return tripDatesText(trip) || 'Без дат'
}

/**
 * Кого показывать в строке похода: имена участников, организатор первым.
 *
 * Цель под объектом почти всегда совпадает с его именем, поэтому поход
 * представляют люди (замечание заказчика 03.12.2026). Порядок уже задан
 * сервером: организатор первым, если он идёт, дальше по имени. Если
 * в завершённом походе почему-то не осталось идущих, остаётся имя цели —
 * пустая строка была бы хуже.
 */
function tripPeople(trip: ObjectRelationTrip): string {
  // `?? []` — на случай ответа из старого кеша: поле появилось вместе
  // с замечанием, и кешированный ответ без него не должен ронять карточку.
  const participants = trip.participants ?? []
  if (participants.length === 0) return trip.title
  return participants.map((participant) => participant.displayName).join(', ')
}

/** «Последний поход 14 ноября 2026 г.» — по дате человек и в списке. */
function lastTripText(person: ObjectRelationPerson): string {
  return `последний поход ${formatTripDate(person.lastTripAt)}`
}

/**
 * Переход к ребёнку. Это такой же шаг по справочнику, как район, поэтому
 * он кладётся в стек: «Назад» вернёт к родителю, а не выбросит в поиск.
 */
function openChild(child: GeoObject): void {
  const current = selected.value
  if (current === null) return

  selected.value = child
  error.value = null
  trail.value = [...trail.value, current.id]
  void router.replace({ query: { ...route.query, object: child.id } })
}

function clearSelection(): void {
  trail.value = []
  selected.value = null
  error.value = null
  void router.replace({ query: {} })
}
</script>

<template>
  <section data-test="objects">
    <h2 class="mb-2 text-xl font-semibold text-text">Объекты</h2>

    <p class="mb-4 max-w-2xl text-sm text-muted">
      Вершины, перевалы, скальники, озёра и реки Прибайкалья. Справочник взят
      с «Природы Байкала» из уважения к Вячеславу Петухину
    </p>

    <div class="mb-4 max-w-2xl">
      <GeoObjectPicker
        label="Найди объект"
        placeholder="Например, Мунку-Сардык"
        @select="choose"
      />
    </div>

    <p v-if="isLoading" class="text-sm text-muted" data-test="object-loading">Загружаем…</p>

    <p v-else-if="error" class="text-sm text-red-600" data-test="object-error">
      {{ error }}
    </p>

    <template v-else-if="selected">
      <article
        class="max-w-2xl rounded-2xl border border-border bg-surface p-4"
        data-test="object-card"
      >
        <button
          v-if="canGoBack"
          type="button"
          class="mb-3 inline-flex cursor-pointer items-center gap-1 rounded-lg text-sm text-muted transition-colors hover:text-text"
          data-test="object-back"
          @click="goBack"
        >
          <span aria-hidden="true">←</span> Назад
        </button>

        <div class="flex flex-wrap items-start justify-between gap-3">
          <div class="min-w-0">
            <p class="text-xs uppercase tracking-wide text-muted" data-test="object-type">
              {{ selected.type }}
            </p>
            <h3 class="mt-1 text-2xl font-semibold text-text" data-test="object-name">
              {{ selected.name }}
            </h3>
            <p
              v-if="selected.parentName"
              class="mt-1 text-sm text-muted"
              data-test="object-location"
            >
              Район:
              <button
                v-if="selected.parentId"
                type="button"
                class="cursor-pointer text-primary underline decoration-primary/40 underline-offset-2 transition-colors hover:decoration-primary"
                data-test="object-district"
                @click="openParent"
              >
                {{ selected.parentName }}
              </button>
              <span v-else>{{ selected.parentName }}</span>
            </p>
          </div>

          <button
            type="button"
            class="cursor-pointer rounded-lg border border-border px-2 py-1 text-xs text-muted transition-colors hover:border-primary hover:text-text"
            data-test="object-clear"
            @click="clearSelection"
          >
            Сменить
          </button>
        </div>

        <section v-if="children.length > 0" class="mt-4" data-test="object-children">
          <p class="text-xs uppercase tracking-wide text-muted">Внутри</p>

          <div class="mt-2 space-y-2">
            <details
              v-for="group in childGroups"
              :key="group.type"
              class="rounded-xl border border-border bg-bg"
              open
              data-test="object-child-group"
            >
              <summary
                class="cursor-pointer select-none px-3 py-2 text-sm font-medium text-text"
                data-test="object-child-group-title"
              >
                {{ group.type }} · {{ group.objects.length }}
              </summary>

              <ul class="px-2 pb-1">
                <li v-for="child in visibleChildren(group)" :key="child.id">
                  <button
                    type="button"
                    class="w-full cursor-pointer rounded-lg px-2 py-1.5 text-left text-sm text-primary underline decoration-primary/30 underline-offset-2 transition-colors hover:bg-surface hover:decoration-primary"
                    data-test="object-child"
                    @click="openChild(child)"
                  >
                    {{ child.name }}
                  </button>
                </li>
              </ul>

              <button
                v-if="group.objects.length > LIST_LIMIT"
                type="button"
                class="mb-2 ml-3 cursor-pointer text-xs text-muted underline decoration-border underline-offset-2 transition-colors hover:text-text"
                data-test="object-children-more"
                @click="toggleGroup(group.type)"
              >
                {{ isGroupOpen(group.type) ? 'Свернуть' : `Показать все (${group.objects.length})` }}
              </button>
            </details>
          </div>
        </section>

        <div v-if="showMapBlock" class="mt-4 rounded-xl border border-border bg-bg p-3">
          <p class="text-xs uppercase tracking-wide text-muted">На карте</p>

          <template v-if="hasCoordinates">
            <div
              class="mt-2 overflow-hidden rounded-lg border border-border bg-white"
              data-test="object-map"
            >
              <iframe
                :src="nakarteUrl ?? undefined"
                :title="`Карта: ${selected.name}`"
                class="block h-72 w-full border-0 sm:h-80"
                loading="lazy"
                referrerpolicy="no-referrer"
                allowfullscreen
                data-test="object-map-frame"
              />
            </div>

            <p
              v-if="selected.coordSource === 'scheme'"
              class="mt-2 text-sm text-amber-700"
              data-test="object-approx"
            >
              ≈ По схеме сайта — точность порядка сотни метров, для навигации
              не годится. Поэтому карта открыта шире.
            </p>

            <p class="mt-2">
              <a
                :href="nakarteUrl ?? '#'"
                target="_blank"
                rel="noopener noreferrer"
                class="text-sm text-primary underline decoration-primary/40 underline-offset-2"
                data-test="object-map-link"
              >
                Открыть на nakarte.me
              </a>
            </p>
          </template>

          <p v-else class="mt-1 text-sm text-muted" data-test="object-no-coordinates">
            Сайт координат для этого объекта не публикует.
          </p>
        </div>

        <p v-if="selected.url" class="mt-4">
          <a
            :href="selected.url"
            target="_blank"
            rel="noopener noreferrer"
            class="text-sm text-primary underline decoration-primary/40 underline-offset-2"
            data-test="object-source-link"
          >
            Открыть объект на nature.baikal.ru
          </a>
        </p>
      </article>

      <div v-if="hasRelations" class="mt-4 max-w-2xl space-y-4" data-test="object-relations">
        <section
          v-if="trips.length > 0"
          class="rounded-2xl border border-border bg-surface p-4"
          data-test="object-trips"
        >
          <p class="text-xs uppercase tracking-wide text-muted">Походы</p>

          <ul class="mt-2">
            <li v-for="trip in visibleTrips" :key="trip.id">
              <RouterLink
                :to="{ name: 'trip', params: { id: trip.id } }"
                class="flex flex-col gap-0.5 rounded-lg px-2 py-1.5 no-underline transition-colors hover:bg-bg"
                data-test="object-trip"
              >
                <span class="truncate text-sm text-primary" :title="tripPeople(trip)">
                  {{ tripPeople(trip) }}
                </span>
                <span
                  v-if="trip.routePreview"
                  class="truncate text-xs text-text"
                  :title="trip.routePreview"
                >
                  {{ trip.routePreview }}
                </span>
                <span class="text-xs text-muted">{{ tripWhen(trip) }}</span>
              </RouterLink>
            </li>
          </ul>

          <button
            v-if="tripsTotal > LIST_LIMIT"
            type="button"
            class="mt-1 cursor-pointer rounded-lg px-2 py-1 text-xs text-muted underline decoration-border underline-offset-2 transition-colors hover:text-text"
            data-test="object-trips-more"
            @click="toggleTrips"
          >
            {{ showAllTrips ? 'Свернуть' : `Показать все (${tripsTotal})` }}
          </button>

          <p
            v-if="showAllTrips && trips.length < tripsTotal"
            class="mt-1 px-2 text-xs text-muted"
            data-test="object-trips-partial"
          >
            Показаны первые {{ trips.length }} из {{ tripsTotal }}
          </p>
        </section>

        <section
          v-if="people.length > 0"
          class="rounded-2xl border border-border bg-surface p-4"
          data-test="object-people"
        >
          <p class="text-xs uppercase tracking-wide text-muted">Бывалые туристы</p>

          <ul class="mt-2">
            <li v-for="person in visiblePeople" :key="person.id">
              <RouterLink
                :to="{ name: 'person', params: { id: person.id } }"
                class="flex items-center gap-3 rounded-lg px-2 py-1.5 no-underline transition-colors hover:bg-bg"
                data-test="object-person"
              >
                <UserAvatar :src="person.avatarUrl" :alt="person.displayName" :size="32" />

                <span class="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span class="truncate text-sm text-primary">
                    {{ person.displayName }}
                  </span>
                  <span class="text-xs text-muted">
                    {{ lastTripText(person) }}
                  </span>
                </span>
              </RouterLink>
            </li>
          </ul>

          <button
            v-if="peopleTotal > LIST_LIMIT"
            type="button"
            class="mt-1 cursor-pointer rounded-lg px-2 py-1 text-xs text-muted underline decoration-border underline-offset-2 transition-colors hover:text-text"
            data-test="object-people-more"
            @click="togglePeople"
          >
            {{ showAllPeople ? 'Свернуть' : `Показать все (${peopleTotal})` }}
          </button>

          <p
            v-if="showAllPeople && people.length < peopleTotal"
            class="mt-1 px-2 text-xs text-muted"
            data-test="object-people-partial"
          >
            Показаны первые {{ people.length }} из {{ peopleTotal }}
          </p>
        </section>
      </div>
    </template>

    <div v-else class="max-w-2xl rounded-2xl border border-dashed border-border p-6" data-test="objects-empty">
      <p class="text-base font-medium text-text">Выбери объект</p>
      <p class="mt-1 text-sm text-muted">
        Начни вводить название в поле выше — например, «Мунку-Сардык» или «Витязь».
      </p>
    </div>
  </section>
</template>

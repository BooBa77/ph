<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'

import { listObjectsByIds } from '@/api/objects'
import GeoObjectPicker from '@/components/ui/GeoObjectPicker.vue'
import type { GeoObject } from '@/types/trips'

/**
 * «Объекты» — справочник мест, куда идут в поход (03.12.2026).
 *
 * Заказчик: новый раздел сайдбара с иконкой заснеженной вершины. На странице
 * выбор объекта, затем карточка: тип, название, местоположение и ссылка на
 * «Природу Байкала». **GPS-координаты — главное**, ради чего раздел и
 * делался, поэтому они вынесены отдельным блоком, а не спрятаны в строку.
 *
 * **Выбранный объект живёт в адресе** (`?object=<id>`), а не только в памяти:
 * ссылку на объект можно послать, а перезагрузка не сбрасывает карточку.
 * Читаем адрес и при заходе, и при «назад» — поэтому подписка на `route`,
 * а не одноразовый разбор при монтировании.
 *
 * **Точность показывается честно.** У сайта два источника координат: точные
 * GPS-точки (`exact`) и пересчёт со схемы района (`scheme`). Второе — ошибка
 * в сотни метров, и рисовать его как точное нельзя: в горах по такой точке
 * ходят не туда. Поэтому у приближения стоит «≈» и подпись «по схеме сайта».
 *
 * **Своей карты нет.** Раздел не рисует карту, а даёт координаты текстом и
 * ссылки на OSM и Яндекс.Карты: встроенная карта — отдельная инфраструктура,
 * а здесь нужны факты и переход, а не ещё один движок.
 *
 * **Описания и фотографии не копируются** — только факты (тип, имя, район,
 * координаты) и ссылка на источник. Подпись под карточкой это фиксирует.
 */
const route = useRoute()
const router = useRouter()

const selected = ref<GeoObject | null>(null)
const isLoading = ref(false)
const error = ref<string | null>(null)

/** Пара координат, если она есть: так дальше не приходится проверять дважды. */
const coordinates = computed(() => {
  const object = selected.value
  if (object?.latitude == null || object.longitude == null) return null
  return { lat: object.latitude, lng: object.longitude }
})

const hasCoordinates = computed(() => coordinates.value !== null)

/** Широта и долгота — шесть знаков: это точность исходных данных. */
const coordinatesText = computed(() => {
  const point = coordinates.value
  return point === null ? '' : `${point.lat.toFixed(6)}, ${point.lng.toFixed(6)}`
})

/** Ссылка на OSM с точкой и масштабом 13: район вершины, а не весь Байкал. */
const osmUrl = computed(() => {
  const point = coordinates.value
  if (point === null) return '#'
  return `https://www.openstreetmap.org/?mlat=${point.lat}&mlon=${point.lng}#map=13/${point.lat}/${point.lng}`
})

/** Яндекс ждёт `pt=долгота,широта` — порядок обратный привычному. */
const yandexUrl = computed(() => {
  const point = coordinates.value
  if (point === null) return '#'
  return `https://yandex.ru/maps/?pt=${point.lng},${point.lat}&z=13&l=map`
})

async function loadObject(id: string): Promise<void> {
  isLoading.value = true
  error.value = null

  try {
    const found = await listObjectsByIds([id])
    selected.value = found[0] ?? null
    if (!found[0]) error.value = 'Такого объекта нет в справочнике'
  } catch {
    selected.value = null
    error.value = 'Не удалось загрузить объект'
  } finally {
    isLoading.value = false
  }
}

/** Id объекта из адреса: мусор в query — это «ничего не выбрано», не падение. */
function objectIdFromQuery(): string | null {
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
  selected.value = object
  error.value = null
  void router.replace({ query: { ...route.query, object: object.id } })
}

function clearSelection(): void {
  selected.value = null
  error.value = null
  void router.replace({ query: {} })
}
</script>

<template>
  <section data-test="objects">
    <h2 class="mb-2 text-xl font-semibold text-text">Объекты</h2>

    <p class="mb-4 max-w-2xl text-sm text-muted">
      Вершины, перевалы, скальники, озёра и реки Прибайкалья — справочник мест,
      куда идут в поход. Координаты взяты с «Природы Байкала»; приближённые
      помечены.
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
              {{ selected.parentName }}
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

        <div class="mt-4 rounded-xl border border-border bg-bg p-3">
          <p class="text-xs uppercase tracking-wide text-muted">GPS-координаты</p>

          <template v-if="hasCoordinates">
            <p class="mt-1 font-mono text-lg text-text" data-test="object-coordinates">
              {{ coordinatesText }}
            </p>
            <p class="text-xs text-muted">широта, долгота · WGS 84</p>

            <p
              v-if="selected.coordSource === 'scheme'"
              class="mt-2 text-sm text-amber-700"
              data-test="object-approx"
            >
              ≈ По схеме сайта — точность порядка сотни метров, для навигации
              не годится.
            </p>
            <p v-else class="mt-2 text-sm text-green-700" data-test="object-exact">
              Точные GPS-координаты сайта.
            </p>

            <div class="mt-3 flex flex-wrap gap-2" data-test="object-map-links">
              <a
                :href="osmUrl"
                target="_blank"
                rel="noopener noreferrer"
                class="rounded-lg border border-border bg-white px-2 py-1 text-xs text-primary transition-colors hover:border-primary"
              >
                На карте OSM
              </a>
              <a
                :href="yandexUrl"
                target="_blank"
                rel="noopener noreferrer"
                class="rounded-lg border border-border bg-white px-2 py-1 text-xs text-primary transition-colors hover:border-primary"
              >
                На карте Яндекса
              </a>
            </div>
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

        <p class="mt-3 text-xs text-muted" data-test="object-source-note">
          Данные и ссылка: nature.baikal.ru
        </p>
      </article>
    </template>

    <div v-else class="max-w-2xl rounded-2xl border border-dashed border-border p-6" data-test="objects-empty">
      <p class="text-base font-medium text-text">Выбери объект</p>
      <p class="mt-1 text-sm text-muted">
        Начни вводить название в поле выше — например, «Мунку-Сардык» или «Витязь».
      </p>
    </div>
  </section>
</template>

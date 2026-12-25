<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'

import { geoPointIconHtml } from '@/components/tracks/geo-type-icons'
import { geoLineStyle } from '@/components/tracks/geo-line-style'
import type { GeoBbox, GeoFeature, GeoForkMarker } from '@/types/geo'

/**
 * Карта гео-объектов на Leaflet (15.12.2026; «Тропы» с 16.12.2026).
 *
 * Подложки — OpenStreetMap и OpenTopoMap с обязательной атрибуцией;
 * переключатель слоёв стандартный. Данные приходят снаружи (компонент не
 * ходит в API): страница запрашивает их по bbox и передаёт сюда список
 * объектов. Pan/zoom перечитывает — компонент сообщает новый bbox событием.
 *
 * Точки рисуются иконками типов в стиле Tabler (свои SVG по `icon`), а для
 * неизвестного/пустого имени — прежним цветным кружком; линии — полилиниями.
 * Толщина, пунктир и казинг линейных типов заданы в `geo-line-style.ts`,
 * цвет обычно приходит из справочника и может быть перекрыт там же. Клик по
 * объекту отдаёт его наверх для карточки. Ни рисования, ни редактирования
 * здесь нет.
 *
 * Полноэкранный режим с 16.12.2026 поднимает состояние на страницу:
 * карта только сообщает `toggle-fullscreen`, а фильтр и карточка в
 * полноэкранном режиме рисуются страницей поверх карты.
 */
const props = withDefaults(
  defineProps<{
    features: GeoFeature[]
    /** Трек, на который нужно перейти (ссылка из уведомления). */
    focus?: GeoFeature | null
    /** Точка из выбранной записи KMZ/KML: центрируем карту на ней. */
    focusPoint?: { lat: number; lng: number } | null
    /** Показать янтарное кольцо вокруг `focusPoint` (мини-карта узла). */
    focusPointMarker?: boolean
    /**
     * Черновые точки форм: номера секций. Заполненные (выбран тип) —
     * зелёные, остальные — красные; активная выделена янтарным кольцом.
     */
    draftPoints?: { lat: number; lng: number; filled?: boolean }[]
    /** Сегменты добавляемого трека: линия на карте до публикации. */
    draftLine?: { lat: number; lng: number }[][] | null
    /** Развилки треков в окне: X в круге, клик открывает карточку развилки. */
    forks?: GeoForkMarker[]
    /** id выбранной развилки: она выделена янтарным кольцом. */
    selectedFork?: string | null
    /** Индекс раскрытой секции черновой точки; `null` — все свёрнуты. */
    draftActiveIndex?: number | null
    /** Развёрнута ли карта страницей на весь экран. */
    fullscreen?: boolean
    /** Восстановленный центр и зум из состояния «Троп». */
    initialView?: { center: [number, number]; zoom: number } | null
    /** Выбранный объект: карточка открыта, на карте он красный и мигает. */
    selected?: GeoFeature | null
    /**
     * Мини-карта внутри секции точки (25.12.2026): ниже, без зума, выбора
     * слоёв и кнопки полного экрана; остальные жесты карты остаются.
     */
    mini?: boolean
  }>(),
  {
    focus: null,
    focusPoint: null,
    focusPointMarker: false,
    draftPoints: () => [],
    draftLine: null,
    forks: () => [],
    selectedFork: null,
    draftActiveIndex: null,
    fullscreen: false,
    initialView: null,
    selected: null,
    mini: false,
  },
)

const emit = defineEmits<{
  (event: 'bbox-change', bbox: GeoBbox): void
  (event: 'view-change', view: {
    bbox: GeoBbox
    center: [number, number]
    zoom: number
  }): void
  (event: 'select', feature: GeoFeature): void
  (event: 'select-fork', fork: GeoForkMarker): void
  (event: 'draft-point-click', index: number): void
  (event: 'toggle-fullscreen'): void
}>()

const container = ref<HTMLDivElement | null>(null)

/** Карта и слой объектов — не реактивные значения, обычные переменные setup. */
let map: L.Map | null = null
let featureLayer: L.LayerGroup | null = null
/** Черновые точки из KMZ: отдельный слой, чтобы не смешивать с объектами. */
let draftLayer: L.LayerGroup | null = null
/** Линия добавляемого трека (до публикации) и слой развилок. */
let draftLineLayer: L.LayerGroup | null = null
let forkLayer: L.LayerGroup | null = null
/** Кольцо вокруг узла на мини-карте секции узла. */
let focusPointLayer: L.LayerGroup | null = null

/** Максимальный зум подложки OSM для мини-карт точек и узлов. */
const MINI_FOCUS_ZOOM = 19

/** Атрибуция обязательна при использовании чужих тайлов. */
const OSM_ATTRIBUTION =
  '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
const OPENTOPOMAP_ATTRIBUTION =
  'Map data &copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors, SRTM | Map style &copy; <a href="https://opentopomap.org">OpenTopoMap</a> (CC-BY-SA)'

/** Экранировать текст для HTML-подсказки Leaflet (имена приходят с сервера). */
function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function emitBbox(): void {
  if (!map) return
  const bounds = map.getBounds()
  const bbox: GeoBbox = {
    minLon: bounds.getWest(),
    minLat: bounds.getSouth(),
    maxLon: bounds.getEast(),
    maxLat: bounds.getNorth(),
  }
  const center = map.getCenter()
  emit('bbox-change', bbox)
  emit('view-change', {
    bbox,
    center: [center.lat, center.lng],
    zoom: map.getZoom(),
  })
}

/** Подвести карту к треку: к точке — ближе, к линии — по её границам. */
function focusOn(feature: GeoFeature | null | undefined): void {
  if (!map || !feature) return

  const points: [number, number][] = []

  if (feature.geometry.type === 'Point') {
    const [lon, lat] = feature.geometry.coordinates
    points.push([lat, lon])
  } else if (feature.geometry.type === 'LineString') {
    for (const [lon, lat] of feature.geometry.coordinates) points.push([lat, lon])
  } else {
    for (const segment of feature.geometry.coordinates) {
      for (const [lon, lat] of segment) points.push([lat, lon])
    }
  }

  if (points.length === 0) return
  if (points.length === 1) {
    map.setView(points[0]!, 13)
    return
  }

  map.fitBounds(L.latLngBounds(points), { padding: [24, 24], maxZoom: 14 })
}

/** Подвести карту к выбранной точке файла: центр на неё, зум не ниже 14. */
function focusOnPoint(point: { lat: number; lng: number } | null | undefined): void {
  if (!map || !point) return
  const zoom = props.mini ? MINI_FOCUS_ZOOM : Math.max(map.getZoom(), 14)
  map.setView([point.lat, point.lng], zoom)
}

/** Янтарное кольцо вокруг точки узла: на мини-карте видно, куда привязываем. */
function drawFocusPointMarker(): void {
  if (!focusPointLayer) return
  focusPointLayer.clearLayers()
  if (!props.focusPointMarker || !props.focusPoint) return
  L.circleMarker([props.focusPoint.lat, props.focusPoint.lng], {
    radius: 9,
    color: '#f59e0b',
    weight: 3,
    fillColor: '#f59e0b',
    fillOpacity: 0.12,
    interactive: false,
  }).addTo(focusPointLayer)
}

/**
 * Черновые точки формы «Новая точка» (24.12.2026).
 *
 * Все точки из KMZ — красные шарики с номером секции: по нему секция и
 * шарик находят друг друга. Активная секция обведена янтарным кольцом, клик
 * по шарику открывает соответствующую секцию. Точки кликабельны, поэтому
 * событие уходит на страницу.
 */
function drawDraftPoints(): void {
  if (!draftLayer) return
  draftLayer.clearLayers()
  for (const [index, point] of props.draftPoints.entries()) {
    const active = index === props.draftActiveIndex
    const number = index + 1
    const icon = L.divIcon({
      className: 'geo-draft-icon',
      html: `<span class="geo-draft-marker${point.filled ? ' is-filled' : ''}${
        active ? ' is-active' : ''
      }">${number}</span>`,
      iconSize: [26, 26],
      iconAnchor: [13, 13],
    })
    const marker = L.marker([point.lat, point.lng], {
      icon,
      title: `Точка ${number}`,
      keyboard: true,
    })
    marker.on('click', () => emit('draft-point-click', index))
    marker.addTo(draftLayer)
  }
}

/** Склонение «луча/лучей» после числа лучей развилки. */
function forkArmsWord(arms: number): string {
  return arms === 5 || arms === 6 ? 'лучей' : 'луча'
}

/**
 * Значок развилки — X в круге (25.12.2026, референс владельца
 * `fork-icon-1-x-circle.png`): одна линия сплошная, пересекающая её —
 * пунктиром. Форма развилки на карте не подписывается числом лучей, оно
 * есть в подсказке.
 */
function forkMarkerHtml(fork: GeoForkMarker, active: boolean): string {
  return (
    `<span class="geo-fork-marker${active ? ' is-active' : ''}">` +
    `<svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" ` +
    `stroke-width="2" stroke-linecap="round" aria-hidden="true">` +
    `<circle cx="12" cy="12" r="9.2"/>` +
    `<path d="M7.2 15.8 16.8 8.2"/>` +
    `<path d="M6.6 9.4 17.4 14.6" stroke-dasharray="2.1 2.4"/>` +
    `</svg></span>`
  )
}

/** Развилки треков в окне: X в круге, подсказка с числом лучей и описанием. */
function drawForks(): void {
  if (!forkLayer) return
  forkLayer.clearLayers()
  for (const fork of props.forks) {
    const icon = L.divIcon({
      className: 'geo-fork-icon',
      html: forkMarkerHtml(fork, fork.id === props.selectedFork),
      iconSize: [30, 30],
      iconAnchor: [15, 15],
      tooltipAnchor: [0, -15],
    })
    const marker = L.marker([fork.lat, fork.lng], { icon, keyboard: true })
    const label = `Развилка — ${fork.arms} ${forkArmsWord(fork.arms)}`
    const tooltip = fork.description
      ? `${escapeHtml(label)}<br>${escapeHtml(fork.description)}`
      : escapeHtml(label)
    marker.bindTooltip(tooltip, { direction: 'top' })
    marker.on('click', () => emit('select-fork', fork))
    marker.addTo(forkLayer)
  }
}

/** Добавляемый трек на мини-карте: сегменты линии до сохранения. */
function drawDraftLine(): void {
  if (!draftLineLayer) return
  draftLineLayer.clearLayers()
  for (const segment of props.draftLine ?? []) {
    if (segment.length < 2) continue
    const line = L.polyline(
      segment.map((point) => [point.lat, point.lng] as [number, number]),
      {
        color: '#2563eb',
        weight: 4,
        opacity: 0.85,
        lineCap: 'round',
        lineJoin: 'round',
        interactive: false,
      },
    )
    line.addTo(draftLineLayer)
  }
}

/** Показать сразу все точки из KMZ: после загрузки файла карта под них подстраивается. */
function fitDraftPoints(): void {
  if (!map || props.draftPoints.length === 0) return
  if (props.draftPoints.length === 1) {
    const only = props.draftPoints[0]!
    map.setView([only.lat, only.lng], Math.max(map.getZoom(), 14))
    return
  }
  map.fitBounds(
    L.latLngBounds(props.draftPoints.map((point) => [point.lat, point.lng])),
    { padding: [24, 24], maxZoom: 14 },
  )
}

/**
 * Подвести карту к точке раскрытой секции, не меняя зум: так остальные
 * красные точки из KMZ не уезжают за край окна, а активная оказывается в
 * центре. Зум после загрузки файла уже подобрал `fitDraftPoints`.
 */
function focusDraftPoint(): void {
  const index = props.draftActiveIndex
  if (!map || index === null) return
  const point = props.draftPoints[index]
  if (!point) return
  map.setView([point.lat, point.lng], map.getZoom())
}

/**
 * Красная мигающая подсветка выбранного объекта (19.12.2026).
 *
 * Рисуется поверх обычного слоя и не перехватывает клики: клик по самой
 * подсветке должен доходить до объекта под ней. Мигание — CSS-анимация
 * классов `geo-selected-pulse` (точка) и `geo-selected-line` (линия).
 */
function drawSelectedHighlight(feature: GeoFeature): void {
  if (!featureLayer) return

  if (feature.geometry.type === 'Point') {
    const [lon, lat] = feature.geometry.coordinates
    const icon = geoPointIconHtml(
      feature.properties.type.icon,
      feature.properties.type.color || '#2563eb',
    )
    const ring = L.circleMarker([lat, lon], {
      radius: icon === null ? 13 : 19,
      color: '#ef4444',
      weight: 3,
      fill: true,
      fillColor: '#ef4444',
      fillOpacity: 0.2,
      className: 'geo-selected-pulse',
      interactive: false,
    })
    ring.addTo(featureLayer)
    return
  }

  const lineStyle = geoLineStyle(feature.properties.type.code)
  const weight =
    Math.max(lineStyle.casing?.weight ?? 0, lineStyle.weight) + 4
  const segments =
    feature.geometry.type === 'LineString'
      ? [feature.geometry.coordinates]
      : feature.geometry.coordinates

  for (const segment of segments) {
    const points: [number, number][] = segment.map(([lon, lat]) => [lat, lon])
    const highlight = L.polyline(points, {
      color: '#ef4444',
      weight,
      opacity: 0.9,
      lineCap: 'round',
      lineJoin: 'round',
      className: 'geo-selected-line',
      interactive: false,
    })
    highlight.addTo(featureLayer)
  }
}

function drawFeatures(): void {
  if (!map || !featureLayer) return

  featureLayer.clearLayers()

  for (const feature of props.features) {
    const typeColor = feature.properties.type.color || '#2563eb'
    const lineStyle = geoLineStyle(feature.properties.type.code)

    if (feature.geometry.type === 'Point') {
      const [lon, lat] = feature.geometry.coordinates
      const iconHtml = geoPointIconHtml(feature.properties.type.icon, typeColor)

      if (iconHtml !== null) {
        const icon = L.divIcon({
          className: 'geo-type-marker',
          html: iconHtml,
          iconSize: [32, 32],
          iconAnchor: [16, 16],
          tooltipAnchor: [0, -16],
        })
        const marker = L.marker([lat, lon], { icon })
        marker.bindTooltip(escapeHtml(feature.properties.name), {
          direction: 'top',
        })
        marker.on('click', () => emit('select', feature))
        marker.addTo(featureLayer)
        continue
      }

      const marker = L.circleMarker([lat, lon], {
        radius: 8,
        color: '#ffffff',
        weight: 2,
        fillColor: typeColor,
        fillOpacity: 0.95,
      })
      marker.bindTooltip(escapeHtml(feature.properties.name), {
        direction: 'top',
      })
      marker.on('click', () => emit('select', feature))
      marker.addTo(featureLayer)
      continue
    }

    const segments =
      feature.geometry.type === 'LineString'
        ? [feature.geometry.coordinates]
        : feature.geometry.coordinates

    for (const segment of segments) {
      const points: [number, number][] = segment.map(([lon, lat]) => [lat, lon])

      // Казинг: под основной линией рисуется более широкая внешняя подложка.
      if (lineStyle.casing) {
        const casing = L.polyline(points, {
          color: lineStyle.casing.color,
          weight: lineStyle.casing.weight,
          opacity: 0.85,
        })
        casing.on('click', () => emit('select', feature))
        casing.addTo(featureLayer)
      }

      const options: L.PolylineOptions = {
        color: lineStyle.color ?? typeColor,
        weight: lineStyle.weight,
        opacity: 0.85,
      }
      if (lineStyle.dashArray) options.dashArray = lineStyle.dashArray
      if (lineStyle.lineCap) options.lineCap = lineStyle.lineCap

      const line = L.polyline(points, options)
      line.on('click', () => emit('select', feature))
      line.addTo(featureLayer)
    }
  }

  if (props.selected) drawSelectedHighlight(props.selected)
}

onMounted(() => {
  if (!container.value) return

  // Центр и зум подобраны так, чтобы демо-объекты вокруг Байкала были
  // видны сразу и на широком экране, и на телефоне: при 390 px ширина
  // карты меньше, а зум 6 всё ещё покрывает западный берег и юг озера.
  map = L.map(container.value, {
    center: props.initialView?.center ?? [52.9, 106.8],
    zoom: props.initialView?.zoom ?? 6,
    zoomControl: !props.mini,
  })

  const osm = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: OSM_ATTRIBUTION,
  })
  const openTopoMap = L.tileLayer(
    'https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png',
    {
      maxZoom: 17,
      attribution: OPENTOPOMAP_ATTRIBUTION,
    },
  )

  osm.addTo(map)
  if (!props.mini) {
    L.control
      .layers(
        { OpenStreetMap: osm, OpenTopoMap: openTopoMap },
        undefined,
        { position: 'topright' },
      )
      .addTo(map)
  }

  featureLayer = L.layerGroup().addTo(map)
  draftLineLayer = L.layerGroup().addTo(map)
  draftLayer = L.layerGroup().addTo(map)
  forkLayer = L.layerGroup().addTo(map)
  focusPointLayer = L.layerGroup().addTo(map)

  map.on('moveend', emitBbox)
  drawFeatures()
  drawDraftLine()
  drawDraftPoints()
  drawForks()
  emitBbox()
  focusOn(props.focus)
  focusOnPoint(props.focusPoint)
  drawFocusPointMarker()
})

onBeforeUnmount(() => {
  map?.remove()
  map = null
  featureLayer = null
  draftLayer = null
  draftLineLayer = null
  forkLayer = null
  focusPointLayer = null
})

watch(
  () => props.fullscreen,
  () => {
    void nextTick(() => {
      map?.invalidateSize()
      // После смены размера карты черновые точки из KMZ снова показываем
      // все: иначе при входе в полный экран они уезжают под левую панель.
      if (props.draftPoints.length > 0) fitDraftPoints()
    })
  },
)

watch(
  () => props.features,
  () => drawFeatures(),
)

watch(
  () => props.draftLine,
  () => drawDraftLine(),
)

watch(
  [() => props.forks, () => props.selectedFork],
  () => drawForks(),
)

watch(
  () => props.selected,
  () => drawFeatures(),
)

watch(
  () => props.focus,
  (feature) => focusOn(feature),
)

watch(
  () => props.focusPoint,
  (point) => {
    focusOnPoint(point)
    drawFocusPointMarker()
  },
)

watch(
  () => props.focusPointMarker,
  () => drawFocusPointMarker(),
)

watch(
  [() => props.draftPoints, () => props.draftActiveIndex],
  ([points, activeIndex], [oldPoints, oldActiveIndex]) => {
    drawDraftPoints()
    // Новый набор точек (загрузка KMZ или частичная публикация) — показываем
    // все точки. Смена только активной секции — подводим карту к её точке.
    if (points !== oldPoints) {
      fitDraftPoints()
      return
    }
    if (activeIndex !== oldActiveIndex) focusDraftPoint()
  },
)
</script>

<template>
  <div
    :class="
      props.fullscreen
        ? 'relative h-full w-full overflow-hidden bg-surface'
        : props.mini
          ? 'relative mx-auto aspect-square w-full max-w-[32rem] overflow-hidden rounded-xl border border-border bg-surface'
          : 'relative h-[28rem] w-full overflow-hidden rounded-xl border border-border bg-surface'
    "
    data-test="geo-map"
    :data-mini="String(props.mini)"
    aria-label="Карта гео-объектов"
  >
    <div ref="container" class="h-full w-full" />
    <button
      v-if="!props.mini"
      type="button"
      class="absolute bottom-2 right-2 z-[1000] rounded-lg border border-border bg-surface/95 px-2.5 py-1.5 text-xs font-medium text-text shadow-sm transition-colors hover:bg-surface"
      :aria-label="
        props.fullscreen ? 'Вернуться на сайт' : 'Развернуть карту на весь экран'
      "
      :title="
        props.fullscreen ? 'Вернуться на сайт' : 'Развернуть на весь экран'
      "
      data-test="geo-fullscreen"
      @click.stop="emit('toggle-fullscreen')"
    >
      {{ props.fullscreen ? 'Вернуться на сайт' : 'На весь экран' }}
    </button>
  </div>
</template>

<style>
/* Черновые точки «Новой точки»: красный шарик с номером секции (24.12.2026). */
.geo-draft-icon {
  background: transparent;
  border: none;
}

.geo-draft-marker {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  border: 2px solid #ffffff;
  border-radius: 9999px;
  background: #ef4444;
  color: #ffffff;
  font-size: 11px;
  font-weight: 700;
  line-height: 1;
  box-shadow: 0 1px 3px rgb(0 0 0 / 0.35);
}

/* Заполненная черновая точка (выбран тип) — зелёная (25.12.2026). */
.geo-draft-marker.is-filled {
  background: #16a34a;
}

.geo-draft-marker.is-active {
  border-color: #f59e0b;
  box-shadow:
    0 0 0 3px rgb(245 158 11 / 0.45),
    0 1px 3px rgb(0 0 0 / 0.35);
}

/* Развилка на карте: X в круге, пересекающая линия — пунктиром. */
.geo-fork-icon {
  background: transparent;
  border: none;
}

.geo-fork-marker {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  border-radius: 9999px;
  background: rgb(255 255 255 / 0.92);
  color: #111827;
  box-shadow: 0 1px 3px rgb(0 0 0 / 0.35);
  cursor: pointer;
}

.geo-fork-marker.is-active {
  box-shadow:
    0 0 0 3px rgb(245 158 11 / 0.55),
    0 1px 3px rgb(0 0 0 / 0.35);
}

/* Выбранный объект: красная мигающая подсветка поверх карты (19.12.2026). */
.geo-selected-pulse,
.geo-selected-line {
  animation: geo-selected-blink 0.9s ease-in-out infinite;
}

@keyframes geo-selected-blink {
  0%,
  100% {
    opacity: 1;
  }
  50% {
    opacity: 0.25;
  }
}

@media (prefers-reduced-motion: reduce) {
  .geo-selected-pulse,
  .geo-selected-line {
    animation: none;
    opacity: 1;
  }
}
</style>

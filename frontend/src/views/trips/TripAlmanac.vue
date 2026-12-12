<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'

import {
  buildTripAlmanac,
  createAlmanacEntry,
  deleteAlmanacEntry,
  getTripAlmanac,
  updateAlmanacEntry,
  uploadAlmanacPhoto,
} from '@/api/diary'
import {
  chooseCoverProposal,
  createCoverProposal,
  deleteCoverProposal,
  deleteTripPhoto,
  keepCoverProposal,
  listParticipants,
  uploadTripPhoto,
} from '@/api/trips'
import { dismissTripSection } from '@/api/notifications'
import { ApiError } from '@/api/errors'
import PhotoLightbox from '@/components/ui/PhotoLightbox.vue'
import UserAvatar from '@/components/ui/UserAvatar.vue'
import type { MentionOption } from '@/components/ui/MarkdownEditor.vue'
import type {
  AlmanacEntry,
  AlmanacEntryPlace,
  AlmanacSnapshotItem,
  TripAlmanac,
} from '@/types/diary'
import type { CoverProposal, TripParticipant } from '@/types/trips'
import { markdownToHtml, userToken } from '@/utils/markdown'
import { toSquarePhoto } from '@/utils/photo'
import { tripDayCount, tripDayDate, tripDayNumber } from '@/utils/tripDay'
import TripAlmanacMemoryModal from '@/views/trips/TripAlmanacMemoryModal.vue'
import TripImpressions from '@/views/trips/TripImpressions.vue'

/**
 * «Альманах» — секция «Гостевой» (22.11.2026).
 *
 * Заказчик: «Всё таки не будем создавать отдельную вкладку Альманах. Сделаем
 * это секцией в Гостевой»; «Чтобы было читабельно, обе секции „гостевой чат“
 * и „Альманах“ сделать сворачиваемыми, как Снаряжение и Питание. Гостевая
 * должна помнить состояние при переходах между закладками»; «Нужна кнопка
 * отображения инструментов редактирования альманаха, чтобы можно было
 * приятно читать без кнопок „удалить“ и „редактировать“».
 *
 * Отсюда устройство экрана:
 *
 * - **Секция, а не вкладка.** Свёрнутость — `<details>`, состояние — в
 *   `localStorage` на поход, как у «Снаряжения» и «Аптечки».
 * - **Читать — без кнопок.** Инструменты («Удалить», выбор места
 *   и «Написать») прячутся кнопкой «⋯» в заголовке.
 * - **Права приходят с сервера.** `canWrite` — участник может писать
 *   воспоминания, `canManage` — организатор может удалять любую строку.
 *   Экран не повторяет правила.
 * - **Место вставки — выбор участника.** «До похода» — после допоходных
 *   записей дневников, «День N» — после дневников этого дня, «В конце» —
 *   итоговое воспоминание. Внутри инструмента-чата дня нет: место выбрано
 *   здесь, кнопкой.
 * - **Одна запись на день.** Если своё воспоминание в слоте уже есть,
 *   кнопка открывает его на дописывание, а не создаёт второе.
 * - **День дневниковой записи считает экран** по часовому поясу смотрящего
 *   (`tripDayNumber`), поэтому у дневниковых строк нет `dayIndex`.
 */
const props = defineProps<{
  trip: {
    id: string
    startsAt: string | null
    endsAt: string | null
    cancelledAt: string | null
  }
  /**
   * Счётчик живых обновлений (11.12.2026).
   *
   * «Гостевая» получает кадры `scope = 'almanac'` и увеличивает его;
   * секция по нему перечитывает `GET /almanac`. Так правка в одном окне
   * появляется в другом без перезагрузки, а шапка похода остаётся
   * при своём событии `trip`.
   */
  liveVersion?: number
  /**
   * Счётчик живых обновлений секции «Фото похода» (12.12.2026).
   *
   * «Гостевая» получает кадры `scope = 'photos'` и увеличивает его;
   * секция перечитывает `GET /almanac` — предложения и итоговую обложку.
   */
  photosVersion?: number
}>()

const router = useRouter()

const almanac = ref<TripAlmanac | null>(null)

/**
 * Состав похода для упоминаний (11.12.2026).
 *
 * Воспоминание пишет любой участник, кроме вышедшего, и писать можно
 * любому из тех, кто едет: `going`, `maybe`, `helping` и даже
 * приглашённому — упомянуть человека в тексте можно, а вот писать
 * воспоминание приглашённому ещё нельзя (он гость). Поэтому список —
 * весь состав без `declined`, включая людей без аккаунта: у них есть имя.
 */
const people = ref<TripParticipant[]>([])
const isLoading = ref(false)
const error = ref<string | null>(null)
const actionError = ref<string | null>(null)

/**
 * Фото похода (06.12.2026): обложка альманаха.
 *
 * Кнопки видит только автор похода — `canManage` приходит с сервера
 * (организатор). Соорганизатор и участники смотрят без кнопок: сервер
 * всё равно ответит им 403, но показывать кнопку, которая не работает,
 * нельзя.
 */
const photoError = ref<string | null>(null)
const isPhotoSaving = ref(false)
const isPhotoRemoving = ref(false)
const photoInput = ref<HTMLInputElement | null>(null)

/**
 * Обложка открыта в полный размер (06.12.2026). Клик по фото — модалка
 * `PhotoLightbox`; в Альманахе это единственное итоговое фото похода.
 */
const isCoverOpen = ref(false)

/**
 * Секция «Фото похода» (12.12.2026).
 *
 * Предложения обложки: любой участник, кроме отказавшегося и приглашённого,
 * добавляет фото; автор похода кнопкой «Это обложка похода» оставляет одно.
 * Ошибка и занятость — свои: неудача предложения не должна красить
 * загрузку обложки и наоборот.
 */
const coverError = ref<string | null>(null)
const isProposalSaving = ref(false)
const isChoosingCover = ref(false)
const isKeepingCover = ref(false)
const isProposalRemoving = ref(false)
const coverInput = ref<HTMLInputElement | null>(null)

/** Фото воспоминания или предложения открыто в полный размер. */
const photoLightboxSrc = ref<string | null>(null)
const photoLightboxAlt = ref('Фото')

function openPhoto(url: string, alt = 'Фото'): void {
  photoLightboxSrc.value = url
  photoLightboxAlt.value = alt
}

function pickPhoto(): void {
  photoError.value = null
  photoInput.value?.click()
}

/** Автор выбрал файл: режем квадрат, отправляем, перечитываем альманах. */
async function onPhotoPicked(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  // input чистим сразу: повторный выбор того же файла должен работать.
  input.value = ''
  if (!file) return

  photoError.value = null
  isPhotoSaving.value = true

  try {
    const square = await toSquarePhoto(file)
    const trip = await uploadTripPhoto(props.trip.id, square)

    if (almanac.value) {
      almanac.value = { ...almanac.value, photoUrl: trip.photoUrl ?? null }
    }
    // Перечитываем альманах целиком: сервер мог обновить и другие поля
    // (права, дату завершения), а не только обложку.
    await load()
  } catch (problem) {
    photoError.value =
      problem instanceof ApiError
        ? problem.message
        : problem instanceof Error
          ? problem.message
          : 'Не удалось загрузить фото. Попробуй ещё раз.'
  } finally {
    isPhotoSaving.value = false
  }
}

/** Убрать фото: только автор, после подтверждения второго нажатия. */
async function removePhoto(): Promise<void> {
  if (!almanac.value) return

  if (!isPhotoRemoving.value) {
    isPhotoRemoving.value = true
    return
  }

  photoError.value = null

  try {
    await deleteTripPhoto(props.trip.id)
    almanac.value = { ...almanac.value, photoUrl: null }
  } catch (problem) {
    photoError.value =
      problem instanceof ApiError
        ? problem.message
        : 'Не удалось убрать фото. Попробуй ещё раз.'
  } finally {
    isPhotoRemoving.value = false
  }
}

/**
 * Предложить фото обложки (12.12.2026).
 *
 * Файл режется в квадрат на клиенте, id выдаёт устройство: повторная
 * отправка идемпотентна, а ответ ручки — вся секция, поэтому из двух
 * источников состояние не собирается.
 */
function pickCover(): void {
  coverError.value = null
  coverInput.value?.click()
}

async function onCoverPicked(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  // input чистим сразу: повторный выбор того же файла должен работать.
  input.value = ''
  if (!file || !almanac.value) return

  coverError.value = null
  isProposalSaving.value = true

  try {
    const square = await toSquarePhoto(file)
    const cover = await createCoverProposal(
      props.trip.id,
      newPhotoId(),
      square,
    )
    applyCover(cover)
  } catch (problem) {
    coverError.value =
      problem instanceof ApiError
        ? problem.message
        : 'Не удалось предложить фото. Попробуй ещё раз.'
  } finally {
    isProposalSaving.value = false
  }
}

/** «Это обложка похода» — только автор похода. */
async function chooseCover(proposal: CoverProposal): Promise<void> {
  if (!almanac.value || isChoosingCover.value) return

  coverError.value = null
  isChoosingCover.value = true

  try {
    applyCover(await chooseCoverProposal(props.trip.id, proposal.id))
  } catch (problem) {
    coverError.value =
      problem instanceof ApiError
        ? problem.message
        : 'Не удалось выбрать обложку. Попробуй ещё раз.'
  } finally {
    isChoosingCover.value = false
  }
}

/** Убрать своё предложение. Выбранное остаётся обложкой: файл не удаляется. */
async function removeCoverProposal(proposal: CoverProposal): Promise<void> {
  if (!almanac.value || isProposalRemoving.value) return

  coverError.value = null
  isProposalRemoving.value = true

  try {
    await deleteCoverProposal(props.trip.id, proposal.id)
    almanac.value = {
      ...almanac.value,
      coverProposals: almanac.value.coverProposals.filter(
        (item) => item.id !== proposal.id,
      ),
    }
  } catch (problem) {
    coverError.value =
      problem instanceof ApiError
        ? problem.message
        : 'Не удалось убрать предложение. Попробуй ещё раз.'
  } finally {
    isProposalRemoving.value = false
  }
}

/** Применить ответ секции: обложка, права и список предложений. */
function applyCover(cover: {
  photoUrl: string | null
  canPropose: boolean
  proposals: CoverProposal[]
}): void {
  if (!almanac.value) return

  almanac.value = {
    ...almanac.value,
    photoUrl: cover.photoUrl,
    canPropose: cover.canPropose,
    coverProposals: cover.proposals,
  }
}

/**
 * «Оставить выбранное» (12.12.2026).
 *
 * Обложка уже стоит, участники принесли новые фото — автор оставляет
 * текущую, и предложения на замену удаляются. Обложка не меняется,
 * поэтому `photoUrl` из ответа совпадёт с прежним.
 */
async function keepChosenCover(): Promise<void> {
  if (!almanac.value || isKeepingCover.value) return

  coverError.value = null
  isKeepingCover.value = true

  try {
    applyCover(await keepCoverProposal(props.trip.id))
  } catch (problem) {
    coverError.value =
      problem instanceof ApiError
        ? problem.message
        : 'Не удалось оставить обложку. Попробуй ещё раз.'
  } finally {
    isKeepingCover.value = false
  }
}

/**
 * Лимит предложений — 10 на человека на поход, но счётчик отдельный:
 * предложения не тратят изображения дневника и воспоминаний. Сервер
 * всё равно ответит 400; на экране просто не предлагаем лишнее.
 */
const myProposalCount = computed(() => {
  if (!almanac.value) return 0

  // Своего id здесь нет, поэтому считаем по `canDelete`: сервер выставил
  // его ровно тем предложениям, которые добавил смотрящий.
  return almanac.value.coverProposals.filter((item) => item.canDelete).length
})

const canAddProposal = computed(
  () => almanac.value?.canPropose === true && myProposalCount.value < 10,
)

/** UUID фото/предложения с устройства: без него повтор не идемпотентен. */
function newPhotoId(): string {
  const source = globalThis.crypto
  if (source && typeof source.randomUUID === 'function') {
    return source.randomUUID()
  }

  // Запасной путь для старых браузеров: форма UUID v4 из случайных байт.
  const bytes = new Uint8Array(16)
  source?.getRandomValues?.(bytes)
  bytes[6] = ((bytes[6] as number) & 0x0f) | 0x40
  bytes[8] = ((bytes[8] as number) & 0x3f) | 0x80
  const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, '0'))
  return `${hex.slice(0, 4).join('')}-${hex.slice(4, 6).join('')}-${hex.slice(6, 8).join('')}-${hex.slice(8, 10).join('')}-${hex.slice(10).join('')}`
}



/** Инструменты скрыты по умолчанию? Нет: сначала их видно, «⋯» убирает. */
const toolsHidden = ref(false)

// ───────────────────────────── свёрнутая секция ─────────────────────────────

const OPEN_STATE_PREFIX = 'ph.tripGuestView.open'

function openStateKey(tripId: string): string {
  return `${OPEN_STATE_PREFIX}.${tripId}`
}

const isOpen = ref(false)

/** Компонент ещё на экране: `toggle` от удалённого `<details>` игнорируем. */
let isMounted = false

function readOpenState(tripId: string): Record<string, boolean> {
  try {
    const raw = window.localStorage.getItem(openStateKey(tripId))
    if (raw === null) return {}

    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {}

    const result: Record<string, boolean> = {}
    for (const [key, value] of Object.entries(parsed)) {
      if (typeof value === 'boolean') result[key] = value
    }

    return result
  } catch {
    // Мусор в localStorage — свёрнутая секция, а не пустая «Гостевая».
    return {}
  }
}

/**
 * Записать только свой ключ, не затерев соседний.
 *
 * «Гостевой чат» и «Альманах» — две секции одной страницы, и каждая пишет
 * свою свёрнутость. Если писать прочитанное целиком, вторая секция потеряет
 * состояние первой, а требование заказчика — помнить обе.
 */
function writeOpenState(tripId: string, key: string, open: boolean): void {
  try {
    const next = { ...readOpenState(tripId), [key]: open }
    window.localStorage.setItem(openStateKey(tripId), JSON.stringify(next))
  } catch {
    // Хранилище недоступно — память секции до перезагрузки. Секция живёт.
  }
}

function applyOpenState(tripId: string): void {
  isOpen.value = readOpenState(tripId).almanac === true
}

function onToggle(event: Event): void {
  // jsdom присылает `toggle` уже удалённому `<details>` при размонтировании:
  // без проверки он записал бы чужое состояние в localStorage после очистки.
  if (!isMounted) return

  const section = event.target as HTMLDetailsElement
  const open = section.open
  isOpen.value = open
  writeOpenState(props.trip.id, 'almanac', open)

  // Раскрыл — значит смотрит: карточки об альманахе больше не нужны.
  if (open) void dismissCards()
}

// ───────────────────────────── данные ─────────────────────────────

/**
 * Перечитывание, пришедшее во время загрузки (12.12.2026).
 *
 * Живые события приходят пачкой: создание воспоминания и сразу за ним
 * загрузка фото. Первый кадр запускает `GET /almanac`, второй приходит,
 * пока он ещё идёт, и терялся: `load()` молча выходил по `isLoading`.
 * Поэтому запрос во время загрузки не выбрасывается, а повторяется сразу
 * после неё — иначе чужое фото появлялось бы только с перезагрузкой.
 */
let pendingReload = false

async function load(): Promise<void> {
  if (isLoading.value) {
    pendingReload = true
    return
  }

  isLoading.value = true
  error.value = null

  try {
    almanac.value = await getTripAlmanac(props.trip.id)
    // Смотрящий раскрытый альманах не должен получать карточки о нём же —
    // ни при входе, ни после живого обновления (11.12.2026).
    await dismissCards()
  } catch (problem) {
    error.value =
      problem instanceof ApiError
        ? problem.message
        : 'Не удалось открыть альманах. Попробуй ещё раз.'
  } finally {
    isLoading.value = false
  }

  if (pendingReload) {
    pendingReload = false
    void load()
  }
}

/**
 * «Я в альманахе, карточки об альманахе мне не нужны» (11.12.2026).
 *
 * Список видов знает сервер (`SECTION_NOTIFICATION_KINDS`), сюда уходит
 * только код секции — `guest`. Ошибку не показываем: уведомления —
 * удобство, а не данные, и без них альманах читается.
 */
async function dismissCards(): Promise<void> {
  if (!isOpen.value) return

  try {
    await dismissTripSection(props.trip.id, 'guest')
  } catch {
    // см. выше: карточки — удобство.
  }
}

onMounted(() => {
  isMounted = true
  applyOpenState(props.trip.id)
  void load()
  void loadPeople()
})

onUnmounted(() => {
  isMounted = false
})

/** Состав для упоминаний: ошибка не мешает читать альманах. */
async function loadPeople(): Promise<void> {
  try {
    people.value = await listParticipants(props.trip.id)
  } catch {
    people.value = []
  }
}

/**
 * Живое обновление: кто-то поправил альманах в другом окне.
 *
 * Перечитываем сам альманах, а не всю «Гостевую»: шапка похода живёт
 * своим событием `trip`, и дёргать её на каждое воспоминание незачем.
 */
watch(
  () => props.liveVersion,
  (version, previous) => {
    if (version === previous) return
    void load()
  },
)

/**
 * Живое обновление секции «Фото похода» (12.12.2026): чужое предложение
 * или выбор автора. Перечитываем альманах целиком — в нём и предложения,
 * и итоговая обложка.
 */
watch(
  () => props.photosVersion,
  (version, previous) => {
    if (version === previous) return
    void load()
  },
)

const canWrite = computed(() => almanac.value?.canWrite ?? false)
const canManage = computed(() => almanac.value?.canManage ?? false)

/**
 * Живой список видят участник и автор: они правят воспоминания и помечают
 * дневники. Гость получает только снимок (решение 07.12.2026), и сервер
 * ему `entries` не отдаёт вовсе.
 */
const showDrafts = computed(() => canWrite.value || canManage.value)

/**
 * Снимок альманаха (12.12.2026): собранный автором текст, который читают
 * все. Отдельного запроса нет — он приходит в `GET /almanac`.
 */
const snapshot = computed(() => almanac.value?.snapshot ?? null)

const snapshotBuiltAt = computed(() => {
  const builtAt = snapshot.value?.builtAt
  if (!builtAt) return ''

  return new Date(builtAt).toLocaleString('ru-RU', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
})

const isBuilding = ref(false)
const buildError = ref<string | null>(null)

/**
 * Собрать или пересобрать снимок — кнопка автора похода.
 *
 * Правки участников попадают в общий текст только здесь: до нажатия гость
 * видит прежний снимок, а участник — свой живой черновик.
 */
async function buildSnapshot(): Promise<void> {
  if (isBuilding.value) return

  isBuilding.value = true
  buildError.value = null

  try {
    almanac.value = await buildTripAlmanac(props.trip.id)
  } catch (problem) {
    buildError.value =
      problem instanceof ApiError
        ? problem.message
        : 'Не удалось собрать альманах. Попробуй ещё раз.'
  } finally {
    isBuilding.value = false
  }
}

/** Строка снимка — дата и время, автор ссылкой, текст. */
function snapshotTime(iso: string): string {
  return new Date(iso).toLocaleString('ru-RU', {
    day: 'numeric',
    month: 'long',
    hour: '2-digit',
    minute: '2-digit',
  })
}

function openPerson(userId: string): void {
  void router.push({ name: 'person', params: { id: userId } })
}

/**
 * Кого можно вставить в воспоминание.
 *
 * Один список на все места вставки — «до похода», дни и «и подводя итоги»:
 * человек пишет одно воспоминание, и выбор людей не должен зависеть от
 * того, куда он его поставил.
 */
const mentionOptions = computed<MentionOption[]>(() =>
  people.value
    .filter((person) => person.status !== 'declined')
    .map((person) => ({
      id: person.userId,
      name: person.displayName,
      avatarUrl: person.avatarUrl,
    })),
)

/**
 * Есть ли что показывать. Число записей в заголовке не выводим: заказчик
 * попросил убрать счётчик, а пустое состояние проверяется по списку.
 */
const entryCount = computed(() => almanac.value?.entries.length ?? 0)

// ───────────────────────────── дни и группы ─────────────────────────────

const dayCount = computed(() => {
  const stored = tripDayCount(props.trip)
  if (stored !== null) return stored

  // Дат нет (или конец раньше начала) — показываем столько дней, сколько
  // встретилось в записях: прятать уже написанное хуже, чем показать
  // непронумерованный день.
  let max = 0
  for (const entry of almanac.value?.entries ?? []) {
    const day = dayOf(entry)
    if (day !== null && day > max) max = day
  }

  return max
})

/** Номер дня строки: у воспоминания — свой, у дневника — по местному времени. */
function dayOf(entry: AlmanacEntry): number | null {
  if (entry.kind === 'memory') {
    return entry.placement === 'day' ? (entry.dayIndex ?? null) : null
  }

  return tripDayNumber(props.trip, new Date(entry.createdAt))
}

interface AlmanacGroup {
  key: string
  title: string
  entries: AlmanacEntry[]
  /**
   * `before`/`after` — заголовок-разделитель, `day` — дата дня.
   *
   * Разделитель рисуется, только когда есть что разделять (11.12.2026):
   * «До похода» без записей — нет ни заголовка, ни линии над первым днём;
   * без записей после — нет «и подводя итоги». Дата дня остаётся всегда:
   * это не разделитель, а подпись строк.
   */
  kind: 'before' | 'day' | 'after'
}

/**
 * Группы альманаха: «До похода», дни похода, «и подводя итоги».
 *
 * Порядок внутри группы — как просил заказчик: сначала все дневники
 * на этот день, потом воспоминания. Пустые группы не рисуются: место
 * вставки выбирается кнопкой, а не прокруткой пустых дней.
 *
 * «После похода» → «и подводя итоги» (11.12.2026): владелец попросил
 * формулировку, которая читается как часть рассказа, а не как отчёт.
 */
const groups = computed<AlmanacGroup[]>(() => {
  const before: AlmanacEntry[] = []
  const after: AlmanacEntry[] = []
  const days = new Map<number, AlmanacEntry[]>()

  const last = dayCount.value
  const isKnownDay = (day: number): boolean => day >= 1 && day <= last

  for (const entry of almanac.value?.entries ?? []) {
    if (entry.kind === 'memory') {
      if (entry.placement === 'before') before.push(entry)
      else if (entry.placement === 'after') after.push(entry)
      else {
        const day = entry.dayIndex ?? 1
        days.set(day, [...(days.get(day) ?? []), entry])
      }
      continue
    }

    const day = dayOf(entry)

    if (day === null) before.push(entry)
    else if (!isKnownDay(day)) after.push(entry)
    else days.set(day, [...(days.get(day) ?? []), entry])
  }

  /**
   * Внутри дня — дневники первыми, воспоминания после (решение заказчика:
   * «сообщение вставляется после всех дневников на эту дату и под другими
   * возможными воспоминаниями участников»). В каждой части — по времени
   * создания: хроника читается сверху вниз.
   */
  const ordered = (list: AlmanacEntry[]): AlmanacEntry[] =>
    [...list].sort((a, b) => {
      if (a.kind !== b.kind) return a.kind === 'diary' ? -1 : 1
      return a.createdAt.localeCompare(b.createdAt)
    })

  const result: AlmanacGroup[] = []

  if (before.length > 0) {
    result.push({
      key: 'before',
      title: 'До похода',
      entries: ordered(before),
      kind: 'before',
    })
  }

  for (let day = 1; day <= last; day += 1) {
    const entries = days.get(day)
    if (!entries || entries.length === 0) continue

    result.push({
      key: `day-${day}`,
      title: dayTitle(day),
      entries: ordered(entries),
      kind: 'day',
    })
  }

  if (after.length > 0) {
    result.push({
      key: 'after',
      title: 'и подводя итоги',
      entries: ordered(after),
      kind: 'after',
    })
  }

  return result
})

/** «День 3 · 16 ноября 2026»: без «г.» — в общем тексте это канцелярит. */
function dayTitle(day: number): string {
  const date = tripDayDate(props.trip, day)
  if (date === null) return `День ${day}`

  const dateText = date
    .toLocaleDateString('ru-RU', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    })
    .replace(/\s*г\.$/, '')

  return `День ${day} · ${dateText}`
}

// ───────────────────────────── упоминания ─────────────────────────────

const mentionNames = computed<Record<string, string>>(() => ({
  // Сначала состав: упомянуть можно любого, даже если он ещё не написал
  // ни строки. Авторы записей добавляются следом и уточняют подпись;
  // авторы строк снимка — тоже: гость живых записей не получает вовсе.
  ...Object.fromEntries(
    people.value.map((person) => [userToken(person.userId), person.displayName]),
  ),
  ...Object.fromEntries(
    (almanac.value?.entries ?? []).map((entry) => [
      userToken(entry.author.userId),
      entry.author.displayName,
    ]),
  ),
  ...Object.fromEntries(
    (snapshot.value?.items ?? []).map((item) => [
      userToken(item.author.userId),
      item.author.displayName,
    ]),
  ),
}))

const mentionLinks = computed<Record<string, string>>(() => ({
  ...Object.fromEntries(
    (almanac.value?.entries ?? []).map((entry) => [
      userToken(entry.author.userId),
      `/people/${entry.author.userId}`,
    ]),
  ),
  ...Object.fromEntries(
    (snapshot.value?.items ?? []).map((item) => [
      userToken(item.author.userId),
      `/people/${item.author.userId}`,
    ]),
  ),
}))

function bodyHtml(entry: AlmanacEntry): string {
  return markdownToHtml(entry.body, mentionNames.value, mentionLinks.value)
}

/** Текст строки снимка: разметка и упоминания те же, что у живых строк. */
function snapshotBodyHtml(item: AlmanacSnapshotItem): string {
  return markdownToHtml(item.body, mentionNames.value, mentionLinks.value)
}

/**
 * Фото воспоминания — миниатюры 120×120 (12.12.2026).
 *
 * Рисуем тем же `markdownToHtml` с `thumbnails`, что и лента Дневника:
 * вид блока и клик по нему (`PhotoLightbox`) уже отлажены. Адреса —
 * серверные, порядка из `position`; у дневниковой строки фото нет.
 */
function photosHtml(entry: AlmanacEntry): string {
  const photos = [...(entry.photos ?? [])].sort(
    (a, b) => a.position - b.position,
  )
  if (photos.length === 0) return ''

  return markdownToHtml(
    photos.map((photo) => `![](${photo.url})`).join('\n'),
    {},
    {},
    { thumbnails: true },
  )
}

/** Фото воспоминания в снимке: ссылки, скопированные при сборке. */
function snapshotPhotosHtml(item: AlmanacSnapshotItem): string {
  if (item.photos.length === 0) return ''

  return markdownToHtml(
    item.photos.map((url) => `![](${url})`).join('\n'),
    {},
    {},
    { thumbnails: true },
  )
}

/** Ссылка на профиль внутри markdown — через роутер, без перезагрузки. */
function onEntryClick(event: MouseEvent): void {
  const target = event.target
  if (!(target instanceof Element)) return

  // Фото воспоминания: клик открывает полный размер, как в Дневнике.
  const photo = target.closest('img[data-photo-img]')
  if (photo) {
    const src = photo.getAttribute('src')
    if (src) openPhoto(src)
    return
  }

  const link = target.closest<HTMLAnchorElement>('a[data-user-id]')
  if (!link) return

  event.preventDefault()
  void router.push({ name: 'person', params: { id: link.dataset.userId } })
}

// ───────────────────────────── выбор места и запись ─────────────────────────────

/** Значение выбора: `before`, `day:N` или `after`. */
const place = ref('before')

const placeOptions = computed(() => {
  const options: Array<{ value: string; label: string }> = [
    { value: 'before', label: 'До похода' },
  ]

  const last = dayCount.value
  for (let day = 1; day <= last; day += 1) {
    const mine = myMemory('day', day)
    options.push({
      value: `day:${day}`,
      label: `${dayTitle(day)}${mine ? ' · уже есть' : ''}`,
    })
  }

  options.push({ value: 'after', label: 'В конце — итоговое' })

  return options
})

/** Моё воспоминание в слоте: на день — одно, «до» и «после» — тоже. */
function myMemory(placement: 'before' | 'day' | 'after', day?: number): AlmanacEntry | null {
  return (
    almanac.value?.entries.find(
      (entry) =>
        entry.kind === 'memory' &&
        entry.canEdit &&
        entry.placement === placement &&
        (placement !== 'day' || entry.dayIndex === day),
    ) ?? null
  )
}

function selectedPlace(): AlmanacEntryPlace {
  if (place.value.startsWith('day:')) {
    return { placement: 'day', dayIndex: Number(place.value.slice(4)) }
  }

  return { placement: place.value as 'before' | 'after' }
}

const selectedMemory = computed<AlmanacEntry | null>(() => {
  const target = selectedPlace()
  return myMemory(target.placement, target.dayIndex)
})

// ───────────────────────────── модалка-чат ─────────────────────────────

const modal = ref<
  | {
      entryId: string | null
      place: AlmanacEntryPlace
      body: string
    }
  | null
>(null)
const isSaving = ref(false)
const modalError = ref<string | null>(null)

function openMemory(): void {
  actionError.value = null
  modalError.value = null

  const existing = selectedMemory.value
  modal.value = existing
    ? { entryId: existing.id, place: selectedPlace(), body: existing.body }
    : { entryId: null, place: selectedPlace(), body: '' }
}

function closeModal(): void {
  if (isSaving.value) return
  modal.value = null
  modalError.value = null
}

/**
 * Сохранить воспоминание и отправить его фото (12.12.2026).
 *
 * У нового воспоминания id до создания неизвестен, поэтому выбранные фото
 * ждут в модалке и уходят сразу после «Отправить»: сначала запись, потом
 * файлы. Очереди и подписи «ждёт отправки» нет — Альманах пишется только
 * онлайн. Если фото не уехало, текст уже сохранён: модалка остаётся
 * с ошибкой и известным `entryId`, повтор дописывает запись и досылает
 * оставшиеся файлы.
 */
async function saveMemory(body: string, files: File[] = []): Promise<void> {
  const target = modal.value
  if (!target || isSaving.value) return

  isSaving.value = true
  modalError.value = null

  try {
    let entryId = target.entryId

    if (entryId !== null) {
      almanac.value = await updateAlmanacEntry(props.trip.id, entryId, body)
    } else {
      const next = await createAlmanacEntry(props.trip.id, target.place, body)
      almanac.value = next
      entryId = findMemoryId(next, target.place)

      // Запись уже есть: следующий «Отправить» должен дописывать её,
      // а не упираться в 409 «такое воспоминание уже есть».
      if (entryId !== null && modal.value) {
        modal.value = { ...modal.value, entryId }
      }
    }

    if (files.length > 0) {
      if (entryId === null) {
        throw new Error('Не удалось найти воспоминание для фото')
      }

      for (const file of files) {
        const square = await toSquarePhoto(file)
        await uploadAlmanacPhoto(
          props.trip.id,
          entryId,
          newPhotoId(),
          square,
        )
      }

      // Перечитываем: у строки появились фото, а счётчик человека вырос.
      almanac.value = await getTripAlmanac(props.trip.id)
    }

    modal.value = null
  } catch (problem) {
    modalError.value =
      problem instanceof ApiError
        ? problem.message
        : problem instanceof Error
          ? problem.message
          : 'Не удалось сохранить воспоминание. Попробуй ещё раз.'
  } finally {
    isSaving.value = false
  }
}

/** Найти только что созданное воспоминание: слот уникален. */
function findMemoryId(
  almanac: TripAlmanac,
  place: AlmanacEntryPlace,
): string | null {
  return (
    almanac.entries.find(
      (entry) =>
        entry.kind === 'memory' &&
        entry.canEdit &&
        entry.placement === place.placement &&
        (place.placement !== 'day' || entry.dayIndex === place.dayIndex),
    )?.id ?? null
  )
}

// ───────────────────────────── удаление ─────────────────────────────

/** Удаление в два нажатия, как в дневнике: запись исчезает сразу и навсегда. */
const confirmDeleteId = ref<string | null>(null)
const isDeleting = ref(false)

async function removeEntry(entry: AlmanacEntry): Promise<void> {
  if (confirmDeleteId.value !== entry.id) {
    confirmDeleteId.value = entry.id
    return
  }

  confirmDeleteId.value = null
  isDeleting.value = true
  actionError.value = null

  try {
    almanac.value = await deleteAlmanacEntry(props.trip.id, entry.id)
  } catch (problem) {
    actionError.value =
      problem instanceof ApiError
        ? problem.message
        : 'Не удалось удалить запись альманаха'
  } finally {
    isDeleting.value = false
  }
}

/** «14:05» — только у дневниковых строк: у воспоминаний времени нет. */
function entryTime(iso: string): string {
  return new Date(iso).toLocaleTimeString('ru-RU', {
    hour: '2-digit',
    minute: '2-digit',
  })
}
</script>

<template>
  <details
    :open="isOpen"
    class="rounded-2xl border border-border bg-surface"
    data-test="trip-almanac"
    @toggle="onToggle"
  >
    <summary
      class="relative cursor-pointer select-none px-4 py-3 text-sm font-medium text-text"
    >
      <span class="inline-block max-w-full truncate align-bottom">Альманах</span>

      <button
        v-if="almanac && (canWrite || canManage)"
        type="button"
        class="absolute right-3 top-1/2 -translate-y-1/2 cursor-pointer rounded-lg border border-border bg-white px-1.5 py-0.5 text-xs text-muted transition-colors hover:border-primary hover:text-text"
        :aria-expanded="!toolsHidden"
        :aria-label="toolsHidden ? 'Показать инструменты' : 'Скрыть инструменты'"
        :title="toolsHidden ? 'Показать инструменты' : 'Скрыть инструменты'"
        data-test="almanac-tools-toggle"
        @click.prevent.stop="toolsHidden = !toolsHidden"
      >
        ⋯
      </button>
    </summary>

    <div class="flex flex-col gap-4 border-t border-border px-4 py-4">
      <p v-if="error" class="text-sm text-muted" data-test="almanac-error">{{ error }}</p>

      <p v-else-if="isLoading" class="text-sm text-muted" data-test="almanac-loading">
        Открываем альманах…
      </p>

      <template v-else-if="almanac">
        <!--
          Обложка альманаха (06.12.2026): единственное итоговое фото похода —
          квадрат 400×400 из `trips.photo_url`. Сетки фото записей здесь
          больше нет: заказчик уточнил, что в Альманахе остаётся только
          обложка (фото живут в Дневнике). Ставит, меняет и убирает обложку
          только автор похода; остальные видят показ и открывают полный
          размер кликом. Без фото — заглушка, а не пустое место.
        -->
        <div
          class="flex flex-col gap-3 sm:flex-row sm:items-start sm:gap-4"
          data-test="almanac-cover"
        >
          <div
            class="h-32 w-32 shrink-0 overflow-hidden rounded-2xl border border-border bg-field sm:h-40 sm:w-40"
          >
            <button
              v-if="almanac.photoUrl"
              type="button"
              class="h-full w-full cursor-zoom-in"
              aria-label="Открыть фото похода в полный размер"
              title="Открыть в полный размер"
              data-test="almanac-cover-open"
              @click="isCoverOpen = true"
            >
              <img
                :src="almanac.photoUrl"
                alt="Фото похода"
                class="h-full w-full object-cover"
                data-test="almanac-cover-image"
              />
            </button>

            <div
              v-else
              class="flex h-full w-full flex-col items-center justify-center gap-1 text-xs text-muted"
              data-test="almanac-cover-empty"
            >
              <span class="text-2xl leading-none" aria-hidden="true">⌁</span>
              <span>Без фото</span>
            </div>
          </div>

          <div v-if="canManage && !toolsHidden" class="flex flex-col items-start gap-2">
            <input
              ref="photoInput"
              type="file"
              accept="image/*"
              class="hidden"
              data-test="almanac-photo-input"
              @change="onPhotoPicked"
            />

            <button
              type="button"
              class="cursor-pointer rounded-xl bg-primary px-3 py-1.5 text-xs font-medium text-white transition-opacity disabled:cursor-not-allowed disabled:opacity-50"
              :disabled="isPhotoSaving"
              data-test="almanac-photo-upload"
              @click="pickPhoto"
            >
              {{ isPhotoSaving ? 'Загружаем…' : almanac.photoUrl ? 'Заменить' : 'Загрузить фото' }}
            </button>

            <button
              v-if="almanac.photoUrl"
              type="button"
              class="cursor-pointer text-xs text-muted underline transition-colors hover:text-red-600"
              :disabled="isPhotoSaving"
              data-test="almanac-photo-remove"
              @click="removePhoto"
            >
              {{ isPhotoRemoving ? 'Точно убрать?' : 'Убрать' }}
            </button>

            <p class="max-w-[16rem] text-[11px] text-muted">
              Обложка похода
            </p>
          </div>
        </div>

        <p v-if="photoError" class="text-sm text-red-600" data-test="almanac-photo-error">
          {{ photoError }}
        </p>

        <!--
          «Фото похода» (12.12.2026): сетка предложений обложки. Гости
          секцию не видят — у них только итоговая обложка выше. Предложить
          фото может участник, кроме отказавшегося и приглашённого;
          «Это обложка похода» — только автор похода.
        -->
        <section
          v-if="(almanac.canPropose || almanac.canManage) && !toolsHidden"
          class="flex flex-col gap-3 rounded-2xl border border-border bg-field/40 p-3"
          data-test="almanac-cover-proposals"
        >
          <div class="flex flex-wrap items-baseline justify-between gap-2">
            <h3 class="text-sm font-medium text-text">Предложения для обложки похода</h3>
            <span class="text-[11px] text-muted" data-test="almanac-proposals-count">
              Предложений у тебя: {{ myProposalCount }} из 10
            </span>
          </div>

          <p
            v-if="almanac.coverProposals.length === 0"
            class="text-xs text-muted"
            data-test="almanac-proposals-empty"
          >
            Пока никто не предложил фото. Автор похода выберет обложку
            из предложенных.
          </p>

          <ul
            v-else
            class="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4"
            data-test="almanac-proposals"
          >
            <li
              v-for="proposal in almanac.coverProposals"
              :key="proposal.id"
              class="flex min-w-0 flex-col gap-1"
              data-test="almanac-proposal"
            >
              <button
                type="button"
                class="relative block aspect-square w-full cursor-zoom-in overflow-hidden rounded-xl border border-border bg-surface"
                :aria-label="`Фото от ${proposal.author.displayName}`"
                data-test="almanac-proposal-open"
                @click="openPhoto(proposal.url, `Фото от ${proposal.author.displayName}`)"
              >
                <img
                  :src="proposal.url"
                  :alt="`Фото от ${proposal.author.displayName}`"
                  class="h-full w-full object-cover"
                  loading="lazy"
                  width="400"
                  height="400"
                />
              </button>

              <span class="min-w-0 truncate text-xs text-text" data-test="almanac-proposal-author">
                {{ proposal.author.displayName }}
              </span>

              <div class="flex flex-wrap items-center gap-2">
                <button
                  v-if="almanac.canManage"
                  type="button"
                  class="cursor-pointer rounded-lg bg-primary px-2 py-1 text-[11px] font-medium text-white transition-opacity disabled:cursor-not-allowed disabled:opacity-50"
                  :disabled="isChoosingCover"
                  data-test="almanac-proposal-choose"
                  @click="chooseCover(proposal)"
                >
                  Это обложка похода
                </button>
                <button
                  v-if="proposal.canDelete"
                  type="button"
                  class="cursor-pointer text-[11px] text-muted underline transition-colors hover:text-red-600"
                  :disabled="isProposalRemoving"
                  data-test="almanac-proposal-remove"
                  @click="removeCoverProposal(proposal)"
                >
                  Убрать
                </button>
              </div>
            </li>
          </ul>

          <div v-if="almanac.canPropose" class="flex flex-col gap-2 sm:flex-row sm:items-center">
            <input
              ref="coverInput"
              type="file"
              accept="image/*"
              class="hidden"
              data-test="almanac-cover-input"
              @change="onCoverPicked"
            />

            <!--
              «Оставить выбранное» (12.12.2026): обложка уже стоит,
              а участники принесли новые фото. Кнопка — только автору
              похода и только перед «Предложить фото»: по ней предложения
              на замену очищаются, обложка остаётся прежней.
            -->
            <button
              v-if="almanac.canManage && almanac.photoUrl && almanac.coverProposals.length > 0"
              type="button"
              class="cursor-pointer rounded-xl border border-border bg-surface px-3 py-1.5 text-xs font-medium text-text transition-colors hover:border-primary disabled:cursor-not-allowed disabled:opacity-50"
              :disabled="isKeepingCover"
              data-test="almanac-cover-keep"
              @click="keepChosenCover"
            >
              {{ isKeepingCover ? 'Оставляем…' : 'Оставить выбранное' }}
            </button>

            <button
              type="button"
              class="cursor-pointer rounded-xl border border-primary bg-surface px-3 py-1.5 text-xs font-medium text-primary transition-colors hover:bg-primary hover:text-white disabled:cursor-not-allowed disabled:opacity-50"
              :disabled="!canAddProposal || isProposalSaving"
              data-test="almanac-cover-propose"
              @click="pickCover"
            >
              {{ isProposalSaving ? 'Загружаем…' : 'Предложить фото' }}
            </button>

            <span class="text-[11px] text-muted">
              для обложки похода
            </span>
          </div>

          <p v-if="coverError" class="text-xs text-red-600" data-test="almanac-cover-error">
            {{ coverError }}
          </p>
        </section>

        <!--
          Собранный снимок (12.12.2026, `almanac.md` §7). Его читают все,
          включая гостя: строки — копия на момент сборки, поэтому правка
          участника в снимке не появляется, пока автор не пересоберёт.
          Строка — дата и время, автор ссылкой, текст; впечатления в конце.
        -->
        <section
          v-if="snapshot"
          class="flex flex-col gap-4"
          data-test="almanac-snapshot"
        >
          <div class="flex flex-wrap items-baseline justify-between gap-2">
            <h3 class="text-sm font-medium text-text">Альманах похода</h3>
            <span class="text-[11px] text-muted" data-test="almanac-snapshot-built">
              собран {{ snapshotBuiltAt }}
            </span>
          </div>

          <div class="flex flex-col gap-4" @click="onEntryClick">
            <article
              v-for="item in snapshot.items"
              :key="item.id"
              class="flex min-w-0 flex-col gap-1"
              data-test="almanac-snapshot-item"
            >
              <div class="flex min-w-0 flex-wrap items-center gap-2">
                <UserAvatar
                  :src="item.author.avatarUrl"
                  :alt="item.author.displayName"
                  :size="24"
                />
                <button
                  type="button"
                  class="min-w-0 max-w-full cursor-pointer truncate text-sm font-medium text-text underline-offset-2 transition-colors hover:text-primary hover:underline"
                  data-test="almanac-snapshot-author"
                  @click="openPerson(item.author.userId)"
                >
                  {{ item.author.displayName }}
                </button>
                <span class="text-[11px] text-muted" data-test="almanac-snapshot-time">
                  {{ snapshotTime(item.occurredAt) }}
                </span>
                <span
                  v-if="item.kind === 'impression'"
                  class="ml-auto shrink-0 rounded-full bg-field px-2 py-0.5 text-[10px] text-muted"
                  data-test="almanac-snapshot-impression"
                >
                  впечатления
                </span>
              </div>

              <div
                class="min-w-0 break-words text-sm leading-relaxed text-text"
                data-test="almanac-snapshot-body"
                v-html="snapshotBodyHtml(item)"
              />

              <div
                v-if="item.photos.length > 0"
                class="almanac-entry-photos mt-1 flex flex-wrap gap-2"
                data-test="almanac-snapshot-photos"
                v-html="snapshotPhotosHtml(item)"
              />
            </article>
          </div>
        </section>

        <p
          v-else-if="!showDrafts"
          class="py-6 text-center text-sm text-muted"
          data-test="almanac-snapshot-empty"
        >
          Альманах ещё не собран. Его собирает автор похода — тогда здесь
          появится общий текст.
        </p>

        <!--
          Сборка (12.12.2026): снимок собирается автоматически при
          завершении похода. Эта кнопка — исправление для автора, если
          в снимок что-то не вошло или он не собрался; «Собрать» без
          снимка нужна отменённому походу, где завершения не было.
        -->
        <div
          v-if="almanac.canBuild"
          class="flex flex-col gap-2 rounded-2xl border border-border bg-field/40 p-3 sm:flex-row sm:items-center sm:justify-between"
          data-test="almanac-build-block"
        >
          <div class="flex flex-col gap-0.5">
            <span class="text-sm font-medium text-text">
              {{ snapshot ? 'Альманах собран' : 'Альманах не собран' }}
            </span>
            <span class="text-[11px] text-muted">
              {{ snapshot
                ? 'Собирается при завершении похода. Пересоберите, если нужно исправление.'
                : 'Собирается при завершении похода; здесь — на случай, если снимка нет.' }}
            </span>
          </div>

          <button
            type="button"
            class="cursor-pointer self-start rounded-xl border border-primary bg-surface px-3 py-1.5 text-xs font-medium text-primary transition-colors hover:bg-primary hover:text-white disabled:cursor-not-allowed disabled:opacity-50 sm:self-auto"
            :disabled="isBuilding"
            data-test="almanac-build"
            @click="buildSnapshot"
          >
            {{ isBuilding ? 'Собираем…' : snapshot ? 'Пересобрать альманах' : 'Собрать альманах' }}
          </button>
        </div>

        <p v-if="buildError" class="text-sm text-red-600" data-test="almanac-build-error">
          {{ buildError }}
        </p>

        <!--
          «твои впечатления» — поле внутри Альманаха (12.12.2026).
          Отдельной секции «Впечатления» нет: итоги и благодарности —
          последние строки самого альманаха, и появляются там сразу,
          без пересборки. «⋯» скрывает и это поле.
        -->
        <TripImpressions
          v-if="!toolsHidden"
          :trip-id="trip.id"
          :live-version="liveVersion"
          @saved="load"
        />

        <template v-if="showDrafts">
          <p
            v-if="snapshot && entryCount > 0"
            class="text-xs text-muted"
            data-test="almanac-drafts-title"
          >
            Черновики к следующей сборке
          </p>

        <!--
          Инструменты: выбор места и кнопка «Написать». Скрываются «⋯» —
          читать альманах приятнее без кнопок.
        -->
        <div
          v-if="canWrite && !toolsHidden"
          class="flex flex-col gap-2 sm:flex-row sm:items-center"
          data-test="almanac-compose"
        >
          <label class="flex min-w-0 flex-1 flex-col gap-1 text-xs text-muted">
            Место вставки
            <select
              v-model="place"
              class="w-full rounded-xl border border-border bg-field px-3 py-2 text-sm text-text transition-colors focus:border-primary focus:outline-none"
              data-test="almanac-place"
            >
              <option v-for="option in placeOptions" :key="option.value" :value="option.value">
                {{ option.label }}
              </option>
            </select>
          </label>

          <button
            type="button"
            class="cursor-pointer self-end rounded-xl bg-primary px-4 py-2 text-sm font-medium text-white transition-opacity disabled:cursor-not-allowed disabled:opacity-50 sm:self-auto"
            :disabled="isSaving"
            data-test="almanac-write"
            @click="openMemory"
          >
            {{ selectedMemory ? 'Дописать' : 'Написать' }}
          </button>
        </div>

        <p v-if="actionError" class="text-sm text-red-600" data-test="almanac-action-error">
          {{ actionError }}
        </p>

        <p
          v-if="entryCount === 0"
          class="py-6 text-center text-sm text-muted"
          data-test="almanac-empty"
        >
          {{ snapshot
            ? 'Новых записей к сборке пока нет.'
            : 'Пока пусто. Сюда попадают записи дневников с пометкой «в альманах» и воспоминания участников.' }}
        </p>

        <div
          v-else
          class="flex flex-col gap-6"
          data-test="almanac-days"
          @click="onEntryClick"
        >
          <section
            v-for="(group, index) in groups"
            :key="group.key"
            class="flex min-w-0 flex-col gap-3"
          >
            <!--
              Разделитель «До похода» / «и подводя итоги» — только когда есть
              что разделять (11.12.2026): при единственной группе заголовок
              и линии были бы рамкой вокруг ничего. У дня линия сверху
              появляется, только если выше есть записи, а сам день остаётся
              подписанным всегда.
            -->
            <div
              v-if="group.kind === 'day' || groups.length > 1"
              class="flex items-center gap-2 text-xs text-muted"
              data-test="almanac-day"
            >
              <span
                v-if="group.kind !== 'day' || index > 0"
                class="h-px flex-1 bg-border"
                data-test="almanac-rule"
              />
              <span class="shrink-0">{{ group.title }}</span>
              <span
                v-if="group.kind !== 'day' || index > 0"
                class="h-px flex-1 bg-border"
                data-test="almanac-rule"
              />
            </div>

            <article
              v-for="entry in group.entries"
              :key="entry.id"
              class="flex min-w-0 flex-col gap-1"
              data-test="almanac-entry"
            >
              <div class="flex min-w-0 flex-wrap items-center gap-2">
                <UserAvatar
                  :src="entry.author.avatarUrl"
                  :alt="entry.author.displayName"
                  :size="24"
                />
                <span class="min-w-0 truncate text-sm font-medium text-text" data-test="almanac-author">
                  {{ entry.author.displayName }}
                </span>
                <!--
                  Время — только у дневниковой строки. Воспоминание — это
                  «как вспомнилось», а не хроника дня; заказчик просил
                  формат «участник, сообщение, без времени».
                -->
                <span
                  v-if="entry.kind === 'diary'"
                  class="text-[11px] text-muted"
                  data-test="almanac-entry-time"
                >
                  {{ entryTime(entry.createdAt) }}
                </span>

                <!--
                  Из ленты ничего не правится: чужую запись админ не
                  редактирует (только удаляет), а своё воспоминание человек
                  дописывает кнопкой «Дописать» в инструментах — там же, где
                  выбирал место. Дневниковая строка правится в дневнике.
                -->
                <span class="ml-auto flex shrink-0 gap-2">
                  <button
                    v-if="entry.canDelete && !toolsHidden"
                    type="button"
                    class="cursor-pointer text-xs text-muted underline transition-colors hover:text-red-600"
                    :disabled="isDeleting"
                    data-test="almanac-delete"
                    @click="removeEntry(entry)"
                  >
                    {{ confirmDeleteId === entry.id ? 'Точно?' : 'Удалить' }}
                  </button>
                </span>
              </div>

              <div
                class="min-w-0 break-words text-sm leading-relaxed text-text"
                data-test="almanac-entry-body"
                v-html="bodyHtml(entry)"
              />

              <!--
                Фото воспоминания (12.12.2026): миниатюры 120×120 под
                рассказом, клик — полный размер. У дневниковой строки фото
                нет: они остаются в личном Дневнике.
              -->
              <div
                v-if="entry.kind === 'memory' && (entry.photos?.length ?? 0) > 0"
                class="almanac-entry-photos mt-1 flex flex-wrap gap-2"
                data-test="almanac-entry-photos"
                v-html="photosHtml(entry)"
              />
            </article>
          </section>
        </div>
        </template>
      </template>
    </div>

    <TripAlmanacMemoryModal
      v-if="modal"
      :initial-body="modal.body"
      :busy="isSaving"
      :error="modalError"
      :participants="mentionOptions"
      :photo-count="almanac?.photoCount ?? 0"
      :photo-limit="almanac?.photoLimit ?? 10"
      @save="saveMemory"
      @close="closeModal"
    />

    <PhotoLightbox
      v-if="isCoverOpen && almanac?.photoUrl"
      :src="almanac.photoUrl"
      alt="Фото похода"
      @close="isCoverOpen = false"
    />

    <PhotoLightbox
      v-if="photoLightboxSrc"
      :src="photoLightboxSrc"
      :alt="photoLightboxAlt"
      @close="photoLightboxSrc = null"
    />
  </details>
</template>

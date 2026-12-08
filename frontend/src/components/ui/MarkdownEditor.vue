<script lang="ts">
/** Кого можно вставить в текст: участник, роль, что угодно с именем. */
export interface MentionOption {
  id: string
  name: string
  /** Аватарка человека для списка выбора (02.12.2026). */
  avatarUrl?: string | null
}
</script>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'

import DatePickerModal from '@/components/ui/DatePickerModal.vue'
import GeoObjectPicker from '@/components/ui/GeoObjectPicker.vue'
import SidebarIcon from '@/components/ui/SidebarIcon.vue'
import UserAvatar from '@/components/ui/UserAvatar.vue'
import {
  escapeHtml,
  diaryPhotoId,
  htmlToMarkdown,
  inlineMarkdownToHtml,
  markdownToHtml,
  objectToken,
  photoBlockHtml,
  userToken,
  type MentionLinks,
  type MentionNames,
  type PhotoPreviews,
} from '@/utils/markdown'
import type { GeoObject } from '@/types/trips'

/**
 * Редактор текста с оформлением и ссылками на сущности.
 *
 * **Разметки не видно.** Человек набирает текст, жмёт «жирный» — и видит
 * жирное слово, а не `**звёздочки**`. Markdown остаётся форматом хранения,
 * но не тем, что на экране.
 *
 * **Он переиспользуемый и универсальный.** Редактор не знает ни про походы,
 * ни про маршруты: он знает про текст и про то, на что можно сослаться.
 * Отсюда отключаемые куски — вставка объектов, упоминание участников,
 * смайлики.
 *
 * ## Место курсора помнится отдельно
 *
 * Это не украшение, а лечение главной ошибки первой версии. Человек пишет
 * «…к часу дня выходим к», потом лезет в поиск объекта, набирает там
 * «Витязь» — и всё это время курсор в тексте уже не стоит, фокус в поле
 * поиска. Редактор терял место вставки и валил объект в начало текста.
 *
 * Поэтому позиция запоминается, как только курсор уходит из редактора,
 * и восстанавливается перед вставкой. Ровно так же ведут себя все
 * редакторы, где есть панель инструментов.
 *
 * ## Что ещё сделано по замечаниям
 *
 * - нажатая кнопка «жирный» подсвечивается: иначе непонятно, применилось ли;
 * - перед объектом и датой ставится **один** пробел, если его там нет,
 *   а после — не ставится: два пробела подряд читаются как ошибка вёрстки;
 * - дата выбирается в календаре-модалке и вставляется сразу;
 * - ссылку можно открыть по Ctrl+клику — обычный клик в редакторе ставит
 *   курсор, иначе править текст рядом со ссылкой было бы невозможно.
 *
 * ## Кнопки «список» нет, и это осознанно
 *
 * Она не заработала в браузере: курсор уезжал, маркеры не появлялись.
 * Первая версия жалась на команду браузера `insertUnorderedList`, вторая
 * была написана вручную — и тоже не сработала, а отладить это без живого
 * браузера нельзя: тесты в jsdom проходили, а у человека не работало.
 *
 * Показывать кнопку, которая может не сработать, хуже, чем не показывать
 * её вовсе. **Разметка списков при этом осталась**: текст, начинающийся
 * с «- », по-прежнему читается и показывается списком — и если в нём
 * сохранился старый маршрут, он не пропадёт. Вернуть кнопку можно, когда
 * будет на чём проверить.
 */

const props = withDefaults(
  defineProps<{
    /** Подсказка в пустом поле. */
    placeholder?: string
    /** Подпись поля для экранных дикторов; по умолчанию — подсказка. */
    label?: string
    /** Минимальная высота поля. */
    minHeight?: string
    /** Искать ли объекты в справочнике и вставлять ссылками. */
    objects?: boolean
    /** Кого можно упомянуть. Пустой список — кнопки упоминания нет. */
    participants?: MentionOption[]
    /**
     * Поиск человека по строке — для чатов (02.12.2026).
     *
     * В походном чате список участников известен заранее, а в личной
     * переписке упомянуть можно любого человека системы. Тогда вместо
     * готового списка передаётся эта функция: редактор показывает поле
     * поиска и зовёт её с задержкой, а сам про API ничего не знает.
     */
    participantSearch?: (query: string) => Promise<MentionOption[]>
    /** Показывать ли смайлики. */
    emoji?: boolean
    /** Имена уже упомянутых сущностей: токен → подпись. */
    mentions?: MentionNames
    /**
     * Адреса уже упомянутых сущностей: токен → ссылка (08.12.2026).
     *
     * По умолчанию пусто, и на месте имени остаётся неизменяемая вставка
     * `span[data-token]` — так редактор выглядит в чатах и дневнике.
     * Страница правки похода передаёт карту адресов: там заказчик хочет
     * видеть «Витязь» ссылкой, как в «Гостевой». Ctrl+клик открывает её,
     * обычный клик ставит курсор рядом, а `data-token` на якоре сохраняет
     * `[[object:N]]` при записи.
     */
    links?: MentionLinks
    /**
     * Enter отправляет сообщение, Shift+Enter переводит строку (02.12.2026).
     *
     * Включается только у поля отправки: в редакторе правки Enter — обычный
     * перевод строки, иначе нельзя было бы набрать многострочный текст.
     */
    submitOnEnter?: boolean
    /**
     * Превью фото: id → что рисовать вместо серверного файла (07.12.2026).
     *
     * В редакторе фото вставляется сразу, до публикации, и до загрузки
     * показывает локальный blob — вид блока при этом тот же, что при
     * чтении. Карта нужна и для правки записи, у которой фото ещё ждёт
     * отправки.
     */
    photoPreviews?: PhotoPreviews
  }>(),
  {
    placeholder: 'Текст',
    label: '',
    minHeight: '8rem',
    objects: true,
    participants: () => [],
    emoji: false,
    mentions: () => ({}),
    links: () => ({}),
    submitOnEnter: false,
    photoPreviews: () => ({}),
  },
)

const text = defineModel<string>({ required: true })

const emit = defineEmits<{ submit: [] }>()

/** Имена сущностей, которые редактор знает: токен → подпись. */
const names = ref<MentionNames>({ ...props.mentions })

/** Адреса тех же сущностей: пусто — на месте имени вставка без ссылки. */
const linkMap = ref<MentionLinks>({ ...props.links })

const editor = ref<HTMLDivElement | null>(null)
const panel = ref<'none' | 'object' | 'participant' | 'emoji' | 'link'>('none')

/** Открыт ли календарь. Он модалка по центру, а не панель под панелью. */
const isDateOpen = ref(false)

const linkUrl = ref('')
const pickedDate = ref(new Date().toISOString().slice(0, 10))

/**
 * Поиск человека (02.12.2026): строка, найденные, занятость и сбой.
 *
 * Задержка 250 мс — чтобы набор имени не отправлял запрос на каждую букву.
 * Порог — два символа, как у сервера: одна буква найдёт пол-сайта.
 */
const participantQuery = ref('')
const participantOptions = ref<MentionOption[]>([])
const isSearchingParticipants = ref(false)
const participantSearchFailed = ref(false)
let participantTimer: ReturnType<typeof setTimeout> | null = null
let participantRun = 0

/** Кого рисовать в панели: результат поиска или готовый список. */
const visibleParticipants = computed(() =>
  props.participantSearch ? participantOptions.value : props.participants,
)

const participantNeedsMore = computed(
  () => participantQuery.value.trim().length < 2,
)

/** Стоит ли курсор внутри жирного — чтобы кнопка выглядела нажатой. */
const isBold = ref(false)

/**
 * Что редактор отдал наружу последним.
 *
 * Нужно, чтобы отличить свои изменения от чужих: во время набора текст
 * возвращается обратно через `v-model`, и перерисовка сбила бы курсор
 * в середину слова.
 */
let lastEmitted: string | null = null

/**
 * Последнее известное место курсора внутри редактора.
 *
 * Обновляется, когда курсор из редактора уходит, и восстанавливается перед
 * вставкой. Без этого объект, выбранный в поиске, падал в начало текста.
 */
let savedRange: Range | null = null

const isEmpty = computed(() => (text.value ?? '').trim() === '')

const MONTHS_GENITIVE = [
  'января',
  'февраля',
  'марта',
  'апреля',
  'мая',
  'июня',
  'июля',
  'августа',
  'сентября',
  'октября',
  'ноября',
  'декабря',
]

/** Показать текст в редактируемом виде. */
function render() {
  if (!editor.value) return
  const html = markdownToHtml(text.value ?? '', names.value, linkMap.value, {
    previews: props.photoPreviews,
    // В редакторе у фото есть кнопка «убрать»: в режиме чтения она лишняя.
    editable: true,
  })
  if (editor.value.innerHTML !== html) {
    editor.value.innerHTML = html
  }
}

onMounted(() => {
  render()
  // Состояние кнопок меняется вместе с курсором: он встал в жирное слово —
  // кнопка «жирный» должна это показать.
  document.addEventListener('selectionchange', refreshState)
})

onBeforeUnmount(() => {
  document.removeEventListener('selectionchange', refreshState)
  if (participantTimer !== null) clearTimeout(participantTimer)
})

watch(
  () => text.value,
  (next) => {
    if (next === lastEmitted) return
    render()
  },
)

watch(
  () => props.mentions,
  (next) => {
    names.value = { ...names.value, ...next }
    render()
  },
  { deep: true },
)

/**
 * Адреса подтянулись после запроса (08.12.2026) — перерисовать: имя
 * объекта в правке похода должно стать ссылкой, а не остаться вставкой.
 */
watch(
  () => props.links,
  (next) => {
    linkMap.value = { ...linkMap.value, ...next }
    render()
  },
  { deep: true },
)

/**
 * Новое превью фото — перерисовать блок.
 *
 * Только когда курсора в редакторе нет: перерисовка во время набора
 * сбивает каретку, а превью меняется после загрузки фото — то есть
 * ровно тогда, когда человек может печатать продолжение. Живой `src`
 * у блока в этот момент уже правильный (blob), поэтому ждать перерисовки
 * нечего.
 */
watch(
  () => props.photoPreviews,
  () => {
    if (document.activeElement !== editor.value) render()
  },
  { deep: true },
)

watch(participantQuery, (value) => {
  if (!props.participantSearch) return

  const query = value.trim()

  if (participantTimer !== null) clearTimeout(participantTimer)
  participantSearchFailed.value = false

  if (query.length < 2) {
    participantOptions.value = []
    isSearchingParticipants.value = false
    return
  }

  participantTimer = setTimeout(() => {
    void searchParticipants(query)
  }, 250)
})

/**
 * Найти людей по строке через то, что передала страница.
 *
 * Ответ устаревшего запроса выбрасывается: пока человек печатал, ушёл
 * следующий, и старый результат перебил бы новый.
 */
async function searchParticipants(query: string): Promise<void> {
  const search = props.participantSearch

  if (!search) return

  const run = ++participantRun
  isSearchingParticipants.value = true
  participantSearchFailed.value = false

  try {
    const found = await search(query)

    if (run !== participantRun) return

    participantOptions.value = found
  } catch {
    if (run !== participantRun) return

    participantOptions.value = []
    participantSearchFailed.value = true
  } finally {
    if (run === participantRun) isSearchingParticipants.value = false
  }
}

/** Забрать из редактора то, что получилось, и отдать наружу. */
function sync() {
  const markdown = htmlToMarkdown(editor.value?.innerHTML ?? '')
  lastEmitted = markdown
  text.value = markdown
  rememberCaret()
  refreshState()
}

/**
 * Enter — отправить, Shift+Enter — перевод строки (02.12.2026).
 *
 * Работает только у поля отправки (`submitOnEnter`), поэтому редактор
 * правки остаётся обычным многострочным полем. `isComposing` важен для
 * ввода иероглифов и подсказок IME: там Enter подтверждает кандидата,
 * а не отправляет сообщение.
 */
function onEditorKeydown(event: KeyboardEvent): void {
  if (!props.submitOnEnter) return
  if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return
  if (event.altKey || event.ctrlKey || event.metaKey) return

  event.preventDefault()
  emit('submit')
}

/** Запомнить, где стоял курсор. */
function rememberCaret() {
  const selection = window.getSelection()
  if (!selection || selection.rangeCount === 0) return

  const range = selection.getRangeAt(0)
  if (editor.value && range.startContainer && editor.value.contains(range.startContainer)) {
    savedRange = range.cloneRange()
  }
}

/**
 * Вернуть курсор в редактор и отдать место, куда вставлять.
 *
 * Сначала пробуем живое выделение: если человек только что поставил курсор
 * и сразу жмёт кнопку, оно свежее. Если живого нет (фокус ушёл в поиск),
 * берём запомненное.
 */
function restoreCaret(): Range | null {
  const field = editor.value
  if (!field) return null

  field.focus()

  const selection = window.getSelection()
  if (!selection) return null

  if (savedRange && field.contains(savedRange.startContainer)) {
    selection.removeAllRanges()
    selection.addRange(savedRange)
    return savedRange
  }

  return selection.rangeCount > 0 ? selection.getRangeAt(0) : null
}

/**
 * Нужен ли пробел перед вставкой.
 *
 * Пробел нужен, только если слева его нет: иначе объект прилипнет
 * к предыдущему слову. Справа свой пробел **не ставится никогда** —
 * заказчик сказал «обрамляется двумя пробелами, переборщили», и он прав:
 * пробел после объекта либо уже стоит в тексте, либо его поставит человек,
 * когда продолжит фразу.
 */
function needsSpaceBefore(range: Range): boolean {
  const node = range.startContainer

  if (node.nodeType === Node.TEXT_NODE) {
    const before = (node.textContent ?? '').slice(0, range.startOffset)
    return before.length > 0 && !/\s$/.test(before)
  }

  /**
   * Курсор может стоять **между узлами** — так бывает после вставки:
   * `setStartAfter(последний узел)` ставит начало диапазона в родителя.
   * Без этой ветки две вставки подряд склеивались («День 211:50»):
   * предыдущий узел — текст «День 2», а пробела после него нет.
   */
  if (range.startOffset > 0 && node.childNodes.length > 0) {
    const previous = node.childNodes[range.startOffset - 1]
    const before = previous?.textContent ?? ''
    return before.length > 0 && !/\s$/.test(before)
  }

  return false
}

/**
 * Вставить готовый фрагмент туда, где стоит курсор.
 *
 * Через `Range`, а не `execCommand('insertHTML')`: `execCommand` объявлен
 * устаревшим и в тестовой среде его нет вовсе, а `Range` есть и в браузере,
 * и в jsdom — то есть вставку можно проверить, а не надеяться.
 *
 * `spaced` — для объектов и дат: перед ними ставится **один** пробел, если
 * его там нет. После — не ставится: два пробела подряд читаются как ошибка
 * вёрстки, а продолжить фразу человек и так начнёт с пробела.
 */
function insertHtml(html: string, spaced = false) {
  const field = editor.value
  if (!field) return

  const range = restoreCaret()

  if (!range) {
    field.insertAdjacentHTML('beforeend', html)
    sync()
    return
  }

  const prefix = spaced && needsSpaceBefore(range) ? ' ' : ''

  range.deleteContents()

  const fragment = range.createContextualFragment(`${prefix}${html}`)
  const last = fragment.lastChild
  range.insertNode(fragment)

  if (last) {
    const after = document.createRange()
    after.setStartAfter(last)
    after.collapse(true)
    const selection = window.getSelection()
    selection?.removeAllRanges()
    selection?.addRange(after)
    savedRange = after.cloneRange()
  }

  sync()
}

/** Подсветить кнопку «жирный», если курсор внутри жирного. */
function refreshState() {
  if (typeof document.queryCommandState !== 'function') return

  const selection = window.getSelection()
  const inside =
    selection !== null &&
    selection.anchorNode !== null &&
    editor.value?.contains(selection.anchorNode) === true

  if (!inside) return

  try {
    isBold.value = document.queryCommandState('bold')
  } catch {
    isBold.value = false
  }
}

/**
 * Жирный — командой браузера.
 *
 * `execCommand` устарел, но для «сделать выделенное жирным» он по-прежнему
 * простейший и работает во всех браузерах. Своя реализация тут была бы
 * длиннее, а выигрыша нет: жирный — это одно слово в разметке.
 */
function toggleBold() {
  editor.value?.focus()
  restoreCaret()

  if (typeof document.execCommand !== 'function') return

  document.execCommand('bold')
  sync()
}

/** Открыть календарь-модалку. */
function openDatePicker() {
  panel.value = 'none'
  isDateOpen.value = true
}

function togglePanel(next: typeof panel.value) {
  panel.value = panel.value === next ? 'none' : next
}

function insertObject(object: GeoObject) {
  const token = objectToken(object.id)
  names.value = { ...names.value, [token]: object.name }

  // Только строчный фрагмент: блочный разорвал бы абзац надвое.
  // И **без автоматического пробела спереди**: у самого объекта есть
  // отступ, и пробел перед ним читается как лишний.
  insertHtml(inlineMarkdownToHtml(token, names.value, linkMap.value))
  panel.value = 'none'
}

function insertParticipant(participant: MentionOption) {
  const token = userToken(participant.id)
  names.value = { ...names.value, [token]: participant.name }

  insertHtml(inlineMarkdownToHtml(token, names.value, linkMap.value))
  panel.value = 'none'
  participantQuery.value = ''
  participantOptions.value = []
}

function insertEmoji(symbol: string) {
  insertHtml(escapeHtml(symbol))
}

/**
 * Вставить готовый текст в позицию курсора — для кнопок самой страницы.
 *
 * Дневник (16.11.2026) ставит рядом с редактором свои кнопки: текущее
 * время, сегодняшняя дата, номер дня похода. Держать их внутри редактора
 * значило бы научить общий компонент знать про поход; а вставка — ровно
 * то, что он умеет, поэтому наружу отдаётся одна функция, которая ставит
 * текст туда же, куда и остальные вставки: в сохранённый курсор, с одним
 * пробелом перед текстом, если слева его нет.
 */
function insertText(value: string) {
  // Пробел после вставки — как у даты в календаре: курсор остаётся после
  // него, и человек продолжает фразу, а не получает «День 3идём».
  insertHtml(`${escapeHtml(value)} `, true)
}

/** Блок, внутри которого стоит курсор: прямой ребёнок поля. */
function blockOf(node: Node | undefined): HTMLElement | null {
  if (!node) return null

  let element: Element | null =
    node.nodeType === Node.ELEMENT_NODE
      ? (node as Element)
      : node.parentElement

  while (element && element !== editor.value) {
    if (element.parentElement === editor.value) return element as HTMLElement
    element = element.parentElement
  }

  return null
}

/** Пустая строка-разделитель: так же её рисует `markdownToHtml`. */
function blankLine(): HTMLElement {
  const line = document.createElement('div')
  line.appendChild(document.createElement('br'))
  return line
}

/** Готовый узел из HTML-строки. */
function elementOf(html: string): HTMLElement | null {
  const template = document.createElement('template')
  template.innerHTML = html
  return (template.content.firstElementChild as HTMLElement | null) ?? null
}

/**
 * Вставить фотографию блоком на место курсора (07.12.2026).
 *
 * Заказчик: фото — часть текста записи, «как иллюстрация в книге»:
 * отдельный блок на всю ширину, текст до и после. Поэтому абзац под
 * курсором разрывается на «до» и «после», а между ними встают пустые
 * строки и блок фото — ровно те же узлы, которые потом соберёт
 * `markdownToHtml` из сохранённого текста. Иначе первая же перерисовка
 * сдвинула бы блок с места.
 *
 * `previewSrc` — локальный blob для превью до загрузки; `pending` —
 * фото ещё ждёт отправки (офлайн), в блоке будет подпись.
 */
function insertImage(
  url: string,
  previewSrc?: string,
  pending = false,
): void {
  const field = editor.value
  if (!field) return

  const photoId = diaryPhotoId(url)
  const previews: PhotoPreviews =
    previewSrc !== undefined && photoId !== null
      ? { [photoId]: { src: previewSrc, pending } }
      : {}

  const photo = elementOf(
    photoBlockHtml(url, '', { previews, editable: true }),
  )
  if (!photo) return

  const range = restoreCaret()
  const holder = blockOf(range?.startContainer)
  // Список рвать не будем: вставка между `li` сделала бы из блока фото
  // элемент списка. Такое в дневнике не встречается, а чинить разметку
  // списка ради редкого случая — лишний риск.
  const splittable = holder !== null && holder.tagName !== 'LI'

  if (!range || !splittable || holder === null) {
    field.appendChild(blankLine())
    field.appendChild(photo)
    field.appendChild(blankLine())
    placeCaretAfter(photo)
    sync()
    return
  }

  // «После курсора» из текущего абзаца — отдельным блоком под фото.
  const tail = document.createRange()
  tail.setStart(range.startContainer, range.startOffset)
  tail.setEnd(holder, holder.childNodes.length)
  const rest = tail.extractContents()

  let anchor: Element = holder
  anchor = insertAfter(anchor, blankLine())
  anchor = insertAfter(anchor, photo)
  anchor = insertAfter(anchor, blankLine())

  const hasTail =
    (rest.textContent ?? '').trim() !== '' ||
    rest.querySelector?.('img,[data-token]') !== null

  if (hasTail) {
    const after = document.createElement('div')
    after.appendChild(rest)
    anchor = insertAfter(anchor, after)
  }

  const caret = document.createRange()
  caret.setStart(anchor, 0)
  caret.collapse(true)
  const selection = window.getSelection()
  selection?.removeAllRanges()
  selection?.addRange(caret)
  savedRange = caret.cloneRange()

  sync()
}

/** Поставить узел сразу после `anchor` и вернуть его же. */
function insertAfter(anchor: Node, node: Node): Element {
  anchor.parentNode?.insertBefore(node, anchor.nextSibling)
  return node as Element
}

/**
 * Вернуть курсор в конец блока — когда разорвать абзац нельзя.
 *
 * После блока фото курсор ставится в пустую строку за ним: человек
 * продолжает запись ниже картинки, а не возвращается в её середину.
 */
function placeCaretAfter(block: Element): void {
  const line = block.nextElementSibling
  const target = line ?? block.parentElement

  if (!target) return

  const range = document.createRange()
  range.setStart(target, 0)
  range.collapse(true)
  const selection = window.getSelection()
  selection?.removeAllRanges()
  selection?.addRange(range)
  savedRange = range.cloneRange()
}

/**
 * Снять подпись «ждёт отправки» с блока фото — фото уехало.
 *
 * Текст при этом не меняется: в нём с самого начала записан итоговый
 * адрес файла, поэтому после загрузки достаточно убрать подпись.
 */
function markPhotoUploaded(photoId: string): void {
  const field = editor.value
  if (!field) return

  field.querySelectorAll<HTMLElement>('[data-photo-url]').forEach((block) => {
    if (diaryPhotoId(block.dataset.photoUrl ?? '') !== photoId) return
    block.querySelector('[data-photo-pending]')?.remove()
  })
}

defineExpose({ insertText, insertImage, markPhotoUploaded })

/** Дата словами: «12 мая 2027» — так её и пишут в дневнике. */
function formatDate(iso: string): string {
  const date = new Date(`${iso}T00:00:00`)
  if (Number.isNaN(date.getTime())) return iso
  return `${date.getDate()} ${MONTHS_GENITIVE[date.getMonth()]} ${date.getFullYear()}`
}

/** Дату вставляем сразу после выбора в календаре: отдельной кнопки нет. */
function insertDate(iso: string) {
  pickedDate.value = iso
  isDateOpen.value = false

  // Пробел **после** даты: человек продолжает фразу, и без него пришлось бы
  // ставить его самому. У объекта наоборот — пробел только мешает.
  insertHtml(`${escapeHtml(formatDate(iso))} `, true)
}

function insertLink() {
  const url = linkUrl.value.trim()
  if (!url) return

  // Подпись — сам адрес: отдельного поля для текста ссылки пока нет,
  // а адрес в подписи читается лучше, чем пустые скобки.
  insertHtml(inlineMarkdownToHtml(`[${url}](${url})`), true)
  linkUrl.value = ''
  panel.value = 'none'
}

/**
 * Открыть ссылку из текста.
 *
 * Обычный клик по ссылке в редакторе ставит курсор — иначе править текст
 * рядом с ней было бы невозможно. Для перехода нужно удерживать Ctrl
 * (на macOS — Cmd), как в почте и текстовых редакторах.
 */
function onEditorClick(event: MouseEvent) {
  const target = event.target as HTMLElement | null

  /**
   * Крестик у блока фото (07.12.2026).
   *
   * Блок не редактируется по буквам (`contenteditable="false"`), поэтому
   * убрать его выделением и Backspace в разных браузерах получается
   * по-разному. Кнопка убирает ровно блок; текст до и после остаётся.
   */
  if (target?.closest('[data-photo-remove]')) {
    event.preventDefault()
    target.closest('[data-photo-url]')?.remove()
    sync()
    return
  }

  if (!event.ctrlKey && !event.metaKey) return

  const link = target?.closest('a')
  const href = link?.getAttribute('href')
  if (!href) return

  event.preventDefault()
  window.open(href, '_blank', 'noopener')
}

/** Смайлики: набор понятных походных значков, а не палитра на тысячу. */
const EMOJI = [
  '⛰️',
  '🏔️',
  '🔥',
  '🌲',
  '💧',
  '☀️',
  '🌧️',
  '❄️',
  '🚗',
  '🚂',
  '⛺',
  '🥾',
  '📷',
  '🗺️',
  '⚠️',
  '👍',
]
</script>

<template>
  <div class="flex flex-col rounded-xl border border-border">
    <!-- Панель инструментов. Значки, а не буквы: на телефоне подсказки нет -->
    <div class="flex flex-wrap items-center gap-1 border-b border-border p-2">
      <button
        type="button"
        title="Жирный"
        aria-label="Жирный"
        :aria-pressed="isBold"
        class="cursor-pointer rounded-lg border p-1.5 transition-colors"
        :class="
          isBold
            ? 'border-primary bg-field text-primary'
            : 'border-border bg-field text-text hover:border-primary'
        "
        data-test="md-bold"
        @mousedown.prevent
        @click="toggleBold"
      >
        <span class="text-base font-bold leading-none">Ж</span>
      </button>

      <button
        type="button"
        title="Ссылка"
        aria-label="Ссылка"
        class="cursor-pointer rounded-lg border p-1.5 transition-colors"
        :class="
          panel === 'link'
            ? 'border-primary text-primary'
            : 'border-border bg-field text-text hover:border-primary'
        "
        data-test="md-link"
        @mousedown.prevent
        @click="togglePanel('link')"
      >
        <svg
          class="h-5 w-5"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <path d="M10 13a4 4 0 0 0 5.7.4l2.6-2.6a4 4 0 0 0-5.7-5.7l-1.5 1.5" />
          <path d="M14 11a4 4 0 0 0-5.7-.4l-2.6 2.6a4 4 0 0 0 5.7 5.7l1.5-1.5" />
        </svg>
      </button>

      <button
        type="button"
        title="Дата"
        aria-label="Дата"
        class="order-first cursor-pointer rounded-lg border p-1.5 transition-colors"
        :class="
          isDateOpen
            ? 'border-primary text-primary'
            : 'border-border bg-field text-text hover:border-primary'
        "
        data-test="md-date"
        @mousedown.prevent
        @click="openDatePicker"
      >
        <svg
          class="h-5 w-5"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          aria-hidden="true"
        >
          <rect x="3" y="5" width="18" height="16" rx="2" />
          <path d="M3 10h18" />
          <path d="M8 3v4M16 3v4" />
        </svg>
      </button>

      <span class="mx-1 h-5 w-px bg-border" />

      <button
        v-if="objects"
        type="button"
        title="Объект"
        aria-label="Объект"
        class="cursor-pointer rounded-lg border p-1.5 transition-colors"
        :class="
          panel === 'object'
            ? 'border-primary text-primary'
            : 'border-border bg-field text-text hover:border-primary'
        "
        data-test="md-object"
        @click="togglePanel('object')"
      >
        <span class="block h-5 w-5">
          <SidebarIcon name="peak" />
        </span>
      </button>

      <button
        v-if="participants.length > 0 || participantSearch"
        type="button"
        title="Участник"
        aria-label="Участник"
        class="cursor-pointer rounded-lg border p-1.5 transition-colors"
        :class="
          panel === 'participant'
            ? 'border-primary text-primary'
            : 'border-border bg-field text-text hover:border-primary'
        "
        data-test="md-participant"
        @click="togglePanel('participant')"
      >
        <span class="block h-5 w-5">
          <SidebarIcon name="people" />
        </span>
      </button>

      <button
        v-if="emoji"
        type="button"
        title="Смайлики"
        aria-label="Смайлики"
        class="cursor-pointer rounded-lg border px-2 py-1 text-sm transition-colors"
        :class="
          panel === 'emoji'
            ? 'border-primary text-primary'
            : 'border-border bg-field text-text hover:border-primary'
        "
        data-test="md-emoji"
        @click="togglePanel('emoji')"
      >
        🙂
      </button>
    </div>

    <!-- Панели вставки -->
    <div v-if="panel === 'object'" class="border-b border-border p-2">
      <!-- Родитель показывается: имена в справочнике повторяются,
           и «Осиновка» без района — это выбор наугад -->
      <GeoObjectPicker placeholder="Название объекта" @select="insertObject" />
    </div>

    <div
      v-else-if="panel === 'participant'"
      class="flex flex-col gap-2 border-b border-border p-2"
      data-test="participant-options"
    >
      <input
        v-if="participantSearch"
        v-model="participantQuery"
        type="search"
        placeholder="Имя человека"
        aria-label="Поиск человека"
        class="w-full rounded-xl border border-border bg-field px-3 py-2 text-sm text-text focus:border-primary focus:outline-none"
        data-test="participant-search"
      />

      <p
        v-if="participantSearch && participantNeedsMore"
        class="text-xs text-muted"
        data-test="participant-hint"
      >
        Начни вводить имя — от двух букв.
      </p>
      <p v-else-if="isSearchingParticipants" class="text-xs text-muted">Ищем…</p>
      <p
        v-else-if="participantSearchFailed"
        class="text-xs text-muted"
        data-test="participant-error"
      >
        Не удалось найти людей.
      </p>
      <p
        v-else-if="participantSearch && visibleParticipants.length === 0"
        class="text-xs text-muted"
        data-test="participant-empty"
      >
        Никого не нашли.
      </p>

      <div class="flex flex-wrap gap-1">
        <button
          v-for="participant in visibleParticipants"
          :key="participant.id"
          type="button"
          class="flex cursor-pointer items-center gap-1.5 rounded-lg border border-border bg-field px-2 py-1 text-sm text-text transition-colors hover:border-primary"
          data-test="participant-option"
          @click="insertParticipant(participant)"
        >
          <!-- Аватарка помогает различить тёзок: в списке бывает две Анны. -->
          <UserAvatar
            :src="participant.avatarUrl ?? null"
            :alt="participant.name"
            :size="20"
          />
          {{ participant.name }}
        </button>
      </div>
    </div>

    <div
      v-else-if="panel === 'emoji'"
      class="flex flex-wrap gap-1 border-b border-border p-2"
      data-test="emoji-options"
    >
      <button
        v-for="symbol in EMOJI"
        :key="symbol"
        type="button"
        class="cursor-pointer rounded-lg border border-border px-2 py-1 text-base transition-colors hover:border-primary"
        data-test="emoji-option"
        @click="insertEmoji(symbol)"
      >
        {{ symbol }}
      </button>
    </div>

    <div
      v-else-if="panel === 'link'"
      class="flex flex-wrap items-center gap-3 border-b border-border p-2"
    >
      <input
        v-model="linkUrl"
        type="url"
        placeholder="https://"
        class="w-full flex-1 rounded-xl border border-border bg-field px-3 py-2 text-base text-text focus:border-primary focus:outline-none"
        data-test="link-input"
      />

      <button
        type="button"
        class="cursor-pointer rounded-xl border border-primary bg-primary px-3 py-2 text-sm text-white transition-opacity hover:opacity-90"
        data-test="link-insert"
        @click="insertLink"
      >
        Вставить
      </button>
    </div>

    <!-- Поле. У contenteditable нет placeholder, поэтому подсказка лежит
         поверх и не перехватывает клики -->
    <div class="relative">
      <div
        ref="editor"
        contenteditable="true"
        role="textbox"
        aria-multiline="true"
        :aria-label="label || placeholder"
        class="w-full overflow-y-auto rounded-b-xl bg-field px-3 py-2 text-base leading-relaxed text-text focus:outline-none"
        :style="{ minHeight }"
        data-test="md-editor"
        @input="sync"
        @keydown="onEditorKeydown"
        @keyup="rememberCaret"
        @mouseup="rememberCaret"
        @blur="rememberCaret"
        @click="onEditorClick"
      />

      <span v-if="isEmpty" class="pointer-events-none absolute left-3 top-2 text-base text-muted">
        {{ placeholder }}
      </span>
    </div>

    <!-- Календарь — модалка по центру, а не панель под панелью: так его
         видно целиком, и он не толкает текст вниз -->
    <DatePickerModal
      v-if="isDateOpen"
      :value="pickedDate"
      @select="insertDate"
      @close="isDateOpen = false"
    />
  </div>
</template>

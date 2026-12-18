/**
 * Разметка редактора: markdown ↔ HTML.
 *
 * Вынесено из компонента в чистые функции нарочно. Это единственное место
 * в редакторе, где легко ошибиться незаметно: лишняя звёздочка, потерянный
 * перевод строки, съеденная ссылка на объект. Проверять такое в браузере
 * глазами — значит однажды не заметить, а тестами на чистых функциях —
 * дёшево и надёжно. Компонент остаётся тонким: он только даёт браузеру
 * редактировать и зовёт эти две функции.
 *
 * Поддерживается **только то, что умеет панель редактора**: жирный, список,
 * ссылки и ссылки на сущности. Полный markdown не нужен: в походном тексте
 * из оформления бывает жирный и список, остальное — украшательство, а чем
 * меньше разметки, тем меньше способов её сломать.
 *
 * Ссылки на сущности (`[[object:10]]`, `[[user:UUID]]`) в редактируемом
 * виде показываются **именем, а не токеном**: возрастной походник, увидев
 * квадратные скобки, решит, что сломалось. Токен живёт внутри HTML —
 * в неизменяемом `span[data-token]`, поэтому его нельзя случайно стереть
 * по буквам.
 */

/** Что известно про сущность, на которую ссылаются: токен → имя. */
export type MentionNames = Record<string, string>

/**
 * Превью фотографии: что показать вместо серверного файла.
 *
 * Фото — часть текста записи (07.12.2026), и вставляется оно в текст ещё
 * до публикации. Пока файла на сервере нет, показываем локальный blob
 * (`src`) с подписью «ждёт отправки» (`pending`). Когда фото уедет,
 * карта опустеет и в блоке останется обычный адрес файла — текст при этом
 * не меняется: в нём с самого начала записан итоговый URL.
 */
export interface PhotoPreview {
  src: string
  pending: boolean
}

/** Превью по id фото: id из адреса файла → что рисовать. */
export type PhotoPreviews = Record<string, PhotoPreview>

/**
 * Как рисовать: превью фото и режим редактора.
 *
 * `editable` добавляет в блок фото кнопку «убрать»: в режиме чтения она
 * не нужна и только мешает. `thumbnails` — миниатюра 120×120 вместо
 * полноширинного блока (11.12.2026): в ленте Дневника фото 400×400
 * занимало экран целиком. В редакторе блок остаётся большим — иначе
 * фото неудобно править. Полный размер в ленте открывается кликом
 * (`PhotoLightbox`), поэтому уменьшается только вид, а не файл.
 */
export interface RenderOptions {
  previews?: PhotoPreviews
  editable?: boolean
  thumbnails?: boolean
}

/**
 * Путь своего файла в хранилище — и точка.
 *
 * Фото в тексте — это `<img src>`, а `src` с чужого сайта приносит чужие
 * трекеры и чужие картинки в наш дневник. Поэтому пропускаем только
 * `/api/uploads/...` (в том числе с нашим доменом впереди — так адрес
 * выглядит, если его скопировали из адресной строки). Всё остальное
 * остаётся текстом: `![alt](https://чужое)` не станет картинкой.
 */
const OWN_FILE_PATH_RE = /^\/api\/uploads\/[A-Za-z0-9._\-/]+$/

/** Путь `/api/uploads/...` без домена или `null`, если файл не наш. */
export function ownFilePath(url: string): string | null {
  const withoutOrigin = url.replace(/^https?:\/\/[^/]+/i, '')
  return OWN_FILE_PATH_RE.test(withoutOrigin) ? withoutOrigin : null
}

/** Разложить адрес фото дневника на части: поездка, запись, фото. */
export function parseDiaryPhotoUrl(
  url: string,
): { tripId: string; entryId: string; photoId: string } | null {
  const path = ownFilePath(url)
  if (!path) return null

  const legacy =
    /^\/api\/uploads\/photos\/diary\/(\d+)\/([0-9a-f-]{36})\/([0-9a-f-]{36})\.webp$/.exec(
      path,
    )
  if (legacy) {
    return {
      tripId: legacy[1] as string,
      entryId: legacy[2] as string,
      photoId: legacy[3] as string,
    }
  }

  const shared =
    /^\/api\/uploads\/photos\/([0-9a-f-]{36})\.webp$/.exec(path)
  if (!shared) return null

  return {
    tripId: '',
    entryId: '',
    photoId: shared[1] as string,
  }
}

/**
 * Адрес фото дневника — тот же, что построит сервер.
 *
 * Нужен офлайну: там файл ещё не уехал, а в тексте уже должен стоять
 * итоговый адрес, чтобы после отправки ничего не переписывать. С
 * 18.12.2026 все новые фото лежат в общем складе по id фотографии;
 * поездка и запись в адресе больше не участвуют.
 */
export function diaryPhotoUrl(
  _tripId: string,
  _entryId: string,
  photoId: string,
): string {
  return `/api/uploads/photos/${photoId}.webp`
}

/** id фото из адреса — ключ карты превью. */
export function diaryPhotoId(url: string): string | null {
  return parseDiaryPhotoUrl(url)?.photoId ?? null
}

/** Атрибут HTML: кавычки тоже опасны, поэтому экранируем и их. */
function escapeAttr(text: string): string {
  return escapeHtml(text).replace(/"/g, '&quot;').replace(/'/g, '&#39;')
}

/**
 * Блок фотографии в тексте.
 *
 * Один и тот же HTML у редактора, дневника и Альманаха — это и есть
 * требование заказчика: «видно сразу, до публикации, ровно то, что уйдёт
 * в дневник». Полная ширина, скругление, `loading="lazy"` (в ленте
 * дневника фото бывает много), без выезда за 390. В ленте Дневника
 * включается `thumbnails`: 120×120, полный размер — кликом.
 *
 * `data-photo-url` — итоговый адрес файла. Он не меняется, когда blob
 * заменяется серверной картинкой: меняется только `src` при перерисовке.
 */
export function photoBlockHtml(
  url: string,
  alt: string,
  options: RenderOptions = {},
): string {
  const photoId = diaryPhotoId(url)
  const preview = photoId === null ? undefined : options.previews?.[photoId]
  const src = preview?.src ?? url

  const badge =
    preview?.pending === true
      ? '<span data-photo-pending class="absolute inset-x-0 bottom-0 bg-black/55 px-1 py-0.5 text-center text-[10px] text-white">ждёт отправки</span>'
      : ''

  const remove =
    options.editable === true
      ? '<button type="button" data-photo-remove aria-label="Убрать изображение" class="absolute right-2 top-2 flex h-6 w-6 cursor-pointer items-center justify-center rounded-full bg-black/55 text-sm leading-none text-white transition-colors hover:bg-black/75">×</button>'
      : ''

  /** Миниатюра в ленте: квадрат 120×120, полный размер — по клику. */
  const thumbnail = options.thumbnails === true
  const size = thumbnail ? 120 : 400
  const wrapperClass = thumbnail
    ? 'relative my-2 inline-block h-[120px] w-[120px] align-top overflow-hidden rounded-xl border border-border bg-field'
    : 'relative my-2 w-full max-w-full overflow-hidden rounded-xl border border-border bg-field'
  const imageClass = thumbnail
    ? 'block h-full w-full object-cover'
    : 'block aspect-square h-auto w-full max-w-full object-cover'

  return (
    `<div data-photo-url="${escapeAttr(url)}" contenteditable="false"` +
    ` class="${wrapperClass}">` +
    // `width`/`height` — не украшение, а размер блока до загрузки файла:
    // без них ленивая картинка имеет нулевую высоту, и браузер может
    // вообще не начать её грузить (видно было на Альманахе: рамка без
    // фото). Фото у нас всегда квадрат 400×400, поэтому размеры честные;
    // у миниатюры честные 120×120 — это её видимый размер.
    `<img src="${escapeAttr(src)}" alt="${escapeAttr(alt)}" width="${size}" height="${size}" loading="lazy"` +
    ` class="${imageClass}" data-photo-img>` +
    badge +
    remove +
    '</div>'
  )
}

/**
 * Куда ведёт ссылка на сущность: токен → адрес внешней страницы.
 *
 * Отдельная карта, а не поле в `MentionNames`: имя нужно **всегда** (иначе
 * в тексте останется «объект 10»), а ссылка — только в режиме чтения.
 * В редакторе ссылку делать нельзя: `contenteditable` с якорем внутри
 * разваливает правку — по объекту начинают ходить переходом вместо
 * выделения.
 *
 * Участникам страницы пока нет, поэтому пустая карта — норма: текст
 * покажется без ссылки, но с именем.
 */
export type MentionLinks = Record<string, string>

/** Токены ссылок на объекты, найденные в тексте. */
export function extractObjectIds(markdown: string): string[] {
  const found = new Set<string>()
  for (const match of markdown.matchAll(/\[\[object:(\d+)\]\]/g)) {
    found.add(match[1] as string)
  }
  return [...found]
}

/**
 * Токены ссылок на людей, найденные в тексте (02.12.2026).
 *
 * Так же, как объекты: сообщение хранит `[[user:UUID]]`, а имя для подписи
 * добирается одним запросом. Регулярка нарочно шире `extractObjectIds`:
 * id человека — uuid, а не число.
 */
export function extractUserIds(markdown: string): string[] {
  const found = new Set<string>()
  for (const match of markdown.matchAll(/\[\[user:([^\]]+)\]\]/g)) {
    found.add(match[1] as string)
  }
  return [...found]
}

/** Токен ссылки на объект. */
export function objectToken(id: string | number): string {
  return `[[object:${id}]]`
}

/** Токен ссылки на участника. */
export function userToken(id: string): string {
  return `[[user:${id}]]`
}

/** Экранировать текст, чтобы он не стал разметкой. */
export function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

/** Как подписать сущность, имени которой мы не знаем. */
function fallbackName(kind: string, id: string): string {
  return kind === 'object' ? `объект ${id}` : `участник ${id}`
}

/**
 * Подпись ссылки на сущность.
 *
 * Имя **без родителя**: в тексте «Витязь» читается, а «Витязь · Олхинское
 * плато» посреди фразы — мусор. Родитель нужен в фильтре, где имена
 * повторяются, и там он остаётся.
 */
function mentionLabel(kind: string, id: string, names: MentionNames): string {
  const token = kind === 'object' ? objectToken(id) : userToken(id)
  return names[token] ?? fallbackName(kind, id)
}

/**
 * Строчная разметка: жирный, ссылки, ссылки на сущности.
 *
 * Порядок важен. Сначала экранирование, потом сущности, потом markdown:
 * если поменять местами, пользовательский текст со звёздочками превратится
 * в разметку, а вставленный объект — в кашу.
 *
 * Экспортируется отдельно от `markdownToHtml`, потому что **вставка
 * в середину строки не имеет права быть блочной**. `markdownToHtml` для
 * каждой строки делает `<div>`, и вставленный посреди фразы объект разрывал
 * абзац надвое: «Старт [[object:10]]\n конец» вместо «Старт [[object:10]]
 * конец». Для вставки нужен именно строчный фрагмент.
 *
 * **`links` — карта адресов; пустая — имя остаётся вставкой.** Если объекту
 * известна внешняя страница, имя становится ссылкой на неё (`objects.url`,
 * «Природа Байкала»). В чатах, дневнике и требованиях карта пустая, и на
 * месте имени стоит неизменяемый `span` с токеном. Страница правки похода
 * передаёт карту адресов (08.12.2026): заказчик хочет видеть маршрут в правке
 * так же, как в «Гостевой». Ссылка там с `data-token`, поэтому Ctrl+клик её
 * открывает, обычный клик ставит курсор, а сохранение возвращает
 * `[[object:N]]`, а не `[Витязь](…)`.
 */
export function inlineMarkdownToHtml(
  text: string,
  names: MentionNames = {},
  links: MentionLinks = {},
  options: RenderOptions = {},
): string {
  let html = escapeHtml(text)

  html = html.replace(/\[\[(object|user):([^\]]+)\]\]/g, (_match, kind: string, id: string) => {
    const token = kind === 'object' ? objectToken(id) : userToken(id)
    const label = mentionLabel(kind, id, names)
    // id отдельно от токена: у объектов будут свои страницы с историей
    // посещений, у людей — профили (`/people/:id`), и рендеру понадобится
    // id, а не разбирать ради него токен заново.
    const idAttr = ` data-${kind}-id="${escapeHtml(id)}"`

    /**
     * Адрес приходит из справочника или собирается страницей, но проверяем
     * схему всё равно: однажды справочник пополнят руками, и `javascript:`
     * в `href` стал бы исполняемым кодом на нашей странице.
     *
     * Внешний адрес открывается в новой вкладке; внутренний (`/people/…`)
     * — обычной ссылкой внутри приложения: её перехватывает страница,
     * чтобы не перезагружать SPA. Два слэша в начале (`//чужой-сайт`) —
     * это внешний адрес, а не внутренний: их пропускаем.
     */
    const url = links[token]
    if (kind === 'object' && url && /^https?:/i.test(url)) {
      return (
        `<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer"` +
        ` data-token="${escapeHtml(token)}"${idAttr}` +
        ` class="rounded bg-field px-1 text-primary underline">${escapeHtml(label)}</a>`
      )
    }

    /**
     * Человек — только внутренняя ссылка на профиль. Внешний адрес для
     * участника не имеет смысла, а пропускать его значило бы разрешить
     * увести имя человека на чужую страницу.
     */
    if (url && /^\/(?!\/)/.test(url)) {
      return (
        `<a href="${escapeHtml(url)}"` +
        ` data-token="${escapeHtml(token)}"${idAttr}` +
        ` class="rounded bg-field px-1 text-primary underline">${escapeHtml(label)}</a>`
      )
    }

    return (
      `<span data-token="${escapeHtml(token)}"${idAttr}` +
      ` contenteditable="false"` +
      ` class="rounded bg-field px-1 text-primary">${escapeHtml(label)}</span>`
    )
  })

  html = html.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')

  /**
   * Картинки и ссылки — одним проходом.
   *
   * Порядок «сначала картинка» здесь принципиален: `![alt](url)` — это
   * `[alt](url)` с восклицательным знаком, и отдельная обработка ссылок
   * оставила бы от картинки одинокий «!» и ссылку вместо неё.
   *
   * Картинка рисуется только для **своих** файлов (`/api/uploads/...`).
   * Чужой адрес остаётся текстом как есть: иначе кто угодно вставил бы
   * в дневник картинку со своего сервера, а с ней — запрос к чужому
   * домену из нашего приложения.
   */
  html = html.replace(
    /(!?)\[([^\]]*)\]\(([^)\s]+)\)/g,
    (_match, bang: string, text: string, url: string) => {
      if (bang) {
        if (!ownFilePath(url)) return `${bang}[${text}](${url})`

        return photoBlockHtml(url, text, options)
      }

      // Только безопасные схемы. `javascript:` в href — это исполняемый код
      // на нашей странице, а адрес приходит от пользователя.
      if (!/^(https?:|mailto:)/i.test(url)) {
        return escapeHtml(`[${text}](${url})`)
      }

      return `<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${text}</a>`
    },
  )

  return html
}

/** Строка — ровно одна картинка, и файл свой. Такую рисуем блоком. */
function isPhotoLine(line: string): boolean {
  const match = /^!\[[^\]]*\]\(([^)\s]+)\)$/.exec(line)
  return match !== null && ownFilePath(match[1] as string) !== null
}

/**
 * Markdown → HTML для редактирования.
 *
 * Каждая строка — отдельный `<div>`: так браузер понимает перевод строки
 * и не склеивает абзацы. Пустая строка — `<div><br></div>`, иначе браузер
 * выбросит её при первой же правке.
 *
 * `links` прокидывается в строчную разметку: пустая карта (чат, дневник,
 * требования) оставляет объекты неизменяемыми вставками, а страница правки
 * похода передаёт адреса и получает ссылки с тем же токеном.
 */
export function markdownToHtml(
  markdown: string,
  names: MentionNames = {},
  links: MentionLinks = {},
  options: RenderOptions = {},
): string {
  // Пустой текст — пустое поле. Иначе в нём сразу лежал бы `<div><br></div>`,
  // то есть «одна пустая строка», и подсказка о пустом поле спорила бы
  // с содержимым.
  if (markdown === '') return ''

  const lines = markdown.split('\n')
  const html: string[] = []
  let inList = false

  for (const line of lines) {
    const isItem = line.startsWith('- ')

    if (isItem && !inList) {
      html.push('<ul>')
      inList = true
    } else if (!isItem && inList) {
      html.push('</ul>')
      inList = false
    }

    if (isItem) {
      html.push(
        `<li>${inlineMarkdownToHtml(line.slice(2), names, links, options)}</li>`,
      )
    } else if (line.trim() === '') {
      html.push('<div><br></div>')
    } else if (isPhotoLine(line)) {
      // Фото на своей строке — блок, а не строка с картинкой внутри:
      // иначе у него не было бы отступов и он прилипал бы к абзацу.
      html.push(inlineMarkdownToHtml(line, names, links, options))
    } else {
      html.push(`<div>${inlineMarkdownToHtml(line, names, links, options)}</div>`)
    }
  }

  if (inList) html.push('</ul>')

  return html.join('')
}

/** Собрать текст из детей узла. */
function serializeChildren(node: Node): string {
  let out = ''
  node.childNodes.forEach((child) => {
    out += serializeNode(child)
  })
  return out
}

function serializeNode(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? ''
  if (node.nodeType !== Node.ELEMENT_NODE) return ''

  const element = node as HTMLElement

  /**
   * Фото узнаётся по итоговому адресу, а не по `src`.
   *
   * `src` может быть локальным blob'ом (фото ещё не уехало) или уже
   * серверной картинкой — в тексте же должен стоять один и тот же
   * `![alt](url)`. Поэтому адрес берём из `data-photo-url`, а `alt` —
   * из картинки.
   */
  const photoUrl = element.getAttribute('data-photo-url')
  if (photoUrl !== null) {
    const alt = element.querySelector('img')?.getAttribute('alt') ?? ''
    return `![${alt}](${photoUrl})\n`
  }

  const tag = element.tagName.toLowerCase()

  // Ссылка на сущность узнаётся по токену, а не по виду: подпись могла
  // смениться, а токен остаётся.
  const token = element.getAttribute('data-token')
  if (token) return token

  const inner = serializeChildren(element)

  switch (tag) {
    case 'br':
      return '\n'
    case 'strong':
    case 'b':
      return inner.trim() ? `**${inner}**` : inner
    case 'a':
      return `[${inner}](${element.getAttribute('href') ?? ''})`
    case 'li':
      return `- ${inner}\n`
    case 'ul':
    case 'ol':
      return inner
    case 'div':
    case 'p':
      // `<div><br></div>` — это пустая строка, а не «строка с переводом»:
      // иначе между абзацами набирался бы лишний отступ с каждым
      // сохранением.
      return inner === '\n' ? '\n' : `${inner}\n`
    default:
      return inner
  }
}

/** HTML из редактора → markdown. */
export function htmlToMarkdown(html: string): string {
  const root = document.createElement('div')
  root.innerHTML = html

  return serializeChildren(root)
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]+$/gm, '')
    .trim()
}

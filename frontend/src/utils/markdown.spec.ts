import { describe, expect, it } from 'vitest'

import { htmlToMarkdown, markdownToHtml, objectToken, userToken } from '@/utils/markdown'

/**
 * Тесты разметки редактора.
 *
 * Здесь проверяется главное свойство: **текст не портится при правке**.
 * Человек написал маршрут, редактор показал его без разметки, человек
 * сохранил — и в базе должно лежать то же самое. Поэтому кроме прямых
 * превращений проверяется ещё и обратимость: markdown → HTML → markdown
 * обязан вернуть исходное, иначе каждое сохранение потихоньку съедало бы
 * абзацы и звёздочки.
 */
const NAMES = {
  [objectToken('10')]: 'Витязь',
  [userToken('u-1')]: 'Сергей',
}

describe('markdownToHtml', () => {
  it('жирный становится strong', () => {
    expect(markdownToHtml('Идём на **Витязь**')).toContain('<strong>Витязь</strong>')
  })

  it('пустой текст не превращается в пустую строку', () => {
    // Иначе в пустом поле сразу лежал бы `<div><br></div>`, и подсказка
    // «начните печатать» спорила бы с содержимым.
    expect(markdownToHtml('')).toBe('')
  })

  it('строка становится div, пустая — пустым div', () => {
    expect(markdownToHtml('Первая\n\nВторая')).toBe(
      '<div>Первая</div><div><br></div><div>Вторая</div>',
    )
  })

  it('список становится ul, а не дефисами', () => {
    expect(markdownToHtml('- Раз\n- Два')).toBe('<ul><li>Раз</li><li>Два</li></ul>')
  })

  it('объект показывается именем и держит токен внутри', () => {
    const html = markdownToHtml('Старт на [[object:10]]', NAMES)

    expect(html).toContain('>Витязь</span>')
    expect(html).toContain('data-token="[[object:10]]"')
    // Неизменяемый: иначе токен можно стереть по буквам и ссылка исчезнет.
    expect(html).toContain('contenteditable="false"')
  })

  it('объект показывается без родителя', () => {
    const html = markdownToHtml('[[object:10]]', NAMES)

    // В тексте «Витязь» читается, а «Витязь · Олхинское плато» посреди
    // фразы — мусор. Родитель нужен в фильтре, там он и остаётся.
    expect(html).toContain('>Витязь</span>')
    expect(html).not.toContain('Олхинское')
  })

  it('имя неизвестной сущности не выдумывается', () => {
    // Имени нет — показываем понятное «объект 77», а не пустое место
    // и не выдуманное название.
    expect(markdownToHtml('[[object:77]]')).toContain('объект 77')
  })

  it('разметка в тексте пользователя не срабатывает', () => {
    // Он написал «2*3*4» и «<b>», и это должно остаться текстом:
    // экранирование идёт до разметки.
    const html = markdownToHtml('2*3*4 и <b>тег</b>')

    expect(html).toContain('&lt;b&gt;')
    expect(html).not.toContain('<b>')
  })

  it('ссылка становится ссылкой', () => {
    expect(markdownToHtml('[отчёт](https://example.com)')).toContain(
      '<a href="https://example.com"',
    )
  })

  /**
   * В режиме чтения имя объекта — ссылка на его внешнюю страницу
   * («Природа Байкала»). Значит, `links` прокидывается до строчной
   * разметки, а не остаётся в компоненте.
   */
  it('объект со ссылкой становится ссылкой в новом окне', () => {
    const html = markdownToHtml('Старт на [[object:10]]', NAMES, {
      [objectToken('10')]: 'https://nature.baikal.ru/obj.shtml?id=vityaz',
    })

    expect(html).toContain('<a href="https://nature.baikal.ru/obj.shtml?id=vityaz"')
    expect(html).toContain('target="_blank"')
    expect(html).toContain('rel="noopener noreferrer"')
    expect(html).toContain('>Витязь</a>')
    // Токен остаётся внутри ссылки: по нему редактор вернёт markdown.
    expect(html).toContain('data-token="[[object:10]]"')
  })

  it('без адреса объект остаётся неизменяемой вставкой', () => {
    const html = markdownToHtml('Старт на [[object:10]]', NAMES, {})

    expect(html).not.toContain('<a ')
    expect(html).toContain('contenteditable="false"')
  })

  it('опасная схема адреса не превращается в ссылку', () => {
    // Справочник пополняют руками, и однажды там окажется `javascript:`.
    const html = markdownToHtml('[[object:10]]', NAMES, {
      [objectToken('10')]: 'javascript:alert(1)',
    })

    expect(html).not.toContain('href=')
    expect(html).toContain('>Витязь</span>')
  })

  it('участнику ссылка из карты не подставляется: у него нет страницы', () => {
    const html = markdownToHtml('[[user:u-1]]', NAMES, {
      [userToken('u-1')]: 'https://example.com/u-1',
    })

    expect(html).not.toContain('href=')
    expect(html).toContain('Сергей')
  })

  it('внутренняя ссылка на профиль участника работает (16.11.2026)', () => {
    const html = markdownToHtml('Идём с [[user:u-1]]', NAMES, {
      [userToken('u-1')]: '/people/u-1',
    })

    expect(html).toContain('href="/people/u-1"')
    expect(html).toContain('data-user-id="u-1"')
    expect(html).toContain('Сергей')
  })

  it('у упоминания без ссылки всё равно есть id — по нему идёт переход', () => {
    const html = markdownToHtml('Идём с [[user:u-1]]', NAMES)

    expect(html).toContain('data-user-id="u-1"')
    expect(html).not.toContain('href=')
  })

  it('два слэша в начале — внешний адрес, а не внутренний', () => {
    const html = markdownToHtml('[[user:u-1]]', NAMES, {
      [userToken('u-1')]: '//example.com/u-1',
    })

    expect(html).not.toContain('href=')
  })
})

describe('htmlToMarkdown', () => {
  it('strong возвращается звёздочками', () => {
    expect(htmlToMarkdown('<div>Идём на <strong>Витязь</strong></div>')).toBe('Идём на **Витязь**')
  })

  it('список возвращается дефисами', () => {
    expect(htmlToMarkdown('<ul><li>Раз</li><li>Два</li></ul>')).toBe('- Раз\n- Два')
  })

  it('ссылка на объект возвращается токеном, а не именем', () => {
    const html = '<div>Старт на <span data-token="[[object:10]]">Витязь</span></div>'

    expect(htmlToMarkdown(html)).toBe('Старт на [[object:10]]')
  })

  it('пустой div — это пустая строка, а не лишний отступ', () => {
    expect(htmlToMarkdown('<div>Первая</div><div><br></div><div>Вторая</div>')).toBe(
      'Первая\n\nВторая',
    )
  })
})

describe('обратимость', () => {
  const samples = [
    'Идём на **Витязь** через перевал',
    '- Раз\n- Два\n- Три',
    'Первый абзац\n\nВторой абзац',
    'Старт на [[object:10]], идёт [[user:u-1]]',
    'Ссылка [отчёт](https://example.com) и **жирный**',
    '',
  ]

  it.each(samples)('текст не портится: %j', (sample) => {
    const html = markdownToHtml(sample, NAMES)
    expect(htmlToMarkdown(html)).toBe(sample)
  })

  it('двойное превращение ничего не добавляет', () => {
    // Каждое сохранение прогоняет текст туда и обратно: если появится
    // хоть один лишний перевод строки, за десять правок текст уползёт
    // вниз на десять строк.
    const once = htmlToMarkdown(markdownToHtml('Раз\n\nДва', NAMES))
    const twice = htmlToMarkdown(markdownToHtml(once, NAMES))

    expect(twice).toBe(once)
  })
})

/**
 * Фото в тексте записи (07.12.2026).
 *
 * Заказчик: фото — часть текста, «как иллюстрация в книге». Значит,
 * `![alt](url)` в тексте — это картинка, но только своя: чужой адрес
 * остаётся текстом. Обратный путь (`img` → `![alt](url)`) обязателен:
 * иначе каждое сохранение теряло бы фото.
 */
describe('фото в тексте', () => {
  const TRIP = '1674'
  const ENTRY = '4c1f3a84-1111-4111-8111-111111111111'
  const PHOTO = '4c1f3a84-2222-4222-8222-222222222222'
  const URL = `/api/uploads/photos/diary/${TRIP}/${ENTRY}/${PHOTO}.webp`

  it('своё фото рисуется блоком на всю ширину и лениво', () => {
    const html = markdownToHtml(`![](${URL})`, NAMES)

    expect(html).toContain(`data-photo-url="${URL}"`)
    expect(html).toContain('src="' + URL + '"')
    expect(html).toContain('loading="lazy"')
    expect(html).toContain('w-full')
    expect(html).toContain('rounded-xl')
  })

  it('новое фото из общего склада тоже своё', () => {
    const shared = `/api/uploads/photos/${PHOTO}.webp`
    const html = markdownToHtml(`![](${shared})`, NAMES)

    expect(html).toContain(`data-photo-url="${shared}"`)
    expect(html).toContain('src="' + shared + '"')
  })

  it('адрес с нашим доменом — тоже своё фото', () => {
    const html = markdownToHtml(
      `![](https://ph.booba.fvds.ru${URL})`,
      NAMES,
    )

    expect(html).toContain('data-photo-url=')
    expect(html).toContain(`src="https://ph.booba.fvds.ru${URL}"`)
  })

  it('чужой адрес остаётся текстом, а не картинкой', () => {
    const html = markdownToHtml('![](https://example.com/чужое.jpg)', NAMES)

    expect(html).not.toContain('<img')
    expect(html).toContain('https://example.com/чужое.jpg')
  })

  it('превью из IndexedDB заменяет файл и добавляет «ждёт отправки»', () => {
    const html = markdownToHtml(`![](${URL})`, NAMES, {}, {
      previews: { [PHOTO]: { src: 'blob:pending', pending: true } },
      editable: true,
    })

    expect(html).toContain('src="blob:pending"')
    expect(html).toContain('ждёт отправки')
    // Кнопка «убрать» бывает только в редакторе.
    expect(html).toContain('data-photo-remove')
  })

  it('в режиме чтения кнопки «убрать» нет', () => {
    const html = markdownToHtml(`![](${URL})`, NAMES)

    expect(html).not.toContain('data-photo-remove')
  })

  it('миниатюра 120×120 для ленты Дневника, полный размер — кликом', () => {
    // 11.12.2026: полноширинный блок 400×400 занимал экран целиком.
    const html = markdownToHtml(`![](${URL})`, NAMES, {}, { thumbnails: true })

    expect(html).toContain('h-[120px]')
    expect(html).toContain('w-[120px]')
    expect(html).toContain('object-cover')
    expect(html).toContain('width="120"')
    // Адрес файла тот же: клик открывает полный размер, файл не урезается.
    expect(html).toContain('src="' + URL + '"')
    expect(html).toContain('data-photo-img')
  })

  it('img возвращается в ![alt](url), текст до и после цел', () => {
    const markdown = `Дошли до озера.\n\n![Утро](${URL})\n\nСели у воды.`

    expect(htmlToMarkdown(markdownToHtml(markdown, NAMES))).toBe(markdown)
  })
})

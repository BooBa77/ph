import { describe, expect, it } from 'vitest'

import {
  buildPointKml,
  buildTrackKml,
  isZipFile,
  parseKmlFile,
  parseKmzFile,
  readKmzAttachment,
} from '@/utils/kmz'

/**
 * Разбор KMZ/KML в браузере (18.12.2026).
 *
 * Проверяем настоящий ZIP (store и deflate): геометрия и фото находятся,
 * лишние медиа не мешают, координаты в собранном KML не округляются.
 * Свой мини-ZIP на Uint8Array — без Buffer и node:zlib, как в браузере.
 */
function concat(chunks: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0)
  const result = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    result.set(chunk, offset)
    offset += chunk.length
  }
  return result
}

async function deflateRaw(data: Uint8Array): Promise<Uint8Array> {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(data)
      controller.close()
    },
  }).pipeThrough(
    new CompressionStream('deflate-raw') as unknown as TransformStream<
      Uint8Array,
      Uint8Array
    >,
  )
  const chunks: Uint8Array[] = []
  for await (const chunk of stream as unknown as AsyncIterable<Uint8Array>) {
    chunks.push(chunk)
  }
  return concat(chunks)
}

async function makeZip(
  entries: Array<{ name: string; data: Uint8Array }>,
  method: 0 | 8,
): Promise<Uint8Array<ArrayBuffer>> {
  const locals: Uint8Array[] = []
  const centrals: Uint8Array[] = []
  let offset = 0
  const encoder = new TextEncoder()

  for (const entry of entries) {
    const name = encoder.encode(entry.name)
    const body =
      method === 8 ? await deflateRaw(entry.data) : entry.data
    const local = new Uint8Array(30)
    const lv = new DataView(local.buffer)
    lv.setUint32(0, 0x04034b50, true)
    lv.setUint16(4, 20, true)
    lv.setUint16(6, 0x0800, true)
    lv.setUint16(8, method, true)
    lv.setUint32(18, body.length, true)
    lv.setUint32(22, entry.data.length, true)
    lv.setUint16(26, name.length, true)
    locals.push(local, name, body)

    const central = new Uint8Array(46)
    const cv = new DataView(central.buffer)
    cv.setUint32(0, 0x02014b50, true)
    cv.setUint16(4, 20, true)
    cv.setUint16(6, 20, true)
    cv.setUint16(8, 0x0800, true)
    cv.setUint16(10, method, true)
    cv.setUint32(20, body.length, true)
    cv.setUint32(24, entry.data.length, true)
    cv.setUint16(28, name.length, true)
    cv.setUint32(42, offset, true)
    centrals.push(central, name)

    offset += 30 + name.length + body.length
  }

  const directory = concat(centrals)
  const end = new Uint8Array(22)
  const ev = new DataView(end.buffer)
  ev.setUint32(0, 0x06054b50, true)
  ev.setUint16(8, entries.length, true)
  ev.setUint16(10, entries.length, true)
  ev.setUint32(12, directory.length, true)
  ev.setUint32(16, offset, true)
  return concat([...locals, directory, end])
}

const JPEG = new Uint8Array([
  0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1,
])

const KML = `<kml xmlns="http://www.opengis.net/kml/2.2"><Document>
  <Placemark><name>Линия</name>
    <description><![CDATA[<img src="files/one.jpg" />]]></description>
    <LineString><coordinates>60.1,10.1 60.2,10.2</coordinates></LineString>
  </Placemark>
  <Placemark><name>Точка</name><Point><coordinates>60.3,10.3</coordinates></Point></Placemark>
</Document></kml>`

async function kmzFile(method: 0 | 8): Promise<File> {
  const encoder = new TextEncoder()
  const zip = await makeZip(
    [
      { name: 'doc.kml', data: encoder.encode(KML) },
      { name: 'files/one.jpg', data: JPEG },
      { name: 'files/video.mp4', data: new Uint8Array(1024).fill(7) },
    ],
    method,
  )
  return new File([zip], 'test.kmz', {
    type: 'application/vnd.google-earth.kmz',
  })
}

describe('разбор KMZ в браузере', () => {
  it('store: находит линию, точку и фото, видео не считает фото', async () => {
    const file = await kmzFile(0)
    expect(await isZipFile(file)).toBe(true)

    const parsed = await parseKmzFile(file)
    expect(parsed.format).toBe('kmz')
    expect(parsed.segments).toHaveLength(1)
    expect(parsed.segments[0]).toEqual([
      { lng: 60.1, lat: 10.1 },
      { lng: 60.2, lat: 10.2 },
    ])
    expect(parsed.points).toEqual([{ lng: 60.3, lat: 10.3 }])
    expect(parsed.photos).toHaveLength(1)
    expect(parsed.photos[0]).toMatchObject({
      name: 'one.jpg',
      path: 'files/one.jpg',
      mime: 'image/jpeg',
    })
    expect(parsed.photos[0]!.data).toEqual(JPEG)
  })

  it('deflate: сжатый doc.kml и фото тоже читаются', async () => {
    const parsed = await parseKmzFile(await kmzFile(8))
    expect(parsed.segments[0]?.[0]).toEqual({ lng: 60.1, lat: 10.1 })
    expect(parsed.photos[0]?.name).toBe('one.jpg')
  })

  it('KML без ZIP: data-URI фото и геометрия', async () => {
    const base64 = btoa(String.fromCharCode(...JPEG))
    const kml = `<kml xmlns="http://www.opengis.net/kml/2.2"><Document>
      <Placemark><description><![CDATA[<img src="data:image/jpeg;base64,${base64}" />]]></description>
      <LineString><coordinates>60.5,10.5 60.6,10.6</coordinates></LineString></Placemark>
    </Document></kml>`
    const file = new File([kml], 'track.kml', {
      type: 'application/vnd.google-earth.kml+xml',
    })
    expect(await isZipFile(file)).toBe(false)

    const parsed = await parseKmlFile(file)
    expect(parsed.format).toBe('kml')
    expect(parsed.segments[0]?.[1]).toEqual({ lng: 60.6, lat: 10.6 })
    expect(parsed.photos).toHaveLength(1)
    expect(parsed.photos[0]?.mime).toBe('image/jpeg')
    expect(parsed.photos[0]?.data).toEqual(JPEG)
  })

  it('точки KMZ: имя, описание, фото, аудио и видео по своей точке', async () => {
    const audio = new Uint8Array([0x49, 0x44, 0x33, 1, 2, 3])
    const video = new Uint8Array(64).fill(5)
    const kml = `<kml xmlns="http://www.opengis.net/kml/2.2"><Document>
      <Placemark><name>Первая</name>
        <description><![CDATA[<p>Текст первой</p><img src="files/one.jpg" />]]></description>
        <ExtendedData><lc:attachment>files/voice.mp3</lc:attachment><lc:attachment>files/clip.mp4</lc:attachment></ExtendedData>
        <Point><coordinates>60.3,10.3</coordinates></Point></Placemark>
      <Placemark><name>Вторая</name>
        <description>Просто текст</description>
        <Point><coordinates>60.4,10.4</coordinates></Point></Placemark>
    </Document></kml>`
    const encoder = new TextEncoder()
    const zip = await makeZip(
      [
        { name: 'doc.kml', data: encoder.encode(kml) },
        { name: 'files/one.jpg', data: JPEG },
        { name: 'files/voice.mp3', data: audio },
        { name: 'files/clip.mp4', data: video },
      ],
      8,
    )
    const file = new File([zip], 'points.kmz', {
      type: 'application/vnd.google-earth.kmz',
    })

    const parsed = await parseKmzFile(file)
    expect(parsed.pointEntries).toHaveLength(2)
    const first = parsed.pointEntries![0]!
    expect(first).toMatchObject({
      lat: 10.3,
      lng: 60.3,
      name: 'Первая',
      description: 'Текст первой',
    })
    expect(first.photos.map((photo) => photo.name)).toEqual(['one.jpg'])
    expect(first.photos[0]!.data).toEqual(JPEG)
    expect(first.audio).toEqual([
      {
        name: 'voice.mp3',
        path: 'files/voice.mp3',
        mime: 'audio/mpeg',
        kind: 'audio',
      },
    ])
    expect(first.video).toEqual([
      {
        name: 'clip.mp4',
        path: 'files/clip.mp4',
        mime: 'video/mp4',
        kind: 'video',
      },
    ])
    const second = parsed.pointEntries![1]!
    expect(second).toMatchObject({
      lat: 10.4,
      lng: 60.4,
      name: 'Вторая',
      description: 'Просто текст',
    })
    expect(second.photos).toEqual([])
    expect(second.audio).toEqual([])
    expect(second.video).toEqual([])
    expect(await readKmzAttachment(file, 'files/voice.mp3')).toEqual(audio)

    // Одна точка -> минимальный KML без округления координат.
    const pointKml = buildPointKml({ lng: 60.123456789, lat: 10.987654321 })
    expect(pointKml).toContain('<Point><coordinates>60.123456789,10.987654321</coordinates></Point>')
  })

  it('служебный блок Locus (высота, азимут, точность, время) в описание не попадает', async () => {
    const kml = `<kml xmlns="http://www.opengis.net/kml/2.2"><Document>
      <Placemark><name>Дубинина</name>
        <description><![CDATA[<!-- desc_gen:start -->
        <table><tr><td>Высота</td><td>530 m</td></tr>
        <tr><td>Азимут</td><td>93 °</td></tr>
        <tr><td>Точность</td><td>3,8 m</td></tr>
        <tr><td>Создано</td><td>2026-12-20 12:28:18</td></tr></table>
        <!-- desc_gen:end -->]]></description>
        <Point><coordinates>104.325874,52.325895</coordinates></Point></Placemark>
      <Placemark><name>Без блока</name>
        <description><![CDATA[<p>52.325895, 104.325874</p><p>Высота 530 m</p>
        <p>Азимут 93 °</p><p>Точность 3,8 m</p>
        <p>Создано 2026-12-20 12:28:18</p>]]></description>
        <Point><coordinates>104.4,52.4</coordinates></Point></Placemark>
      <Placemark><name>Обычное описание</name>
        <description>Координаты ориентира: 52.325895, 104.325874</description>
        <Point><coordinates>104.5,52.5</coordinates></Point></Placemark>
    </Document></kml>`
    const file = new File([kml], 'locus.kml', {
      type: 'application/vnd.google-earth.kml+xml',
    })

    const parsed = await parseKmlFile(file)
    expect(parsed.pointEntries?.map((entry) => entry.description)).toEqual([
      '',
      '',
      'Координаты ориентира: 52.325895, 104.325874',
    ])
  })

  it('текст desc_user внутри служебного блока Locus сохраняется в описании', async () => {
    const kml = `<kml xmlns="http://www.opengis.net/kml/2.2"><Document>
      <Placemark><name>Точка 25</name>
        <description><![CDATA[<!-- desc_gen:start -->
        <font color="black"><table width="100%"><tr><td width="100%">
        <!-- desc_user:start -->
        Дубинина, развилка на козью тропу
        <!-- desc_user:end -->
        </td></tr><tr><td><table width="100%"><tr><td>Высота</td><td>524 m</td></tr>
        <tr><td>Азимут</td><td>231 °</td></tr>
        <tr><td>Точность</td><td>3,8 m</td></tr>
        <tr><td>Создано</td><td>2026-12-20 12:06:23</td></tr></table></td></tr></table></font>
        <!-- desc_gen:end -->]]></description>
        <Point><coordinates>104.3313371,52.3238612</coordinates></Point></Placemark>
      <Placemark><name>Без текста</name>
        <description><![CDATA[<!-- desc_gen:start -->
        <table><tr><td>Высота</td><td>530 m</td></tr></table>
        <!-- desc_gen:end -->]]></description>
        <Point><coordinates>104.4,52.4</coordinates></Point></Placemark>
    </Document></kml>`
    const file = new File([kml], 'locus-user.kml', {
      type: 'application/vnd.google-earth.kml+xml',
    })

    const parsed = await parseKmlFile(file)
    expect(parsed.pointEntries?.map((entry) => entry.description)).toEqual([
      'Дубинина, развилка на козью тропу',
      '',
    ])
  })

  it('собранный KML не округляет координаты и склеивает сегменты', () => {
    const kml = buildTrackKml([
      [
        { lng: 104.1234567890123, lat: 51.9876543210987 },
        { lng: 104.2, lat: 52 },
      ],
      [
        { lng: 104.3, lat: 52.1 },
        { lng: 104.4, lat: 52.2 },
      ],
    ])
    expect(kml).toContain('104.1234567890123,51.9876543210987')
    expect(kml).toContain('<MultiGeometry>')
    expect((kml.match(/<LineString>/g) ?? []).length).toBe(2)
    expect(kml).not.toContain('data:image')
  })
})

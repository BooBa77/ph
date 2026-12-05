import { canBrowserDecode, looksLikeHeic } from '@/utils/imageDecode'

/**
 * Подготовка фото к отправке (06.12.2026).
 *
 * Заказчик: «Полноразмерные фото не храним. Клиент режет по центру
 * до квадрата 400×400 и отправляет JPEG; сервер sharp: rotate() по EXIF,
 * resize 400×400 cover centre, webp quality 85, без метаданных».
 *
 * Отсюда три шага: проверить, что браузер вообще может прочитать файл
 * (иначе кроп даст пустой квадрат), вырезать центр и отдать JPEG.
 * Сервер повторит кроп и перекодирует в WebP — клиентский кроп нужен,
 * чтобы человек сразу видел, что попадёт в квадрат, и чтобы по сети
 * не уезжал полноразмер.
 *
 * **Почему не показываем кроппер.** У аватарки человек выбирает область
 * сам; для фото дневника и обложки это лишний шаг: фото и так квадратят
 * по центру. Поэтому здесь нет модалки — только предсказуемый результат.
 */

/** Исходник до 25 МБ: больше не тянет ни один телефонный снимок. */
export const MAX_PHOTO_SOURCE_BYTES = 25 * 1024 * 1024

/** Сторона квадрата после кропа — как у аватарок (`AVATAR_SIZE`). */
export const PHOTO_SIZE = 400

/** Качество JPEG на проводе. Сервер всё равно пережмёт в WebP q85. */
export const PHOTO_JPEG_QUALITY = 0.9

/** Понятная человеку ошибка: её текст показывается как есть. */
export class PhotoError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'PhotoError'
  }
}

/** Центральный квадрат: что вырезать из картинки `width × height`. */
export function squareCrop(
  width: number,
  height: number,
): { sx: number; sy: number; size: number } {
  const size = Math.min(width, height)
  return {
    sx: Math.floor((width - size) / 2),
    sy: Math.floor((height - size) / 2),
    size,
  }
}

/**
 * Привести выбранный файл к квадрату 400×400 JPEG.
 *
 * `imageOrientation: 'from-image'` — чтобы вертикальное фото с телефона
 * не легло на бок: EXIF-поворот применяет браузер. Если браузер не умеет
 * этот режим (или нет `createImageBitmap`), берём `<img>`: он применяет
 * EXIF сам.
 */
export async function toSquarePhoto(file: File): Promise<Blob> {
  if (file.size > MAX_PHOTO_SOURCE_BYTES) {
    const megabytes = Math.round(MAX_PHOTO_SOURCE_BYTES / (1024 * 1024))
    throw new PhotoError(`Файл больше ${megabytes} МБ. Выбери фото поменьше.`)
  }

  if (!(await canBrowserDecode(file))) {
    throw new PhotoError(
      looksLikeHeic(file)
        ? 'Фотографии в формате HEIC этот браузер показать не может. Сохрани фото как JPEG или загрузи его с телефона.'
        : 'Не удалось прочитать этот файл как изображение. Выбери другое фото.',
    )
  }

  const bitmap = await decodeBitmap(file)

  try {
    const crop = squareCrop(bitmap.width, bitmap.height)
    const canvas = document.createElement('canvas')
    canvas.width = PHOTO_SIZE
    canvas.height = PHOTO_SIZE

    const context = canvas.getContext('2d')
    if (!context) {
      throw new PhotoError('Не удалось подготовить фото. Попробуй другое.')
    }

    context.drawImage(
      bitmap.source,
      crop.sx,
      crop.sy,
      crop.size,
      crop.size,
      0,
      0,
      PHOTO_SIZE,
      PHOTO_SIZE,
    )

    return await canvasToJpeg(canvas)
  } finally {
    bitmap.close()
  }
}

interface DecodedBitmap {
  source: CanvasImageSource
  width: number
  height: number
  close: () => void
}

/**
 * Декодировать картинку: сначала `createImageBitmap`, при отказе — `<img>`.
 *
 * `createImageBitmap` не умеет HEIC в Chrome/Firefox, но это уже отсечено
 * `canBrowserDecode`. Отказ здесь — чаще всего старый браузер, который
 * не принимает опцию `imageOrientation`.
 */
async function decodeBitmap(file: File): Promise<DecodedBitmap> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file, {
        imageOrientation: 'from-image',
      })
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        close: () => bitmap.close(),
      }
    } catch {
      // Пробуем запасной путь ниже.
    }
  }

  const url = URL.createObjectURL(file)
  try {
    const image = await loadImage(url)
    return {
      source: image,
      width: image.naturalWidth,
      height: image.naturalHeight,
      close: () => URL.revokeObjectURL(url),
    }
  } catch {
    URL.revokeObjectURL(url)
    throw new PhotoError(
      'Не удалось прочитать этот файл как изображение. Выбери другое фото.',
    )
  }
}

/** Загрузить `<img>` и дождаться, пока у него появятся размеры. */
function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error('image decode failed'))
    image.src = url
  })
}

/** `canvas.toBlob` промисом: null от браузера — тоже ошибка. */
function canvasToJpeg(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    try {
      canvas.toBlob(
        (blob) => {
          if (blob) resolve(blob)
          else reject(new PhotoError('Не удалось подготовить фото. Попробуй другое.'))
        },
        'image/jpeg',
        PHOTO_JPEG_QUALITY,
      )
    } catch {
      reject(new PhotoError('Не удалось подготовить фото. Попробуй другое.'))
    }
  })
}

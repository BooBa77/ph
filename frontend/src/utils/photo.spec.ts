import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  MAX_PHOTO_SOURCE_BYTES,
  PhotoError,
  squareCrop,
  toSquarePhoto,
} from '@/utils/photo'

/**
 * Подготовка фото (06.12.2026).
 *
 * Кроп проверяем чистой функцией, ошибки — на входе: размер и HEIC должны
 * давать понятный текст, а не пустой квадрат. Сам canvas в jsdom не
 * рисует, поэтому удачный путь проверяется живым экраном, а не здесь.
 */
const mocks = vi.hoisted(() => ({
  canBrowserDecode: vi.fn(),
}))

vi.mock('@/utils/imageDecode', () => ({
  canBrowserDecode: mocks.canBrowserDecode,
  looksLikeHeic: (file: File) =>
    file.type.includes('heic') ||
    file.type.includes('heif') ||
    file.name.toLowerCase().endsWith('.heic') ||
    file.name.toLowerCase().endsWith('.heif'),
}))

beforeEach(() => {
  mocks.canBrowserDecode.mockReset()
  mocks.canBrowserDecode.mockResolvedValue(true)
})

describe('squareCrop', () => {
  it('режет по центру широкого фото', () => {
    expect(squareCrop(800, 600)).toEqual({ sx: 100, sy: 0, size: 600 })
  })

  it('режет по центру высокого фото', () => {
    expect(squareCrop(600, 800)).toEqual({ sx: 0, sy: 100, size: 600 })
  })

  it('квадрат не двигает', () => {
    expect(squareCrop(400, 400)).toEqual({ sx: 0, sy: 0, size: 400 })
  })
})

describe('toSquarePhoto', () => {
  it('не пускает исходник больше 25 МБ', async () => {
    const file = new File(['x'], 'big.jpg', { type: 'image/jpeg' })
    Object.defineProperty(file, 'size', { value: MAX_PHOTO_SOURCE_BYTES + 1 })

    await expect(toSquarePhoto(file)).rejects.toBeInstanceOf(PhotoError)
    await expect(toSquarePhoto(file)).rejects.toThrow(/больше 25 МБ/)
    expect(mocks.canBrowserDecode).not.toHaveBeenCalled()
  })

  it('объясняет HEIC на десктопе', async () => {
    mocks.canBrowserDecode.mockResolvedValue(false)
    const file = new File(['x'], 'IMG_1234.HEIC', { type: 'image/heic' })

    await expect(toSquarePhoto(file)).rejects.toThrow(/HEIC/)
  })

  it('объясняет нечитаемый файл', async () => {
    mocks.canBrowserDecode.mockResolvedValue(false)
    const file = new File(['x'], 'photo.bin', { type: 'application/octet-stream' })

    await expect(toSquarePhoto(file)).rejects.toThrow(/изображение/)
  })
})

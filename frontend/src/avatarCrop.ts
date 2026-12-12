const allowedAvatarTypes = new Set(['image/png', 'image/jpeg', 'image/webp'])
const maxAvatarFileBytes = 5 * 1024 * 1024
const maxAvatarDataUrlBytes = 48 * 1024
const avatarSize = 128

interface LoadedImageSource {
  source: CanvasImageSource
  width: number
  height: number
  cleanup: () => void
}

async function loadImageSource(file: File): Promise<LoadedImageSource> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file)
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        cleanup: () => bitmap.close(),
      }
    } catch {
      throw new Error('Не удалось прочитать изображение. Выберите другой файл.')
    }
  }

  return new Promise<LoadedImageSource>((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const image = new Image()
    image.onload = () => {
      resolve({
        source: image,
        width: image.naturalWidth,
        height: image.naturalHeight,
        cleanup: () => URL.revokeObjectURL(url),
      })
    }
    image.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error('Не удалось прочитать изображение. Выберите другой файл.'))
    }
    image.src = url
  })
}

function encodeCanvasAvatar(canvas: HTMLCanvasElement): string {
  const candidates: Array<{ mime: string; quality: number }> = [
    { mime: 'image/webp', quality: 0.84 },
    { mime: 'image/webp', quality: 0.7 },
    { mime: 'image/jpeg', quality: 0.84 },
    { mime: 'image/jpeg', quality: 0.7 },
  ]
  const encoder = new TextEncoder()

  for (const { mime, quality } of candidates) {
    const dataUrl = canvas.toDataURL(mime, quality)
    if (!dataUrl.startsWith(`data:${mime};base64,`)) continue
    if (encoder.encode(dataUrl).length <= maxAvatarDataUrlBytes) {
      return dataUrl
    }
  }

  throw new Error('Не удалось сжать изображение до 48 КБ. Выберите другой файл.')
}

/** Валидирует файл, обрезает по центру в 128x128 и кодирует в data URL (WebP/JPEG <= 48 КБ). */
export async function fileToAvatarDataUrl(file: File): Promise<string> {
  if (!allowedAvatarTypes.has(file.type)) {
    throw new Error('Поддерживаются только изображения в форматах PNG, JPEG и WebP.')
  }
  if (file.size <= 0) {
    throw new Error('Выбранный файл пуст.')
  }
  if (file.size > maxAvatarFileBytes) {
    throw new Error('Размер файла не должен превышать 5 МБ.')
  }

  const loaded = await loadImageSource(file)
  try {
    const side = Math.min(loaded.width, loaded.height)
    if (side <= 0) {
      throw new Error('Не удалось определить размеры изображения.')
    }

    const sx = Math.floor((loaded.width - side) / 2)
    const sy = Math.floor((loaded.height - side) / 2)
    const canvas = document.createElement('canvas')
    canvas.width = avatarSize
    canvas.height = avatarSize

    const context = canvas.getContext('2d')
    if (!context) {
      throw new Error('Не удалось обработать изображение в браузере.')
    }

    context.drawImage(loaded.source, sx, sy, side, side, 0, 0, avatarSize, avatarSize)
    return encodeCanvasAvatar(canvas)
  } finally {
    loaded.cleanup()
  }
}

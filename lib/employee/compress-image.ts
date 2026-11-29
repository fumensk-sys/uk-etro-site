import { PHOTO_MAX_SIDE } from "./photos"

/**
 * Сжатие снимка на телефоне перед загрузкой (ТЗ 2.2, 3.2.4): длинная сторона не больше PHOTO_MAX_SIDE,
 * JPEG с качеством 0,82. Фото с камеры весит 3–8 МБ, после сжатия — около 0,5–1,5 МБ, поэтому
 * загрузка по мобильной сети идёт быстрее и не упирается в лимит тела запроса.
 * Если браузер не умеет декодировать формат (например, HEIC вне Safari), отправляем файл как есть:
 * сервер проверит тип по сигнатуре и ответит понятной ошибкой.
 */
export async function compressImage(file: Blob, maxSide = PHOTO_MAX_SIDE, quality = 0.82): Promise<Blob> {
  if (typeof createImageBitmap !== "function" || typeof document === "undefined") return file
  let bitmap: ImageBitmap
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" })
  } catch {
    return file
  }
  try {
    const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height))
    // Небольшой JPEG без уменьшения не пережимаем: только потеряем качество.
    if (scale === 1 && file.type === "image/jpeg" && file.size <= 1.5 * 1024 * 1024) return file
    const canvas = document.createElement("canvas")
    canvas.width = Math.max(1, Math.round(bitmap.width * scale))
    canvas.height = Math.max(1, Math.round(bitmap.height * scale))
    const context = canvas.getContext("2d")
    if (!context) return file
    // Прозрачный PNG в JPEG без подложки стал бы чёрным.
    context.fillStyle = "#ffffff"
    context.fillRect(0, 0, canvas.width, canvas.height)
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", quality))
    return blob && blob.size > 0 && blob.size < file.size ? blob : file
  } finally {
    bitmap.close()
  }
}

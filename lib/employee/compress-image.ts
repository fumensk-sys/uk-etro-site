/**
 * Анти-OOM сжатие снимков перед загрузкой (ТЗ 2.2, 3.2.4; защита iOS Safari):
 * - длинная сторона не больше 2048 px, JPEG 0.8;
 * - один переиспользуемый <canvas> на всё приложение + последовательная очередь;
 * - явное освобождение графической памяти (canvas.width = 1; canvas.height = 1; clearRect) в finally;
 * - безопасный fallback на исходный Blob при ошибке декодирования, пустом или повреждённом результате.
 */

export const COMPRESS_MAX_SIDE = 2048
export const COMPRESS_JPEG_QUALITY = 0.8

export type CompressCanvasLike = {
  width: number
  height: number
  getContext(contextId: "2d"): {
    fillStyle: string | CanvasGradient | CanvasPattern
    fillRect(x: number, y: number, width: number, height: number): void
    clearRect(x: number, y: number, width: number, height: number): void
    drawImage(image: CompressBitmapLike, dx: number, dy: number, dWidth: number, dHeight: number): void
  } | null
  toBlob(callback: (blob: Blob | null) => void, type?: string, quality?: number): void
}

export type CompressBitmapLike = {
  width: number
  height: number
  close(): void
}

export type CompressDeps = {
  decode: (file: Blob) => Promise<CompressBitmapLike>
  getCanvas: () => CompressCanvasLike | null
}

let sharedCanvas: HTMLCanvasElement | null = null
let compressionChain: Promise<unknown> = Promise.resolve()

function getReusableBrowserCanvas(): CompressCanvasLike | null {
  if (typeof document === "undefined") return null
  if (!sharedCanvas) sharedCanvas = document.createElement("canvas")
  return sharedCanvas as unknown as CompressCanvasLike
}

function releaseCanvasMemory(canvas: CompressCanvasLike | null) {
  if (!canvas) return
  try {
    const ctx = canvas.getContext("2d")
    if (ctx && canvas.width > 0 && canvas.height > 0) {
      ctx.clearRect(0, 0, canvas.width, canvas.height)
    }
    // Сжатие до 1×1 немедленно освобождает backing store на iOS Safari (лимит GPU ~384 МБ).
    canvas.width = 1
    canvas.height = 1
    ctx?.clearRect(0, 0, 1, 1)
  } catch {
    // Игнорируем сбой очистки: не мешаем возврату результата.
  }
}

/**
 * Тестируемое ядро сжатия с явной инъекцией декодера и переиспользуемого холста.
 */
export async function compressImageWithDeps(
  file: Blob,
  deps: CompressDeps,
  options: { maxSide?: number; quality?: number } = {},
): Promise<Blob> {
  if (!file || file.size === 0) return file
  const maxSide = options.maxSide ?? COMPRESS_MAX_SIDE
  const quality = options.quality ?? COMPRESS_JPEG_QUALITY

  let bitmap: CompressBitmapLike
  try {
    bitmap = await deps.decode(file)
  } catch {
    return file
  }

  let canvas: CompressCanvasLike | null = null
  try {
    if (bitmap.width <= 0 || bitmap.height <= 0) return file
    const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height))
    // Небольшой JPEG без уменьшения не пережимаем: только потеряем качество.
    if (scale === 1 && file.type === "image/jpeg" && file.size <= 1.5 * 1024 * 1024) {
      return file
    }

    canvas = deps.getCanvas()
    if (!canvas) return file
    canvas.width = Math.max(1, Math.round(bitmap.width * scale))
    canvas.height = Math.max(1, Math.round(bitmap.height * scale))
    const context = canvas.getContext("2d")
    if (!context) return file

    // Подложка под прозрачный PNG, чтобы фон в JPEG не становился чёрным.
    context.fillStyle = "#ffffff"
    context.fillRect(0, 0, canvas.width, canvas.height)
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)

    const blob = await new Promise<Blob | null>((resolve) => {
      try {
        canvas!.toBlob(resolve, "image/jpeg", quality)
      } catch {
        resolve(null)
      }
    })
    // Защита от пустого/битого результата (часто на нехватке памяти Safari): возвращаем оригинал.
    if (!blob || blob.size === 0) return file
    return blob.size < file.size || file.type !== "image/jpeg" ? blob : file
  } catch {
    return file
  } finally {
    try {
      bitmap.close()
    } catch {
      // ignore
    }
    releaseCanvasMemory(canvas)
  }
}

export async function compressImage(
  file: Blob,
  maxSide = COMPRESS_MAX_SIDE,
  quality = COMPRESS_JPEG_QUALITY,
): Promise<Blob> {
  if (typeof createImageBitmap !== "function" || typeof document === "undefined") return file

  // Сериализуем сжатие через единый переиспользуемый canvas, чтобы пачка фото из галереи не плодила буферы.
  const run = compressionChain.then(() =>
    compressImageWithDeps(
      file,
      {
        decode: (source) => createImageBitmap(source, { imageOrientation: "from-image" }),
        getCanvas: getReusableBrowserCanvas,
      },
      { maxSide, quality },
    ),
  )
  compressionChain = run.catch(() => undefined)
  return run
}

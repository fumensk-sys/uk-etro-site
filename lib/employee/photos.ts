/**
 * Фотоотчёт исполнителя (ТЗ 3.2.4) и подпись принимающего (ТЗ 3.2.5): правила без доступа к БД.
 * Файл импортируют и телефон (components/employee), и маршруты — поэтому здесь нет Prisma.
 */

export const PHOTO_STAGES = ["before", "after", "signature"] as const
export type PhotoStage = (typeof PHOTO_STAGES)[number]

/** Значения enum RequestPhotoStage в схеме. */
export const DB_STAGE = { before: "BEFORE", after: "AFTER", signature: "SIGNATURE" } as const satisfies Record<PhotoStage, string>
export type DbPhotoStage = (typeof DB_STAGE)[PhotoStage]

export function stageFromDb(stage: string): PhotoStage {
  return stage === "BEFORE" ? "before" : stage === "AFTER" ? "after" : "signature"
}

export function parsePhotoStage(value: unknown): PhotoStage | null {
  return typeof value === "string" && (PHOTO_STAGES as readonly string[]).includes(value) ? (value as PhotoStage) : null
}

export const PHOTO_STAGE_LABELS: Record<Exclude<PhotoStage, "signature">, string> = {
  before: "До начала работ",
  after: "После выполнения",
}

/**
 * Фото добавляют и убирают после принятия задания и до завершения, в том числе после возврата на
 * доработку. Завершённое задание — уже отчёт: его фото не меняются.
 */
export const PHOTO_EDIT_STATUSES = ["ACCEPTED", "IN_PROGRESS", "PAUSED", "CLARIFICATION", "ON_APPROVAL", "RETURNED"] as const

export function canChangePhotos(status: string): boolean {
  return (PHOTO_EDIT_STATUSES as readonly string[]).includes(status.toUpperCase())
}

/** Не больше 20 снимков на этап: отчёт остаётся обозримым, а ошибка с повторной съёмкой не копится. */
export const MAX_PHOTOS_PER_STAGE = 20

/** Длинная сторона снимка после сжатия на телефоне: текст и шильдики читаются, файл около 0,5–1,5 МБ. */
export const PHOTO_MAX_SIDE = 2048

/**
 * Имя и фамилия принимающего, за которого поставлена подпись: та же форма, что acceptedByName
 * завершения (не меньше двух слов). Подпись без имени или за другое имя к завершению не привяжется.
 */
export function parseSignerName(value: unknown): string | null {
  if (typeof value !== "string") return null
  const name = value.trim().replace(/\s+/g, " ")
  return name.length <= 200 && name.split(" ").length >= 2 ? name : null
}

export function sameSigner(signerName: string | null | undefined, acceptedByName: unknown): boolean {
  const normalize = (value: string) => value.trim().replace(/\s+/g, " ").toLocaleLowerCase("ru").replaceAll("ё", "е")
  return typeof signerName === "string" && typeof acceptedByName === "string" && normalize(signerName) === normalize(acceptedByName)
}

/** Ключ идемпотентности загрузки: один на снимок, повтор после сбоя связи шлёт тот же ключ. */
export function isUploadKey(value: unknown): value is string {
  return typeof value === "string" && /^[\w-]{8,100}$/.test(value)
}

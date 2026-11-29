/**
 * Сброс кеша публичных страниц с помещениями (ISR 120 с: главная, «О компании», каталог,
 * карточки). Вызывается после смены видимости, занятости, плановой даты, готовности или
 * правила показа, чтобы скрытое помещение сразу пропало с сайта, а открытое появилось.
 * Задача premises.availability работает вне запроса: открытое ею помещение сайт покажет
 * после истечения кеша, не позже чем через 120 с (docs/PREMISES-AVAILABILITY.md).
 */

import { revalidatePath } from "next/cache"

const CATALOG_PAGES: Array<[path: string, type?: "page"]> = [
  ["/"],
  ["/about"],
  ["/properties"],
  // Карточки: само помещение и блок «Похожие помещения» на чужих карточках.
  ["/properties/[id]", "page"],
]

export function revalidateCatalog(log: (message: string, details: Record<string, unknown>) => void = console.warn) {
  for (const [path, type] of CATALOG_PAGES) {
    try {
      revalidatePath(path, type)
    } catch (error) {
      // Вне запроса Next.js (тесты, скрипты) кеша нет: изменение уже сохранено.
      log("catalog.revalidate.failed", { path, error: error instanceof Error ? error.message : String(error) })
    }
  }
}

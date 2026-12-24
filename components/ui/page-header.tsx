import type { ReactNode } from "react"
import Link from "next/link"
import { ArrowLeft } from "lucide-react"
import { cn } from "@/lib/utils"

type PageHeaderProps = {
  /** Заголовок раздела: единственный h1 на странице (Prata ≥24px, без font-bold). */
  title: ReactNode
  /** Необязательный id для связи через aria-labelledby. */
  titleId?: string
  /** Короткая надстрочная подпись раздела. */
  eyebrow?: ReactNode
  /** Пояснение под заголовком. */
  description?: ReactNode
  /** Озвучивать динамическое описание через aria-live="polite". */
  descriptionLive?: boolean
  /** Дополнительные классы для описания (например hidden sm:block). */
  descriptionClassName?: string
  /** Ссылка возврата над заголовком. */
  backHref?: string
  backLabel?: string
  /** Кнопки и переключатели справа (на мобильных переносятся ниже). */
  actions?: ReactNode
  className?: string
}

/**
 * Единая компактная фирменная шапка разделов админки и кабинета арендатора (surface-forest).
 * Сохраняет чистый `<h1>` без примесей внутри, чтобы автотесты и скринридеры видели точный текст заголовка.
 */
export function PageHeader({
  title,
  titleId,
  eyebrow,
  description,
  descriptionLive,
  descriptionClassName,
  backHref,
  backLabel,
  actions,
  className,
}: PageHeaderProps) {
  return (
    <header
      className={cn(
        "surface-forest cabinet-forest-header overflow-hidden rounded-2xl px-5 py-4 lg:px-6 lg:py-4",
        className,
      )}
    >
      <div className="space-y-2">
        {backHref && backLabel ? (
          <Link
            href={backHref}
            className="inline-flex min-h-11 items-center gap-2 text-sm text-[#dce2d6] transition-colors hover:text-[#f3f1e9]"
          >
            <ArrowLeft className="size-4 shrink-0" aria-hidden="true" />
            {backLabel}
          </Link>
        ) : null}
        <div className="flex flex-wrap items-start justify-between gap-3 sm:items-center">
          <div className="min-w-0 space-y-1">
            {eyebrow ? <p className="text-xs font-medium tracking-wide text-[#dce2d6]">{eyebrow}</p> : null}
            <h1
              id={titleId}
              className="font-display text-2xl leading-[1.15] tracking-tight text-[#f3f1e9] sm:text-[1.75rem]"
            >
              {title}
            </h1>
            {description ? (
              <p
                className={cn("max-w-[70ch] text-sm leading-snug text-[#dce2d6]", descriptionClassName)}
                aria-live={descriptionLive ? "polite" : undefined}
              >
                {description}
              </p>
            ) : null}
          </div>
          {actions ? <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">{actions}</div> : null}
        </div>
      </div>
    </header>
  )
}

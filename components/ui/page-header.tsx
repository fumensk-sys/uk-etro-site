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
 * Единая шапка разделов админки и кабинета арендатора (УК «ЭТРО»).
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
    <div className={cn("space-y-2", className)}>
      {backHref && backLabel ? (
        <Link
          href={backHref}
          className="inline-flex min-h-11 items-center gap-2 text-sm text-muted-foreground transition-colors hover:text-foreground"
        >
          <ArrowLeft className="size-4 shrink-0" aria-hidden="true" />
          {backLabel}
        </Link>
      ) : null}
      <div className="flex flex-wrap items-start justify-between gap-3 sm:items-end">
        <div className="min-w-0 space-y-1">
          {eyebrow ? <p className="eyebrow">{eyebrow}</p> : null}
          <h1
            id={titleId}
            className="font-display text-2xl leading-tight tracking-tight text-foreground sm:text-3xl"
          >
            {title}
          </h1>
          {description ? (
            <p
              className={cn("text-sm text-muted-foreground sm:text-[15px]", descriptionClassName)}
              aria-live={descriptionLive ? "polite" : undefined}
            >
              {description}
            </p>
          ) : null}
        </div>
        {actions ? <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">{actions}</div> : null}
      </div>
    </div>
  )
}

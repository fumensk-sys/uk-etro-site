"use client"

import { useId, useState } from "react"
import Link from "next/link"
import { ArrowUpRight, ChevronDown, MapPin } from "lucide-react"
import { OrderLink } from "@/components/services/order-link"
import { Collapsible } from "@/components/ui/motion"
import { paragraphs, type PublicServiceOffer } from "@/lib/services/public"
import { cn } from "@/lib/utils"

/** Ряд услуги: название-ссылка, цена и одна строка условий сразу, остальное — в раскрытии. */
export function ServiceRow({ offer }: { offer: PublicServiceOffer }) {
  const [open, setOpen] = useState(false)
  const panelId = useId()
  const description = paragraphs(offer.description)
  const conditions = paragraphs(offer.conditions)
  const territory = offer.territory || offer.scopeLabel
  const glance = [territory, conditions[0]].filter(Boolean).join(" · ")

  return (
    <li className="px-4 pt-3 sm:px-6">
      <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between sm:gap-6">
        <div className="min-w-0">
          <Link
            href={`/services/${offer.slug}`}
            className="inline-flex min-h-11 items-center rounded-md font-semibold leading-snug underline-offset-4 outline-none hover:text-primary hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50"
          >
            {offer.title}
          </Link>
          {offer.summary ? (
            <p className="text-sm leading-relaxed text-muted-foreground">{offer.summary}</p>
          ) : null}
        </div>
        <p className="shrink-0 font-semibold tabular-nums text-primary sm:pt-2.5 sm:text-right">{offer.priceLabel}</p>
      </div>

      <p className="mt-2 flex items-start gap-1.5 text-sm text-muted-foreground">
        <MapPin className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
        <span className="line-clamp-2 min-w-0">{glance}</span>
      </p>

      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((value) => !value)}
        className="mt-2 flex min-h-11 w-full items-center justify-between gap-3 rounded-md border-t border-border/60 text-sm font-medium text-primary outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
      >
        <span>{open ? "Свернуть" : "Описание и условия"}</span>
        <ChevronDown
          className={cn("size-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")}
          aria-hidden="true"
        />
      </button>

      <Collapsible id={panelId} open={open}>
        <div className="pb-5 pt-2">
          {description.length > 0 ? (
            <div className="max-w-prose space-y-2 text-sm leading-relaxed">
              {description.map((paragraph, index) => (
                <p key={index}>{paragraph}</p>
              ))}
            </div>
          ) : null}
          <dl className={cn("grid gap-5 text-sm sm:grid-cols-2", description.length > 0 && "mt-5")}>
            <div>
              <dt className="eyebrow text-muted-foreground">Условия</dt>
              <dd className="mt-1.5 space-y-1.5 leading-relaxed">
                {conditions.length > 0 ? (
                  conditions.map((paragraph, index) => <p key={index}>{paragraph}</p>)
                ) : (
                  <p>Согласуем при обращении.</p>
                )}
              </dd>
            </div>
            <div>
              <dt className="eyebrow text-muted-foreground">Территория</dt>
              <dd className="mt-1.5 leading-relaxed">{territory}</dd>
            </div>
          </dl>
          <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:items-center">
            <OrderLink value={`offer:${offer.id}`}>Заказать эту услугу</OrderLink>
            <Link
              href={`/services/${offer.slug}`}
              className="inline-flex min-h-11 items-center gap-1.5 self-start rounded-md px-1 text-sm font-medium text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50 sm:self-auto"
            >
              Страница услуги
              <ArrowUpRight className="size-4" aria-hidden="true" />
            </Link>
          </div>
        </div>
      </Collapsible>
    </li>
  )
}

"use client"

import { useId, useState } from "react"
import Link from "next/link"
import { ArrowUpRight, ChevronDown, MapPin } from "lucide-react"
import { OrderLink } from "@/components/services/order-link"
import { Collapsible } from "@/components/ui/motion"
import { paragraphs, type PublicServiceOffer } from "@/lib/services/public"
import { cn } from "@/lib/utils"

/** Ряд услуги: название-ссылка, цена и одна строка условий сразу, остальное — в раскрытии. */
export function ServiceRow({ offer, tone = "default" }: { offer: PublicServiceOffer; tone?: "default" | "forest" }) {
  const [open, setOpen] = useState(false)
  const panelId = useId()
  const description = paragraphs(offer.description)
  const conditions = paragraphs(offer.conditions)
  const territory = offer.territory || offer.scopeLabel
  const glance = [territory, conditions[0]].filter(Boolean).join(" · ")
  const forest = tone === "forest"

  return (
    <li className="px-4 pt-3 sm:px-5">
      <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between sm:gap-4">
        <div className="min-w-0">
          <Link
            href={`/services/${offer.slug}`}
            className={cn(
              "inline-flex min-h-11 items-center rounded-md font-semibold leading-snug underline-offset-4 outline-none hover:underline",
              forest
                ? "text-primary-foreground focus-visible:ring-[3px] focus-visible:ring-primary-foreground/50"
                : "text-foreground hover:text-primary focus-visible:ring-[3px] focus-visible:ring-ring/50",
            )}
          >
            {offer.title}
          </Link>
          {offer.summary ? (
            <p className={cn("text-sm leading-relaxed", forest ? "text-primary-foreground/85" : "text-muted-foreground")}>
              {offer.summary}
            </p>
          ) : null}
        </div>
        <p
          className={cn(
            "shrink-0 font-semibold tabular-nums sm:pt-2.5 sm:text-right",
            forest ? "text-primary-foreground" : "text-primary",
          )}
        >
          {offer.priceLabel}
        </p>
      </div>

      <p className={cn("mt-2 flex items-start gap-1.5 text-sm", forest ? "text-primary-foreground/80" : "text-muted-foreground")}>
        <MapPin className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
        <span className="line-clamp-2 min-w-0">{glance}</span>
      </p>

      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((value) => !value)}
        className={cn(
          "mt-2 flex min-h-11 w-full items-center justify-between gap-3 rounded-md border-t text-sm font-medium outline-none",
          forest
            ? "border-primary-foreground/15 text-primary-foreground focus-visible:ring-[3px] focus-visible:ring-primary-foreground/50"
            : "border-border/60 text-primary focus-visible:ring-[3px] focus-visible:ring-ring/50",
        )}
      >
        <span>{open ? "Свернуть" : "Описание и условия"}</span>
        <ChevronDown
          className={cn(
            "size-4 shrink-0 transition-transform",
            forest ? "text-primary-foreground/80" : "text-muted-foreground",
            open && "rotate-180",
          )}
          aria-hidden="true"
        />
      </button>

      <Collapsible id={panelId} open={open}>
        <div className="pb-5 pt-2">
          {description.length > 0 ? (
            <div className={cn("max-w-prose space-y-2 text-sm leading-relaxed", forest && "text-primary-foreground/90")}>
              {description.map((paragraph, index) => (
                <p key={index}>{paragraph}</p>
              ))}
            </div>
          ) : null}
          <dl className={cn("grid gap-5 text-sm sm:grid-cols-2", description.length > 0 && "mt-5")}>
            <div>
              <dt className={cn("text-[13px] font-medium", forest ? "text-primary-foreground/75" : "text-muted-foreground")}>Условия</dt>
              <dd className={cn("mt-1.5 space-y-1.5 leading-relaxed", forest && "text-primary-foreground/90")}>
                {conditions.length > 0 ? (
                  conditions.map((paragraph, index) => <p key={index}>{paragraph}</p>)
                ) : (
                  <p>Согласуем при обращении.</p>
                )}
              </dd>
            </div>
            <div>
              <dt className={cn("text-[13px] font-medium", forest ? "text-primary-foreground/75" : "text-muted-foreground")}>Территория</dt>
              <dd className={cn("mt-1.5 leading-relaxed", forest && "text-primary-foreground/90")}>{territory}</dd>
            </div>
          </dl>
          <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:items-center">
            <OrderLink value={`offer:${offer.id}`} variant={forest ? "secondary" : "default"}>
              Заказать эту услугу
            </OrderLink>
            <Link
              href={`/services/${offer.slug}`}
              className={cn(
                "inline-flex min-h-11 items-center gap-1.5 self-start rounded-md px-1 text-sm font-medium underline-offset-4 outline-none hover:underline sm:self-auto",
                forest
                  ? "text-primary-foreground focus-visible:ring-[3px] focus-visible:ring-primary-foreground/50"
                  : "text-primary focus-visible:ring-[3px] focus-visible:ring-ring/50",
              )}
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

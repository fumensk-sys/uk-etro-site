"use client"

import type { ReactNode } from "react"
import { ArrowRight } from "lucide-react"
import { Button } from "@/components/ui/button"
import { CHOOSE_SERVICE_EVENT, type ChooseServiceDetail } from "./events"

/** Ссылка на форму: без скрипта просто ведёт на #inquiry, со скриптом ещё и предвыбирает услугу. */
export function OrderLink({
  value,
  variant = "default",
  children,
}: {
  value: string
  variant?: "default" | "outline"
  children: ReactNode
}) {
  return (
    <Button asChild size="lg" variant={variant} className="w-full sm:w-auto">
      <a
        href="#inquiry"
        onClick={() =>
          window.dispatchEvent(new CustomEvent<ChooseServiceDetail>(CHOOSE_SERVICE_EVENT, { detail: { value } }))
        }
      >
        {children}
        <ArrowRight className="size-4" aria-hidden="true" />
      </a>
    </Button>
  )
}

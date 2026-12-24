import Link from "next/link"
import {
  AlertTriangle,
  ArrowRight,
  FilePlus2,
  FileSignature,
  FileText,
  MessageSquare,
} from "lucide-react"
import { StatusBadge, requestStatusKey } from "@/components/ui/status-badge"
import { requestStatusView } from "@/lib/requests/status-view"

export type TenantDashboardRecentRequest = {
  id: string
  subject: string
  status: string
  createdAt: string
}

export type TenantDashboardModel = {
  contractNumber?: string | null
  contractDates?: string | null
  unboundMessage?: string | null
  cards: Array<{
    id: "contracts" | "documents" | "requests"
    label: string
    value: number
    available: boolean
    href?: string
  }>
  /** Последние заявки арендатора для блока «Последние заявки»; пусто — блок не показывается. */
  recentRequests?: TenantDashboardRecentRequest[]
}

export function buildTenantDashboardModel(input: {
  activeContracts: number
  documentsCount: number
  newDocumentsCount?: number
  openRequests: number
  documentsEnabled: boolean
  helpdeskEnabled: boolean
  contractNumber?: string | null
  contractDates?: string | null
  unboundMessage?: string | null
  recentRequests?: TenantDashboardRecentRequest[]
}): TenantDashboardModel {
  return {
    contractNumber: input.contractNumber ?? null,
    contractDates: input.contractDates ?? null,
    unboundMessage: input.unboundMessage ?? null,
    recentRequests: input.helpdeskEnabled ? (input.recentRequests ?? []) : [],
    cards: [
      {
        id: "contracts",
        label: "Договоры",
        value: input.documentsEnabled ? input.activeContracts : 0,
        available: input.documentsEnabled,
        href: input.documentsEnabled ? "/dashboard/contracts" : undefined,
      },
      {
        id: "documents",
        label: input.newDocumentsCount ? `Документы · ${input.newDocumentsCount} новых` : "Документы",
        value: input.documentsEnabled ? input.documentsCount : 0,
        available: input.documentsEnabled,
        href: input.documentsEnabled ? "/dashboard/contracts" : undefined,
      },
      {
        id: "requests",
        label: "Заявки",
        value: input.helpdeskEnabled ? input.openRequests : 0,
        available: input.helpdeskEnabled,
        href: input.helpdeskEnabled ? "/dashboard/requests" : undefined,
      },
    ],
  }
}

const CARD_ICONS = {
  contracts: FileSignature,
  documents: FileText,
  requests: MessageSquare,
} as const

export function TenantDashboardView({
  model,
  firstName,
}: {
  model: TenantDashboardModel
  firstName?: string
}) {
  const requestsAvailable = model.cards.some((card) => card.id === "requests" && card.available)
  const recent = model.recentRequests ?? []

  return (
    <div className="space-y-6">
      {/* Компактная фирменная шапка кабинета (surface-forest) */}
      <header className="surface-forest cabinet-forest-header overflow-hidden rounded-2xl px-5 py-4 lg:px-6 lg:py-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0 space-y-1">
            <h1 className="font-display text-2xl leading-[1.15] tracking-tight text-[#f3f1e9] sm:text-[1.75rem]">
              {firstName ? `Добро пожаловать, ${firstName}!` : "Добро пожаловать!"}
            </h1>
            <p className="text-sm leading-snug text-[#dce2d6]">
              Договоры, документы и заявки по вашему помещению.
            </p>
            {model.contractNumber ? (
              <p className="inline-flex w-fit items-center rounded-xl border border-foreground/15 bg-foreground/10 px-3 py-1 text-sm font-medium text-[#f3f1e9] tabular-nums">
                Договор {model.contractNumber}
                {model.contractDates ? ` · ${model.contractDates}` : ""}
              </p>
            ) : null}
          </div>

          {requestsAvailable ? (
            <Link
              href="/dashboard/requests/new"
              className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-full bg-primary px-6 text-sm font-medium text-primary-foreground shadow-xs outline-none transition-[background-color,transform] duration-150 hover:bg-primary/90 focus-visible:ring-[3px] focus-visible:ring-ring/50"
            >
              <FilePlus2 className="size-4" aria-hidden="true" />
              Создать заявку
            </Link>
          ) : null}
        </div>
      </header>

      {model.unboundMessage ? (
        <div
          role="note"
          className="flex items-start gap-3 rounded-2xl border border-warning/35 bg-[#f8e8df]/70 px-4 py-3.5 text-sm text-foreground"
        >
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />
          <p className="leading-relaxed">{model.unboundMessage}</p>
        </div>
      ) : null}

      <div className="grid gap-4 sm:grid-cols-3">
        {model.cards.map((card) => {
          const Icon = CARD_ICONS[card.id]
          return (
            <article
              key={card.id}
              className="surface-1 flex flex-col justify-between rounded-2xl border border-border p-5"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="text-sm font-medium text-muted-foreground">{card.label}</h2>
                  <p className="mt-2 font-sans text-3xl font-semibold leading-none tracking-tight text-foreground tabular-nums">
                    {card.value}
                  </p>
                </div>
                <span
                  aria-hidden="true"
                  className="inline-flex size-10 shrink-0 items-center justify-center rounded-xl bg-accent text-accent-foreground"
                >
                  <Icon className="size-5" />
                </span>
              </div>

              {card.available && card.href ? (
                <Link
                  href={card.href}
                  className="mt-4 inline-flex min-h-11 w-fit items-center gap-1 text-sm font-medium text-primary hover:underline"
                >
                  Открыть <ArrowRight className="size-4" aria-hidden="true" />
                </Link>
              ) : (
                <p className="mt-4 text-sm text-muted-foreground">Функция временно недоступна</p>
              )}
            </article>
          )
        })}
      </div>

      {recent.length > 0 ? (
        <section aria-labelledby="recent-requests">
          <div className="mb-3 flex items-center justify-between gap-3">
            <h2 id="recent-requests" className="text-lg font-semibold text-foreground">
              Последние заявки
            </h2>
            <Link
              href="/dashboard/requests"
              className="inline-flex min-h-11 items-center gap-1 text-sm font-medium text-primary hover:underline"
            >
              Все заявки <ArrowRight className="size-4" aria-hidden="true" />
            </Link>
          </div>
          <ul className="space-y-2.5">
            {recent.map((request) => {
              const status = requestStatusView(request.status)
              return (
                <li key={request.id}>
                  <Link
                    href={`/dashboard/requests/${request.id}`}
                    className="surface-1 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-xl border border-border px-4 py-3.5 outline-none transition-[border-color,box-shadow] duration-150 hover:border-primary/40 hover:shadow-md focus-visible:ring-[3px] focus-visible:ring-ring/50"
                  >
                    <span className="min-w-0 flex-1 basis-52 truncate text-base font-medium text-foreground">
                      {request.subject}
                    </span>
                    <span className="flex shrink-0 items-center gap-3">
                      <StatusBadge status={requestStatusKey(request.status)}>
                        {status.label}
                      </StatusBadge>
                      <span className="text-sm text-muted-foreground tabular-nums">
                        {request.createdAt}
                      </span>
                    </span>
                  </Link>
                </li>
              )
            })}
          </ul>
        </section>
      ) : null}
    </div>
  )
}

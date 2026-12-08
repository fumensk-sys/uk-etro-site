import Link from "next/link"
import { ArrowRight, FilePlus2 } from "lucide-react"
import { HeroSurface, InteractiveCard, Reveal, StaggerList } from "@/components/ui/motion"
import { requestStatusView, type RequestStatusGroup } from "@/lib/requests/status-view"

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

// Цвет статусной полосы у карточки заявки: те же токены, что на странице заявок.
const STRIPE: Record<RequestStatusGroup, string> = {
  new: "border-l-info",
  in_progress: "border-l-warning",
  clarification: "border-l-brass",
  done: "border-l-success",
  rejected: "border-l-muted-foreground/50",
}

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
      <Reveal trigger="mount">
        <HeroSurface className="overflow-hidden rounded-2xl px-6 py-8 sm:px-10 sm:py-10">
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-primary-foreground/70">Личный кабинет арендатора</p>
          <h1 className="mt-3 font-display text-3xl leading-tight tracking-tight sm:text-4xl">
            {firstName ? `Добро пожаловать, ${firstName}!` : "Добро пожаловать!"}
          </h1>
          <p className="mt-2 max-w-xl text-primary-foreground/80">Договор, документы и заявки по вашему помещению.</p>
          {model.unboundMessage ? (
            <p className="mt-3 max-w-xl rounded-lg bg-primary-foreground/10 px-3 py-2 text-sm">{model.unboundMessage}</p>
          ) : null}
          {model.contractNumber ? (
            <p className="mt-3 text-sm tabular-nums">Договор {model.contractNumber}{model.contractDates ? ` · ${model.contractDates}` : ""}</p>
          ) : null}
          {requestsAvailable ? (
            <Link
              href="/dashboard/requests/new"
              className="mt-6 inline-flex h-12 items-center justify-center gap-2 rounded-full bg-secondary px-7 text-[0.9375rem] font-medium text-secondary-foreground outline-none transition-colors hover:bg-secondary/85 focus-visible:ring-[3px] focus-visible:ring-primary-foreground/50"
            >
              <FilePlus2 className="size-4" aria-hidden="true" />
              Создать заявку
            </Link>
          ) : null}
        </HeroSurface>
      </Reveal>

      <StaggerList trigger="mount" className="grid gap-4 sm:grid-cols-3">
        {model.cards.map((card) => (
          <InteractiveCard key={card.id} asChild>
            <article className="grid grid-cols-[1fr_auto] items-center gap-x-4 rounded-2xl border border-border bg-card p-4 shadow-sm sm:block sm:p-5">
              <div>
                <h2 className="text-sm text-muted-foreground">{card.label}</h2>
                <p className="mt-1 text-3xl font-semibold tabular-nums sm:mt-2">{card.value}</p>
              </div>
              {card.available && card.href ? (
                <Link href={card.href} className="inline-flex min-h-11 items-center gap-1 text-sm font-medium text-primary hover:underline sm:mt-3">
                  Открыть <ArrowRight className="size-4" aria-hidden="true" />
                </Link>
              ) : (
                <p className="max-w-32 text-right text-sm text-muted-foreground sm:mt-3 sm:max-w-none sm:text-left">Недоступно на этом этапе</p>
              )}
            </article>
          </InteractiveCard>
        ))}
      </StaggerList>

      {recent.length > 0 ? (
        <section aria-labelledby="recent-requests">
          <div className="mb-3 flex items-center justify-between gap-3">
            <h2 id="recent-requests" className="text-lg font-semibold">Последние заявки</h2>
            <Link href="/dashboard/requests" className="inline-flex min-h-11 items-center gap-1 text-sm font-medium text-primary hover:underline">
              Все заявки <ArrowRight className="size-4" aria-hidden="true" />
            </Link>
          </div>
          <StaggerList as="ul" trigger="mount" className="space-y-3">
            {recent.map((request) => {
              const status = requestStatusView(request.status)
              return (
                <li key={request.id}>
                  <InteractiveCard asChild>
                    <Link
                      href={`/dashboard/requests/${request.id}`}
                      className={`flex flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-xl border border-l-4 bg-card px-4 py-3 shadow-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 ${STRIPE[status.group]}`}
                    >
                      <span className="min-w-0 flex-1 basis-48 truncate font-medium">{request.subject}</span>
                      <span className="text-sm text-muted-foreground">
                        {status.label} · <span className="tabular-nums">{request.createdAt}</span>
                      </span>
                    </Link>
                  </InteractiveCard>
                </li>
              )
            })}
          </StaggerList>
        </section>
      ) : null}
    </div>
  )
}

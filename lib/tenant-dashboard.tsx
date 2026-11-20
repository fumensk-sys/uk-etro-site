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
}): TenantDashboardModel {
  return {
    contractNumber: input.contractNumber ?? null,
    contractDates: input.contractDates ?? null,
    unboundMessage: input.unboundMessage ?? null,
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

export function TenantDashboardView({
  model,
  firstName,
}: {
  model: TenantDashboardModel
  firstName?: string
}) {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-3xl tracking-tight">
          {firstName ? `Добро пожаловать, ${firstName}!` : "Добро пожаловать!"}
        </h1>
        <p className="mt-1 text-muted-foreground">Договор, документы и заявки по вашему помещению.</p>
        {model.unboundMessage ? (
          <p className="mt-2 text-sm text-muted-foreground">{model.unboundMessage}</p>
        ) : null}
        {model.contractNumber ? (
          <p className="mt-2 text-sm">Договор {model.contractNumber}{model.contractDates ? ` · ${model.contractDates}` : ""}</p>
        ) : null}
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        {model.cards.map((card) => (
          <article key={card.id} className="rounded-2xl border border-border p-5">
            <h2 className="text-sm text-muted-foreground">{card.label}</h2>
            <p className="mt-2 font-display text-3xl">{card.value}</p>
            {card.available && card.href ? (
              <a href={card.href} className="mt-3 inline-block text-sm text-primary">
                Открыть
              </a>
            ) : (
              <p className="mt-3 text-sm text-muted-foreground">Недоступно на этом этапе</p>
            )}
          </article>
        ))}
      </div>
    </div>
  )
}


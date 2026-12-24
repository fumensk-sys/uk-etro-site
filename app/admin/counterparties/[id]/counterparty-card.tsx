"use client"

import { useEffect, useMemo, useState, type ReactNode } from "react"
import Link from "next/link"
import { ArrowLeft, Download, Eye, FileSpreadsheet, FileText, Image as ImageIcon, RefreshCw } from "lucide-react"
import { InlineDocumentViewerDialog, type InlineDocumentFile } from "@/components/documents/inline-document-viewer"
import { EdoDocumentsPanel } from "@/components/edo/edo-documents-panel"
import { requestJson } from "@/components/meters/http"
import {
  CONTRACT_STATUS_LABELS,
  COUNTERPARTY_KIND_LABELS,
  DOCUMENT_KIND_LABELS,
  EXTERNAL_SYSTEM_LABELS,
  SIGNING_LABELS,
  isoDay,
  rubles,
} from "@/components/mail/counterparty-labels"
import { MailDomainAutolinkManager } from "@/components/mail/domain-autolink-manager"
import { formatBreakableText } from "@/components/mail/mail-shared"
import { MailWorkspace } from "@/components/mail/mail-workspace"
import { HeroStat, SectionHero } from "@/components/mail/section-hero"
import { Button } from "@/components/ui/button"
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { Reveal, SlidingTabs } from "@/components/ui/motion"
import { Skeleton } from "@/components/ui/skeleton"
import { StatusBadge, type StatusKey } from "@/components/ui/status-badge"
import { DisplayHeadingText } from "@/components/ui/typography-helpers"
import { formatCompactDocumentBadge, formatDocumentSize, resolveInlineViewerKind } from "@/lib/documents/file-kind"
import { formatGuillemets, stripInnFromTitle } from "@/lib/format-ru"
import { cn } from "@/lib/utils"

const CONTRACT_STATUS_KEYS: Record<string, StatusKey> = {
  ACTIVE: "contract_active",
  EXPIRED: "contract_expired",
  TERMINATED: "contract_terminated",
  ARCHIVED: "contract_archived",
}

export type CounterpartyTab = "details" | "contracts" | "mail" | "edo"

type Doc = {
  id: string
  kind: string
  number: string
  date: string | null
  title: string
  signingStatus: string
  fileName: string | null
  mimeType: string | null
  sizeBytes: number | null
  downloadUrl: string
}
type Contract = {
  id: string
  number: string
  date: string | null
  kind: string
  title: string
  startDate: string | null
  endDate: string | null
  terminationDate: string | null
  status: string
  monthlyAmount: string | null
  signingStatus: string
  premises: Array<{
    premiseId: string
    number: string
    building: { id: string; name: string }
    area: number | null
    monthlyRate: string | null
    startDate: string | null
    endDate: string | null
  }>
  amendments: Array<{ id: string; number: string; date: string | null; summary: string; newEndDate: string | null; newMonthlyAmount: string | null; signingStatus: string }>
  documents: Doc[]
}
type Counterparty = {
  id: string
  name: string
  fullName: string
  kind: string | null
  inn: string | null
  kpp: string | null
  ogrn: string | null
  legalAddress: string
  postalAddress: string
  phones: string[]
  emails: string[]
  comment: string
  isArchived: boolean
  externalSystem: string
  portalUserId: string | null
  mailCount: number
  contacts: Array<{ id: string; fullName: string; position: string; phones: string[]; emails: string[] }>
  contracts: Contract[]
  documents: Doc[]
}

type State = { status: "loading" } | { status: "error"; message: string; notFound: boolean } | { status: "ready"; data: Counterparty }

export function CounterpartyCard({
  id,
  mailEnabled,
  edoEnabled = false,
  initialTab,
  canDeleteMail = false,
  canCreateTenantAccount = false,
}: {
  id: string
  mailEnabled: boolean
  edoEnabled?: boolean
  initialTab: CounterpartyTab
  canDeleteMail?: boolean
  canCreateTenantAccount?: boolean
}) {
  const [state, setState] = useState<State>({ status: "loading" })
  const [nonce, setNonce] = useState(0)
  const [tab, setTab] = useState<CounterpartyTab>(initialTab)

  useEffect(() => {
    let cancelled = false
    void (async () => {
      const result = await requestJson<{ counterparty: Counterparty }>(`/api/counterparties/${encodeURIComponent(id)}`)
      if (cancelled) return
      setState(
        result.ok
          ? { status: "ready", data: result.data.counterparty }
          : { status: "error", message: result.error, notFound: result.code === "NOT_FOUND" },
      )
    })()
    return () => {
      cancelled = true
    }
  }, [id, nonce])

  const back = (
    <Button asChild variant="outline">
      <Link href="/admin/counterparties">
        <ArrowLeft aria-hidden="true" />
        Все контрагенты
      </Link>
    </Button>
  )

  if (state.status === "loading") {
    return (
      <div className="min-w-0 space-y-6" role="status" aria-busy="true" aria-label="Загрузка карточки контрагента">
        <Skeleton variant="shimmer" className="h-44 w-full rounded-2xl" />
        <Skeleton variant="shimmer" className="h-11 w-2/3 rounded-full" />
        <Skeleton variant="shimmer" className="h-64 w-full rounded-xl" />
      </div>
    )
  }

  if (state.status === "error") {
    return (
      <div className="min-w-0 space-y-6">
        <SectionHero eyebrow="Контрагенты" title={state.notFound ? "Контрагент не найден" : "Не удалось загрузить карточку"} actions={back} />
        <div className="space-y-3 rounded-xl border border-destructive/30 bg-card p-4" role="alert">
          <p className="text-sm text-destructive">{state.message}</p>
          {state.notFound ? null : (
            <Button type="button" variant="outline" className="min-h-11" onClick={() => setNonce((value) => value + 1)}>
              <RefreshCw aria-hidden="true" />
              Повторить
            </Button>
          )}
        </div>
      </div>
    )
  }

  const data = state.data
  const tabs = [
    { id: "details", label: "Реквизиты и контакты" },
    { id: "contracts", label: `Договоры и помещения (${data.contracts.length})` },
    ...(mailEnabled ? [{ id: "mail", label: `Переписка (${data.mailCount})` }] : []),
    ...(edoEnabled ? [{ id: "edo", label: "Документы ЭДО" }] : []),
  ]

  return (
    <div className="min-w-0 space-y-6">
      <SectionHero
        title={<DisplayHeadingText text={formatGuillemets(stripInnFromTitle(data.name))} />}
        description={
          <span className="tabular-nums">
            {data.isArchived ? "В архиве · " : ""}
            {data.kind ? (COUNTERPARTY_KIND_LABELS[data.kind] ?? data.kind) : "Тип не указан"}
            {data.inn ? ` · ИНН ${data.inn}` : ""}
            {data.kpp ? ` · КПП ${data.kpp}` : ""}
          </span>
        }
        actions={back}
      >
        <dl className="flex flex-wrap items-stretch gap-2">
          <HeroStat label="Договоров" value={data.contracts.length} />
          <HeroStat label="Писем" value={mailEnabled ? data.mailCount : "—"} />
          <HeroStat label="Источник" value={<span className="text-sm font-medium sm:text-base">{EXTERNAL_SYSTEM_LABELS[data.externalSystem] ?? data.externalSystem}</span>} />
        </dl>
      </SectionHero>

      <SlidingTabs
        ariaCurrent="true"
        activeId={tab}
        items={tabs}
        className="scroll-fade-x max-w-full pb-0.5"
        onSelect={(next) => setTab(next as CounterpartyTab)}
      />

      {tab === "details" ? (
        <DetailsTab
          data={data}
          mailEnabled={mailEnabled}
          onRefresh={() => setNonce((value) => value + 1)}
        />
      ) : null}
      {tab === "contracts" ? <ContractsTab data={data} /> : null}
      {tab === "mail" && mailEnabled ? (
        <MailWorkspace
          scope={{ kind: "counterparty", counterpartyId: data.id }}
          canDelete={canDeleteMail}
          canCreateTenantAccount={canCreateTenantAccount}
        />
      ) : null}
      {tab === "edo" && edoEnabled ? (
        <EdoDocumentsPanel
          scope="counterparty"
          counterpartyId={data.id}
          counterpartyPreset={{ id: data.id, name: data.name, inn: data.inn, kpp: data.kpp }}
        />
      ) : null}
    </div>
  )
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid min-w-0 gap-0.5 sm:grid-cols-[11rem_minmax(0,1fr)] sm:gap-3">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words [overflow-wrap:anywhere] text-sm tabular-nums">{children || "—"}</dd>
    </div>
  )
}

function DetailsTab({
  data,
  mailEnabled,
  onRefresh,
}: {
  data: Counterparty
  mailEnabled: boolean
  onRefresh: () => void
}) {
  return (
    <Reveal trigger="mount" className="min-w-0 space-y-6">
      <section aria-labelledby="cp-requisites" className="min-w-0 space-y-3 rounded-2xl border border-border bg-card p-5">
        <h2 id="cp-requisites" className="font-semibold">
          Реквизиты
        </h2>
        <dl className="space-y-2.5">
          <Fact label="Полное название">{data.fullName || data.name}</Fact>
          <Fact label="ИНН">{data.inn}</Fact>
          <Fact label="КПП">{data.kpp}</Fact>
          <Fact label="ОГРН">{data.ogrn}</Fact>
          <Fact label="Юридический адрес">{data.legalAddress}</Fact>
          <Fact label="Почтовый адрес">{data.postalAddress}</Fact>
          <Fact label="Телефоны">{data.phones.join(", ")}</Fact>
          <Fact label="Электронная почта">{data.emails.join(", ")}</Fact>
          <Fact label="Кабинет арендатора">{data.portalUserId ? "Подключён" : "Не подключён"}</Fact>
          {data.comment ? <Fact label="Комментарий">{data.comment}</Fact> : null}
        </dl>
      </section>

      {mailEnabled ? (
        <MailDomainAutolinkManager
          mode="counterparty"
          counterparty={{
            id: data.id,
            name: data.name,
            inn: data.inn,
            isArchived: data.isArchived,
          }}
          onLinked={onRefresh}
        />
      ) : null}

      <section aria-labelledby="cp-contacts" className="min-w-0 space-y-3">
        <h2 id="cp-contacts" className="font-semibold">
          Контактные лица <span className="tabular-nums text-muted-foreground">({data.contacts.length})</span>
        </h2>
        {data.contacts.length === 0 ? (
          <Empty className="border">
            <EmptyHeader>
              <EmptyTitle>Контактных лиц нет</EmptyTitle>
              <EmptyDescription>Контакты приходят из 1С при повторной выгрузке. Письма с их адресов сопоставляются автоматически.</EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <ul className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {data.contacts.map((contact) => (
              <li key={contact.id} className="min-w-0 rounded-xl border border-border bg-card p-4 text-sm">
                <p className="break-words font-medium">{contact.fullName}</p>
                {contact.position ? <p className="break-words text-muted-foreground">{contact.position}</p> : null}
                {contact.phones.length > 0 ? <p className="mt-1.5 break-words tabular-nums">{contact.phones.join(", ")}</p> : null}
                {contact.emails.length > 0 ? <p className="break-words [overflow-wrap:anywhere]">{contact.emails.join(", ")}</p> : null}
              </li>
            ))}
          </ul>
        )}
      </section>
    </Reveal>
  )
}

function normalizeCompareLabel(value: string | null | undefined): string {
  return (value ?? "").trim().replace(/\s+/g, " ").toLowerCase()
}

function buildDocumentPresentation(doc: Doc, duplicateTitle: boolean) {
  const kindLabel = DOCUMENT_KIND_LABELS[doc.kind] ?? "Документ"
  const fallbackTitle = `${kindLabel}${doc.number ? ` № ${doc.number}` : ""}`
  const docTitle = doc.title.trim() || fallbackTitle
  const rawFileName = doc.fileName?.trim() || null
  const hasDistinctFileName = Boolean(
    rawFileName && normalizeCompareLabel(rawFileName) !== normalizeCompareLabel(docTitle),
  )

  // Если в списке несколько файлов с одинаковым заголовком из 1С, выносим имя исходного файла на первую строку,
  // чтобы каждый из файлов мгновенно различался в списке и в шапке просмотрщика.
  const primaryTitle = duplicateTitle && hasDistinctFileName && rawFileName ? rawFileName : docTitle
  const secondaryFileOrTitle =
    duplicateTitle && hasDistinctFileName ? docTitle : hasDistinctFileName ? rawFileName : null

  const viewerKind = resolveInlineViewerKind({
    fileName: rawFileName ?? "",
    mimeType: doc.mimeType,
  })
  const formatBadge = formatCompactDocumentBadge({
    fileName: rawFileName,
    mimeType: doc.mimeType,
  })
  const sizeLabel = formatDocumentSize(doc.sizeBytes)

  const metaParts: string[] = []
  metaParts.push(`${kindLabel}${doc.number ? ` № ${doc.number}` : ""}${doc.date ? ` от ${isoDay(doc.date)}` : ""}`)
  if (sizeLabel) metaParts.push(sizeLabel)
  if (doc.signingStatus) metaParts.push(SIGNING_LABELS[doc.signingStatus] ?? doc.signingStatus)

  return {
    primaryTitle,
    secondaryFileOrTitle,
    rawFileName,
    viewerKind,
    formatBadge,
    metaLine: metaParts.join(" · "),
  }
}

function DocumentList({ documents, label }: { documents: Doc[]; label: string }) {
  const [previewIndex, setPreviewIndex] = useState<number | null>(null)
  const items = useMemo(() => {
    const titleCounts = new Map<string, number>()
    for (const doc of documents) {
      const key = normalizeCompareLabel(doc.title)
      if (!key) continue
      titleCounts.set(key, (titleCounts.get(key) ?? 0) + 1)
    }
    return documents.map((doc) => {
      const key = normalizeCompareLabel(doc.title)
      const duplicateTitle = Boolean(key && (titleCounts.get(key) ?? 0) > 1)
      return { doc, view: buildDocumentPresentation(doc, duplicateTitle) }
    })
  }, [documents])

  const viewerFiles = useMemo<InlineDocumentFile[]>(
    () =>
      items.map(({ doc, view }) => ({
        id: doc.id,
        url: doc.downloadUrl,
        title: view.primaryTitle,
        fileName: view.rawFileName,
        name: view.rawFileName || view.primaryTitle,
        mimeType: doc.mimeType,
        size: doc.sizeBytes,
      })),
    [items],
  )
  if (documents.length === 0) return null
  return (
    <>
      <ul className="min-w-0 space-y-2" aria-label={label}>
        {items.map(({ doc, view }, index) => {
          const Icon =
            view.viewerKind === "spreadsheet"
              ? FileSpreadsheet
              : view.viewerKind === "image"
                ? ImageIcon
                : FileText
          return (
            <li
              key={doc.id}
              className="flex min-w-0 flex-col gap-2 rounded-lg border border-border/70 bg-background px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between"
            >
              <button
                type="button"
                onClick={() => setPreviewIndex(index)}
                className="flex min-h-11 min-w-0 flex-1 items-start gap-2.5 text-left text-sm outline-none transition-colors hover:text-primary focus-visible:ring-[3px] focus-visible:ring-ring/50"
              >
                <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                <span className="min-w-0 flex-1 space-y-1">
                  <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="min-w-0 break-words [overflow-wrap:anywhere] font-medium underline-offset-4 hover:underline">
                      {formatBreakableText(view.primaryTitle)}
                    </span>
                    <span className="inline-flex shrink-0 items-center rounded-md border border-border bg-card px-1.5 py-0.5 text-xs font-medium text-muted-foreground">
                      {view.formatBadge}
                    </span>
                  </span>
                  {view.secondaryFileOrTitle ? (
                    <span className="block break-words [overflow-wrap:anywhere] text-xs text-foreground/80">
                      {view.secondaryFileOrTitle}
                    </span>
                  ) : null}
                  <span className="block break-words text-xs text-muted-foreground tabular-nums">
                    {view.metaLine}
                  </span>
                </span>
              </button>
              <div className="flex shrink-0 flex-wrap gap-2">
                <Button
                  type="button"
                  variant="outline"
                  className="min-h-11"
                  onClick={() => setPreviewIndex(index)}
                  aria-label={`Просмотр: ${view.primaryTitle}`}
                >
                  <Eye aria-hidden="true" />
                  Просмотр
                </Button>
                <Button asChild variant="outline" className="min-h-11">
                  <a
                    href={doc.downloadUrl}
                    download={view.rawFileName || ""}
                    aria-label={`Скачать: ${view.primaryTitle}`}
                  >
                    <Download aria-hidden="true" />
                    Скачать
                  </a>
                </Button>
              </div>
            </li>
          )
        })}
      </ul>
      <InlineDocumentViewerDialog files={viewerFiles} index={previewIndex} onIndexChange={setPreviewIndex} />
    </>
  )
}

function ContractsTab({ data }: { data: Counterparty }) {
  if (data.contracts.length === 0 && data.documents.length === 0) {
    return (
      <Empty className="border">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <FileText aria-hidden="true" />
          </EmptyMedia>
          <EmptyTitle>Договоров нет</EmptyTitle>
          <EmptyDescription>Договоры аренды появятся после выгрузки из 1С.</EmptyDescription>
        </EmptyHeader>
      </Empty>
    )
  }
  return (
    <div className="min-w-0 space-y-6">
      <ul className="min-w-0 space-y-4">
        {data.contracts.map((contract) => (
          <Reveal as="li" key={contract.id} trigger="mount" className="min-w-0">
            <article className="min-w-0 space-y-4 rounded-2xl border border-border bg-card p-5">
              <header className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="font-semibold tabular-nums">
                    Договор № {contract.number} от {isoDay(contract.date)}
                  </h2>
                  <StatusBadge status={CONTRACT_STATUS_KEYS[contract.status] ?? "contract_archived"}>
                    {CONTRACT_STATUS_LABELS[contract.status] ?? contract.status}
                  </StatusBadge>
                </div>
                {contract.title ? <p className="text-sm text-muted-foreground">{contract.title}</p> : null}
                <dl className="grid grid-cols-1 gap-x-6 gap-y-1 text-sm tabular-nums sm:grid-cols-2">
                  <Fact label="Срок">
                    {isoDay(contract.startDate)} — {contract.endDate ? isoDay(contract.endDate) : "бессрочный"}
                  </Fact>
                  {contract.terminationDate ? <Fact label="Расторгнут">{isoDay(contract.terminationDate)}</Fact> : null}
                  <Fact label="Ежемесячно">{rubles(contract.monthlyAmount)}</Fact>
                  <Fact label="Подписание">{SIGNING_LABELS[contract.signingStatus] ?? contract.signingStatus}</Fact>
                </dl>
              </header>

              <section aria-label={`Помещения по договору ${contract.number}`} className="space-y-2">
                <h3 className="text-sm font-semibold">Помещения</h3>
                {contract.premises.length === 0 ? (
                  <p className="text-sm text-muted-foreground">Помещения в договоре не указаны.</p>
                ) : (
                  <ul className="grid grid-cols-1 gap-2 md:grid-cols-2">
                    {contract.premises.map((premise) => (
                      <li key={premise.premiseId} className="rounded-lg border border-border/70 bg-background px-3 py-2 text-sm">
                        <p className="font-medium">
                          {premise.building.name}, помещение {premise.number}
                        </p>
                        <p className="text-xs text-muted-foreground tabular-nums">
                          {premise.area ? `${premise.area.toLocaleString("ru-RU")} кв. м · ` : ""}
                          {rubles(premise.monthlyRate)} в месяц
                          {premise.startDate ? ` · с ${isoDay(premise.startDate)}` : ""}
                          {premise.endDate ? ` по ${isoDay(premise.endDate)}` : ""}
                        </p>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              {contract.amendments.length > 0 ? (
                <section aria-label={`Допсоглашения к договору ${contract.number}`} className="space-y-2">
                  <h3 className="text-sm font-semibold">
                    Допсоглашения <span className="tabular-nums text-muted-foreground">({contract.amendments.length})</span>
                  </h3>
                  <ul className="space-y-2">
                    {contract.amendments.map((amendment) => (
                      <li key={amendment.id} className="rounded-lg border border-border/70 bg-background px-3 py-2 text-sm">
                        <p className="font-medium tabular-nums">
                          Допсоглашение № {amendment.number} от {isoDay(amendment.date)}
                        </p>
                        {amendment.summary ? <p className="text-muted-foreground">{amendment.summary}</p> : null}
                        <p className="text-xs text-muted-foreground tabular-nums">
                          {amendment.newEndDate ? `Новый срок до ${isoDay(amendment.newEndDate)} · ` : ""}
                          {amendment.newMonthlyAmount ? `Новая сумма ${rubles(amendment.newMonthlyAmount)} · ` : ""}
                          {SIGNING_LABELS[amendment.signingStatus] ?? amendment.signingStatus}
                        </p>
                      </li>
                    ))}
                  </ul>
                </section>
              ) : null}

              {contract.documents.length > 0 ? (
                <section aria-label={`Документы по договору ${contract.number}`} className="space-y-2">
                  <h3 className="text-sm font-semibold">Документы</h3>
                  <DocumentList documents={contract.documents} label={`Документы по договору ${contract.number}`} />
                </section>
              ) : null}
            </article>
          </Reveal>
        ))}
      </ul>

      {data.documents.length > 0 ? (
        <section aria-labelledby="cp-docs" className="min-w-0 space-y-2 rounded-2xl border border-border bg-card p-5">
          <h2 id="cp-docs" className="font-semibold">
            Документы контрагента
          </h2>
          <DocumentList documents={data.documents} label="Документы контрагента" />
          <p className="text-xs text-muted-foreground">Каждое скачивание записывается в журнал.</p>
        </section>
      ) : null}
    </div>
  )
}

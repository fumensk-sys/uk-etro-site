"use client"

import { useCallback, useEffect, useId, useMemo, useState } from "react"
import Link from "next/link"
import { toast } from "sonner"
import {
  CheckCircle2,
  CircleAlert,
  Globe,
  Link2,
  Loader2,
  Lock,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  X,
} from "lucide-react"
import { requestJson } from "@/components/meters/http"
import { formatDateTime } from "@/components/mail/mail-shared"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Skeleton } from "@/components/ui/skeleton"
import { StatusBadge } from "@/components/ui/status-badge"
import { validateAutolinkDomain } from "@/lib/mail/domain-autolink"

type RuleView = {
  domain: string
  counterpartyId: string
  counterpartyName: string
  counterpartyInn: string | null
  counterpartyArchived: boolean
  excludeUkStaff: boolean
}

type TakenDomain = {
  domain: string
  counterpartyId: string
  counterpartyName: string
}

type CounterpartyOption = {
  id: string
  name: string
  inn: string | null
  isArchived?: boolean
}

type BackfillSampleItem = {
  id: string
  subject: string
  fromAddress: string
  sentAt: string | null
  receivedAt: string
  domain: string
  counterpartyId: string
  counterpartyName: string
}

type BackfillRuleCount = {
  domain: string
  counterpartyId: string
  counterpartyName: string
  eligibleCount: number
  linkedCount: number
}

type BackfillReport = {
  dryRun: boolean
  scannedCount: number
  eligibleCount: number
  linkedCount: number
  skippedAlreadyLinked: number
  skippedUkStaff: number
  skippedServiceMailbox: number
  skippedDismissed: number
  skippedAmbiguous: number
  byRule: BackfillRuleCount[]
  sample: BackfillSampleItem[]
}

type LoadState =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; rules: RuleView[]; takenDomains: TakenDomain[] }

type BackfillTarget = {
  domain?: string
  counterpartyId?: string
  title: string
}

export type MailDomainAutolinkManagerProps =
  | {
      mode: "counterparty"
      counterparty: { id: string; name: string; inn?: string | null; isArchived?: boolean }
      onLinked?: () => void
    }
  | {
      mode: "global"
      onLinked?: () => void
    }

function pluralMessages(count: number): string {
  const mod100 = Math.abs(count) % 100
  const mod10 = mod100 % 10
  if (mod100 >= 11 && mod100 <= 19) return `${count} писем`
  if (mod10 === 1) return `${count} письмо`
  if (mod10 >= 2 && mod10 <= 4) return `${count} письма`
  return `${count} писем`
}

export function MailDomainAutolinkManager(props: MailDomainAutolinkManagerProps) {
  const isCounterpartyMode = props.mode === "counterparty"
  const fixedCounterparty = isCounterpartyMode ? props.counterparty : null
  const isArchivedTarget = Boolean(fixedCounterparty?.isArchived)

  const [state, setState] = useState<LoadState>({ status: "loading" })
  const [reloadNonce, setReloadNonce] = useState(0)

  const [domainDraft, setDomainDraft] = useState("")
  const [domainError, setDomainError] = useState("")
  const [excludeUkStaff, setExcludeUkStaff] = useState(true)
  const [adding, setAdding] = useState(false)
  const [busyDomain, setBusyDomain] = useState<string | null>(null)
  const [confirmRemoveDomain, setConfirmRemoveDomain] = useState<string | null>(null)

  // Поиск контрагента для глобального режима в /admin/settings#group-mailboxes.
  const [cpQuery, setCpQuery] = useState("")
  const [cpLoading, setCpLoading] = useState(false)
  const [cpResults, setCpResults] = useState<CounterpartyOption[]>([])
  const [selectedCp, setSelectedCp] = useState<CounterpartyOption | null>(null)
  const [cpError, setCpError] = useState("")

  // Диалог подтверждения допрогона уже полученных писем.
  const [backfillTarget, setBackfillTarget] = useState<BackfillTarget | null>(null)

  const baseId = useId()
  const domainInputId = `${baseId}-domain`
  const staffCheckboxId = `${baseId}-exclude-staff`
  const cpSearchId = `${baseId}-cp-search`

  useEffect(() => {
    let cancelled = false
    void (async () => {
      const url = fixedCounterparty
        ? `/api/mail/domain-autolink?counterpartyId=${encodeURIComponent(fixedCounterparty.id)}`
        : "/api/mail/domain-autolink"
      const result = await requestJson<{ rules: RuleView[]; takenDomains: TakenDomain[] }>(url)
      if (cancelled) return
      if (!result.ok) {
        setState({ status: "error", message: result.error })
        return
      }
      setState({ status: "ready", rules: result.data.rules ?? [], takenDomains: result.data.takenDomains ?? [] })
    })()
    return () => {
      cancelled = true
    }
  }, [fixedCounterparty, reloadNonce])

  // Поиск контрагентов в глобальном режиме (с небольшой задержкой на ввод).
  useEffect(() => {
    if (isCounterpartyMode) return
    const query = cpQuery.trim()
    if (!query) return
    let cancelled = false
    const timer = window.setTimeout(() => {
      setCpLoading(true)
      void (async () => {
        const result = await requestJson<{ items: CounterpartyOption[] }>(
          `/api/counterparties?q=${encodeURIComponent(query)}&archived=false&pageSize=8`,
        )
        if (cancelled) return
        setCpLoading(false)
        setCpResults(result.ok ? (result.data.items ?? []) : [])
      })()
    }, 220)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [cpQuery, isCounterpartyMode])

  const rules = useMemo(() => (state.status === "ready" ? state.rules : []), [state])
  const takenDomains = useMemo(() => (state.status === "ready" ? state.takenDomains : []), [state])

  const validateDraft = useCallback(
    (raw: string, targetCounterpartyId: string | null): { ok: true; domain: string } | { ok: false; message: string } => {
      const checked = validateAutolinkDomain(raw)
      if (!checked.ok) return checked
      const taken = takenDomains.find((item) => item.domain === checked.domain)
      if (taken) {
        if (targetCounterpartyId && taken.counterpartyId === targetCounterpartyId) {
          return { ok: false, message: `Домен «${checked.domain}» уже добавлен для этого контрагента.` }
        }
        return {
          ok: false,
          message: `Домен «${checked.domain}» уже привязан к контрагенту «${taken.counterpartyName}».`,
        }
      }
      return checked
    },
    [takenDomains],
  )

  async function handleAddRule() {
    if (adding || isArchivedTarget) return
    const targetCpId = fixedCounterparty?.id ?? selectedCp?.id ?? null
    if (!targetCpId) {
      setCpError("Выберите контрагента из списка.")
      return
    }
    const checked = validateDraft(domainDraft, targetCpId)
    if (!checked.ok) {
      setDomainError(checked.message)
      return
    }

    setAdding(true)
    setDomainError("")
    setCpError("")
    const result = await requestJson<{ rule: RuleView }>("/api/mail/domain-autolink", {
      method: "POST",
      body: {
        domain: checked.domain,
        counterpartyId: targetCpId,
        excludeUkStaff,
      },
    })
    setAdding(false)
    if (!result.ok) {
      setDomainError(result.error)
      return
    }
    setDomainDraft("")
    setExcludeUkStaff(true)
    if (!isCounterpartyMode) {
      setSelectedCp(null)
      setCpQuery("")
      setCpResults([])
    }
    toast.success(`Добавлено правило автопривязки для домена @${result.data.rule.domain}.`)
    setReloadNonce((n) => n + 1)
  }

  async function handleToggleExcludeStaff(rule: RuleView, nextValue: boolean) {
    if (busyDomain) return
    setBusyDomain(rule.domain)
    const result = await requestJson<{ rule: RuleView }>("/api/mail/domain-autolink", {
      method: "PATCH",
      body: {
        domain: rule.domain,
        counterpartyId: fixedCounterparty?.id,
        excludeUkStaff: nextValue,
      },
    })
    setBusyDomain(null)
    if (!result.ok) {
      toast.error(result.error)
      return
    }
    toast.success(
      nextValue
        ? `Для @${rule.domain} включено исключение адресов сотрудников УК.`
        : `Для @${rule.domain} исключение адресов сотрудников УК снято.`,
    )
    setReloadNonce((n) => n + 1)
  }

  async function handleRemoveRule(rule: RuleView) {
    if (busyDomain) return
    setBusyDomain(rule.domain)
    const result = await requestJson<{ ok: true }>("/api/mail/domain-autolink", {
      method: "DELETE",
      body: {
        domain: rule.domain,
        counterpartyId: fixedCounterparty?.id,
      },
    })
    setBusyDomain(null)
    setConfirmRemoveDomain(null)
    if (!result.ok) {
      toast.error(result.error)
      return
    }
    toast.success(`Правило для домена @${rule.domain} удалено.`)
    setReloadNonce((n) => n + 1)
  }

  const activeRulesCount = rules.filter((rule) => !rule.counterpartyArchived).length

  return (
    <section
      aria-labelledby={`${baseId}-heading`}
      data-testid="domain-autolink-manager"
      className="min-w-0 space-y-4 rounded-2xl border border-border bg-card p-5"
    >
      <div className="flex min-w-0 flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-start sm:justify-between">
        <div className="min-w-0 flex-1 space-y-1.5 sm:basis-[18rem]">
          <h2 id={`${baseId}-heading`} className="flex min-w-0 items-start gap-2 text-base font-semibold leading-snug text-foreground">
            <Globe className="mt-1 size-4 shrink-0 text-primary" aria-hidden="true" />
            <span className="min-w-0 break-words">Автопривязка входящих писем по домену отправителя</span>
          </h2>
          <p className="min-w-0 max-w-full whitespace-normal text-wrap break-words [overflow-wrap:anywhere] text-sm leading-relaxed text-muted-foreground">
            Входящие письма с указанного корпоративного домена отправителя автоматически связываются с контрагентом.
            Служебные ящики УК (включая <span className="font-mono text-foreground">uk_zayavka@eag.su</span>) и
            технические адреса архива исключены.{" "}
            <strong className="font-medium text-foreground">В кабинет арендатора письма не публикуются.</strong>
          </p>
        </div>

        {activeRulesCount > 0 ? (
          <Button
            type="button"
            variant="outline"
            className="h-auto min-h-11 max-w-full shrink-0 whitespace-normal py-2 text-center sm:whitespace-nowrap"
            data-testid="domain-autolink-backfill-trigger"
            onClick={() =>
              setBackfillTarget({
                counterpartyId: fixedCounterparty?.id,
                title: fixedCounterparty
                  ? `Привязать уже полученные письма для «${fixedCounterparty.name}»`
                  : "Привязать уже полученные письма по всем правилам",
              })
            }
          >
            <Link2 aria-hidden="true" />
            Привязать уже полученные письма
          </Button>
        ) : null}
      </div>

      {state.status === "loading" ? (
        <div className="space-y-2.5" role="status" aria-busy="true" aria-label="Загрузка правил автопривязки">
          <Skeleton variant="shimmer" className="h-14 w-full rounded-xl" />
          <Skeleton variant="shimmer" className="h-11 w-2/3 rounded-xl" />
        </div>
      ) : state.status === "error" ? (
        <div
          role="alert"
          className="flex flex-col gap-3 rounded-xl border border-destructive/40 bg-destructive/5 p-4 text-sm sm:flex-row sm:items-center sm:justify-between"
        >
          <p className="flex items-start gap-2 text-destructive">
            <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <span>{state.message}</span>
          </p>
          <Button type="button" variant="outline" className="min-h-11 shrink-0" onClick={() => setReloadNonce((n) => n + 1)}>
            <RefreshCw aria-hidden="true" />
            Повторить
          </Button>
        </div>
      ) : (
        <>
          {rules.length === 0 ? (
            <p className="min-w-0 rounded-xl border border-dashed border-border bg-[var(--surface-sunken)]/50 px-4 py-3 text-wrap break-words text-sm text-muted-foreground">
              {isCounterpartyMode
                ? "Для этого контрагента корпоративные домены ещё не заданы. Добавьте домен ниже (например, eag.su)."
                : "Правила автопривязки по домену ещё не настроены. Выберите контрагента и укажите его корпоративный домен."}
            </p>
          ) : (
            <ul className="min-w-0 space-y-3" aria-label="Настроенные домены автопривязки">
              {rules.map((rule) => {
                const isBusy = busyDomain === rule.domain
                const isConfirmingRemove = confirmRemoveDomain === rule.domain
                const toggleId = `${baseId}-rule-staff-${rule.domain}`
                return (
                  <li
                    key={rule.domain}
                    data-testid={`domain-autolink-rule-${rule.domain}`}
                    className="min-w-0 space-y-3 rounded-xl border border-border bg-background/60 p-4"
                  >
                    <div className="flex min-w-0 flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <StatusBadge tone="info" icon={Globe}>
                            <span className="break-all font-mono">*@{rule.domain}</span>
                          </StatusBadge>
                          {rule.excludeUkStaff ? (
                            <StatusBadge tone="progress" icon={ShieldCheck}>
                              Сотрудники УК исключены
                            </StatusBadge>
                          ) : (
                            <StatusBadge tone="warning">
                              Включая адреса сотрудников УК
                            </StatusBadge>
                          )}
                          {rule.counterpartyArchived ? (
                            <StatusBadge tone="neutral">Контрагент в архиве</StatusBadge>
                          ) : null}
                        </div>
                        {!isCounterpartyMode ? (
                          <p className="break-words text-sm text-foreground">
                            Контрагент:{" "}
                            <Link
                              href={`/admin/counterparties/${rule.counterpartyId}`}
                              className="font-medium underline-offset-4 hover:underline"
                            >
                              {rule.counterpartyName}
                            </Link>
                            {rule.counterpartyInn ? (
                              <span className="ml-1.5 font-mono text-xs text-muted-foreground tabular-nums">
                                ИНН {rule.counterpartyInn}
                              </span>
                            ) : null}
                          </p>
                        ) : null}
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        {!rule.counterpartyArchived ? (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="min-h-11"
                            disabled={isBusy}
                            onClick={() =>
                              setBackfillTarget({
                                domain: rule.domain,
                                counterpartyId: rule.counterpartyId,
                                title: `Привязать уже полученные письма с *@${rule.domain}`,
                              })
                            }
                          >
                            <Link2 aria-hidden="true" />
                            Привязать письма
                          </Button>
                        ) : null}

                        {isConfirmingRemove ? (
                          <div className="flex items-center gap-1.5">
                            <Button
                              type="button"
                              variant="destructive"
                              size="sm"
                              className="min-h-11"
                              disabled={isBusy}
                              onClick={() => void handleRemoveRule(rule)}
                            >
                              {isBusy ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Trash2 aria-hidden="true" />}
                              Подтвердить удаление
                            </Button>
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              className="min-h-11"
                              disabled={isBusy}
                              onClick={() => setConfirmRemoveDomain(null)}
                            >
                              Отмена
                            </Button>
                          </div>
                        ) : (
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="min-h-11 text-destructive hover:bg-destructive/10 hover:text-destructive"
                            disabled={isBusy}
                            aria-label={`Удалить правило для домена ${rule.domain}`}
                            onClick={() => setConfirmRemoveDomain(rule.domain)}
                          >
                            <Trash2 aria-hidden="true" />
                            Удалить
                          </Button>
                        )}
                      </div>
                    </div>

                    <div className="flex min-w-0 items-start gap-3 border-t border-border/60 pt-3">
                      <Checkbox
                        id={toggleId}
                        checked={rule.excludeUkStaff}
                        disabled={isBusy}
                        onCheckedChange={(checked) => void handleToggleExcludeStaff(rule, checked === true)}
                        className="mt-1 size-5 shrink-0"
                      />
                      <label htmlFor={toggleId} className="min-w-0 flex-1 cursor-pointer space-y-0.5 break-words text-sm">
                        <span className="block font-medium text-foreground">Исключать адреса сотрудников УК</span>
                        <span className="block break-words [overflow-wrap:anywhere] text-xs text-muted-foreground">
                          Активные сотрудники УК с адресом на домене <span className="font-mono">@{rule.domain}</span>{" "}
                          не привязываются к контрагенту — внутренняя переписка УК сохраняется.
                        </span>
                      </label>
                    </div>
                  </li>
                )
              })}
            </ul>
          )}

          {isArchivedTarget ? (
            <p className="rounded-xl border border-border bg-[var(--surface-sunken)]/55 px-4 py-3 text-sm text-muted-foreground">
              Контрагент находится в архиве — добавление новых правил автопривязки недоступно.
            </p>
          ) : (
            <div className="space-y-4 rounded-xl border border-border/80 bg-[var(--surface-sunken)]/45 p-4">
              <p className="text-sm font-semibold text-foreground">Добавить корпоративный домен</p>

              {!isCounterpartyMode ? (
                <div className="space-y-2">
                  <Label htmlFor={cpSearchId}>Контрагент</Label>
                  {selectedCp ? (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-primary/40 bg-card px-3 py-2 text-sm">
                      <span className="min-w-0 break-words font-medium text-foreground">
                        {selectedCp.name}
                        {selectedCp.inn ? (
                          <span className="ml-2 font-mono text-xs text-muted-foreground tabular-nums">
                            ИНН {selectedCp.inn}
                          </span>
                        ) : null}
                      </span>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="min-h-10"
                        onClick={() => {
                          setSelectedCp(null)
                          setCpQuery("")
                          setCpResults([])
                        }}
                      >
                        <X aria-hidden="true" />
                        Сменить
                      </Button>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      <div className="relative">
                        <Search
                          className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
                          aria-hidden="true"
                        />
                        <Input
                          id={cpSearchId}
                          type="search"
                          className="h-11 bg-card pl-9 text-base md:text-base"
                          placeholder="Начните вводить название или ИНН, например Электроагрегат…"
                          value={cpQuery}
                          onChange={(event) => {
                            const next = event.target.value
                            setCpQuery(next)
                            setCpError("")
                            if (!next.trim()) {
                              setCpResults([])
                              setCpLoading(false)
                            }
                          }}
                        />
                      </div>
                      {cpLoading ? (
                        <p className="text-xs text-muted-foreground" role="status">
                          Ищем контрагентов…
                        </p>
                      ) : cpResults.length > 0 ? (
                        <ul
                          className="max-h-52 divide-y divide-border/70 overflow-y-auto rounded-lg border border-border bg-card"
                          aria-label="Найденные контрагенты"
                        >
                          {cpResults.map((cp) => (
                            <li key={cp.id}>
                              <button
                                type="button"
                                className="flex min-h-11 w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm transition-colors hover:bg-accent focus-visible:bg-accent focus-visible:outline-none"
                                onClick={() => {
                                  setSelectedCp(cp)
                                  setCpQuery(cp.name)
                                  setCpResults([])
                                  setCpError("")
                                }}
                              >
                                <span className="min-w-0 truncate font-medium text-foreground">{cp.name}</span>
                                {cp.inn ? (
                                  <span className="shrink-0 font-mono text-xs text-muted-foreground tabular-nums">
                                    ИНН {cp.inn}
                                  </span>
                                ) : null}
                              </button>
                            </li>
                          ))}
                        </ul>
                      ) : cpQuery.trim() ? (
                        <p className="text-xs text-muted-foreground">Подходящие действующие контрагенты не найдены.</p>
                      ) : null}
                    </div>
                  )}
                  {cpError ? (
                    <p role="alert" className="flex items-start gap-1.5 text-sm font-medium text-destructive">
                      <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                      <span>{cpError}</span>
                    </p>
                  ) : null}
                </div>
              ) : null}

              <div className="min-w-0 space-y-1.5">
                <Label htmlFor={domainInputId}>Домен отправителя</Label>
                <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:flex-wrap">
                  <Input
                    id={domainInputId}
                    type="text"
                    inputMode="url"
                    autoCorrect="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    className="h-11 min-w-0 flex-1 bg-card font-mono text-base sm:basis-[14rem] md:text-base"
                    placeholder="например: eag.su"
                    aria-describedby={`${domainInputId}-hint${domainError ? ` ${domainInputId}-error` : ""}`}
                    aria-invalid={Boolean(domainError)}
                    value={domainDraft}
                    onChange={(event) => {
                      setDomainDraft(event.target.value)
                      if (domainError) setDomainError("")
                    }}
                    onBlur={() => {
                      if (!domainDraft.trim()) return
                      const checked = validateDraft(domainDraft, fixedCounterparty?.id ?? selectedCp?.id ?? null)
                      if (!checked.ok) setDomainError(checked.message)
                    }}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                        event.preventDefault()
                        void handleAddRule()
                      }
                    }}
                  />
                  <Button
                    type="button"
                    className="min-h-11 shrink-0"
                    disabled={adding}
                    data-testid="domain-autolink-add-button"
                    onClick={() => void handleAddRule()}
                  >
                    {adding ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Plus aria-hidden="true" />}
                    Добавить домен
                  </Button>
                </div>
                <p id={`${domainInputId}-hint`} className="min-w-0 text-wrap break-words text-xs text-muted-foreground">
                  Укажите только корпоративный домен (например, <span className="font-mono">eag.su</span>). Публичные
                  сервисы (<span className="font-mono">mail.ru</span>, <span className="font-mono">yandex.ru</span>,{" "}
                  <span className="font-mono">gmail.com</span> и др.) и собственный домен УК запрещены.
                </p>
                {domainError ? (
                  <p
                    id={`${domainInputId}-error`}
                    role="alert"
                    className="flex items-start gap-1.5 text-sm font-medium text-destructive"
                  >
                    <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                    <span className="min-w-0 break-words">{domainError}</span>
                  </p>
                ) : null}
              </div>

              <div className="flex min-w-0 items-start gap-3">
                <Checkbox
                  id={staffCheckboxId}
                  checked={excludeUkStaff}
                  onCheckedChange={(checked) => setExcludeUkStaff(checked === true)}
                  className="mt-1 size-5 shrink-0"
                />
                <label htmlFor={staffCheckboxId} className="min-w-0 flex-1 cursor-pointer space-y-0.5 break-words text-sm">
                  <span className="block font-medium text-foreground">Исключать адреса сотрудников УК</span>
                  <span className="block break-words text-xs text-muted-foreground">
                    Рекомендуется оставить включённым: переписка активных сотрудников УК с адресами на этом домене не
                    будет привязываться к контрагенту.
                  </span>
                </label>
              </div>
            </div>
          )}
        </>
      )}

      <BackfillConfirmDialog
        target={backfillTarget}
        onClose={() => setBackfillTarget(null)}
        onApplied={(linkedCount) => {
          setBackfillTarget(null)
          if (linkedCount > 0) {
            toast.success(`Успешно привязано ${pluralMessages(linkedCount)}. В кабинет арендатора ничего не опубликовано.`)
            props.onLinked?.()
          } else {
            toast.message("Подходящих непривязанных писем не осталось.")
          }
        }}
      />
    </section>
  )
}

function BackfillConfirmDialog({
  target,
  onClose,
  onApplied,
}: {
  target: BackfillTarget | null
  onClose: () => void
  onApplied: (linkedCount: number) => void
}) {
  const [applying, setApplying] = useState(false)
  const [retryNonce, setRetryNonce] = useState(0)

  return (
    <Dialog open={target !== null} onOpenChange={(open) => (!open && !applying ? onClose() : undefined)}>
      <DialogContent
        showCloseButton={false}
        className="flex max-h-[min(88dvh,740px)] flex-col gap-0 overflow-hidden p-0 sm:max-w-xl"
      >
        {target ? (
          <BackfillConfirmBody
            key={`${target.domain ?? ""}:${target.counterpartyId ?? ""}:${retryNonce}`}
            target={target}
            applying={applying}
            onApplyingChange={setApplying}
            onRetry={() => setRetryNonce((n) => n + 1)}
            onClose={onClose}
            onApplied={onApplied}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

function BackfillConfirmBody({
  target,
  applying,
  onApplyingChange,
  onRetry,
  onClose,
  onApplied,
}: {
  target: BackfillTarget
  applying: boolean
  onApplyingChange: (value: boolean) => void
  onRetry: () => void
  onClose: () => void
  onApplied: (linkedCount: number) => void
}) {
  const [previewState, setPreviewState] = useState<
    { status: "loading" } | { status: "error"; message: string } | { status: "ready"; report: BackfillReport }
  >({ status: "loading" })
  const [applyError, setApplyError] = useState("")

  useEffect(() => {
    let cancelled = false
    void (async () => {
      const result = await requestJson<BackfillReport>("/api/mail/domain-autolink/backfill", {
        method: "POST",
        body: {
          domain: target.domain,
          counterpartyId: target.counterpartyId,
          dryRun: true,
        },
      })
      if (cancelled) return
      if (!result.ok) {
        setPreviewState({ status: "error", message: result.error })
        return
      }
      setPreviewState({ status: "ready", report: result.data })
    })()
    return () => {
      cancelled = true
    }
  }, [target.counterpartyId, target.domain])

  async function confirmApply() {
    if (applying) return
    onApplyingChange(true)
    setApplyError("")
    const result = await requestJson<BackfillReport>("/api/mail/domain-autolink/backfill", {
      method: "POST",
      body: {
        domain: target.domain,
        counterpartyId: target.counterpartyId,
        dryRun: false,
      },
    })
    onApplyingChange(false)
    if (!result.ok) {
      setApplyError(result.error)
      return
    }
    onApplied(result.data.linkedCount)
  }

  const eligibleCount = previewState.status === "ready" ? previewState.report.eligibleCount : 0

  return (
    <>
      <div className="shrink-0 min-w-0 border-b border-border/70 px-5 pt-5 pb-4 sm:px-6 sm:pt-6">
        <DialogHeader className="text-left">
          <DialogTitle>{target.title}</DialogTitle>
          <DialogDescription>
            Проверка ранее полученных входящих писем без привязки к контрагенту. Повторный запуск безопасен и не
            создаёт дублей.
          </DialogDescription>
        </DialogHeader>
      </div>

      <div className="relative min-h-0 min-w-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-5 py-4 sm:px-6">
        {previewState.status === "loading" ? (
          <div className="space-y-3" role="status" aria-busy="true" aria-label="Подсчёт подходящих писем">
            <Skeleton variant="shimmer" className="h-20 w-full rounded-xl" />
            <Skeleton variant="shimmer" className="h-12 w-full rounded-xl" />
            <Skeleton variant="shimmer" className="h-12 w-5/6 rounded-xl" />
          </div>
        ) : previewState.status === "error" ? (
          <div role="alert" className="space-y-3 rounded-xl border border-destructive/40 bg-destructive/5 p-4 text-sm">
            <p className="flex items-start gap-2 text-destructive">
              <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              <span>{previewState.message}</span>
            </p>
            <Button type="button" variant="outline" className="min-h-11" onClick={onRetry}>
              <RefreshCw aria-hidden="true" />
              Повторить проверку
            </Button>
          </div>
        ) : (
          <>
            <div className="rounded-xl border border-border bg-[var(--surface-sunken)]/55 p-4">
              <p className="text-sm text-muted-foreground">Подходящих непривязанных входящих писем</p>
              <p className="mt-1 text-3xl font-semibold text-foreground tabular-nums">
                {previewState.report.eligibleCount}
              </p>
              <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1.5 text-xs text-muted-foreground tabular-nums sm:grid-cols-3">
                <div>
                  <dt className="inline">Проверено: </dt>
                  <dd className="inline font-medium text-foreground">{previewState.report.scannedCount}</dd>
                </div>
                <div>
                  <dt className="inline">Уже связаны: </dt>
                  <dd className="inline font-medium text-foreground">{previewState.report.skippedAlreadyLinked}</dd>
                </div>
                {previewState.report.skippedUkStaff > 0 ? (
                  <div>
                    <dt className="inline">Сотрудники УК: </dt>
                    <dd className="inline font-medium text-foreground">{previewState.report.skippedUkStaff}</dd>
                  </div>
                ) : null}
                {previewState.report.skippedServiceMailbox > 0 ? (
                  <div>
                    <dt className="inline">Служебные ящики: </dt>
                    <dd className="inline font-medium text-foreground">{previewState.report.skippedServiceMailbox}</dd>
                  </div>
                ) : null}
                {previewState.report.skippedDismissed > 0 ? (
                  <div>
                    <dt className="inline">Отклонённые: </dt>
                    <dd className="inline font-medium text-foreground">{previewState.report.skippedDismissed}</dd>
                  </div>
                ) : null}
              </dl>
            </div>

            {previewState.report.eligibleCount === 0 ? (
              <div className="flex items-start gap-2.5 rounded-xl border border-border bg-card p-4 text-sm text-muted-foreground">
                <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success" aria-hidden="true" />
                <span>Все подходящие входящие письма уже связаны или исключены правилами. Новых привязок не требуется.</span>
              </div>
            ) : (
              <>
                {previewState.report.byRule.filter((item) => item.eligibleCount > 0).length > 1 ? (
                  <div className="space-y-1.5">
                    <p className="text-xs font-medium text-muted-foreground">Распределение по доменам</p>
                    <ul className="space-y-1 text-sm">
                      {previewState.report.byRule
                        .filter((item) => item.eligibleCount > 0)
                        .map((item) => (
                          <li
                            key={item.domain}
                            className="flex items-center justify-between gap-2 rounded-lg border border-border/70 bg-card px-3 py-2"
                          >
                            <span className="min-w-0 truncate">
                              <span className="font-mono">*@{item.domain}</span> → {item.counterpartyName}
                            </span>
                            <span className="shrink-0 font-semibold tabular-nums">{item.eligibleCount}</span>
                          </li>
                        ))}
                    </ul>
                  </div>
                ) : null}

                {previewState.report.sample.length > 0 ? (
                  <div className="space-y-1.5">
                    <p className="text-xs font-medium text-muted-foreground">
                      Примеры писем (показано {Math.min(previewState.report.sample.length, 5)} из{" "}
                      <span className="tabular-nums">{previewState.report.eligibleCount}</span>)
                    </p>
                    <ul className="space-y-1.5 text-sm">
                      {previewState.report.sample.slice(0, 5).map((item) => (
                        <li key={item.id} className="rounded-lg border border-border/70 bg-card px-3 py-2">
                          <p className="truncate font-medium text-foreground">{item.subject || "Без темы"}</p>
                          <p className="truncate text-xs text-muted-foreground tabular-nums">
                            <span className="font-mono">{item.fromAddress}</span> ·{" "}
                            {formatDateTime(item.sentAt ?? item.receivedAt)}
                          </p>
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
              </>
            )}

            <div className="flex items-start gap-2.5 rounded-xl border border-dashed border-border bg-[var(--surface-sunken)]/45 p-3 text-xs text-muted-foreground">
              <Lock className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />
              <span>
                Ручные привязки не перезаписываются. Письма переводятся в статус «Связано с контрагентом» только в
                переписке УК и <strong className="font-medium text-foreground">не публикуются</strong> в кабинет
                арендатора.
              </span>
            </div>
          </>
        )}

        {applyError ? (
          <p role="alert" className="flex items-start gap-1.5 text-sm font-medium text-destructive">
            <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <span>{applyError}</span>
          </p>
        ) : null}
      </div>

      <DialogFooter className="shrink-0 border-t border-border/70 bg-card px-5 py-3.5 sm:px-6">
        <Button type="button" variant="outline" className="min-h-11" disabled={applying} onClick={onClose}>
          Отмена
        </Button>
        <Button
          type="button"
          className="min-h-11"
          data-testid="domain-autolink-backfill-confirm"
          disabled={applying || previewState.status !== "ready" || eligibleCount === 0}
          onClick={() => void confirmApply()}
        >
          {applying ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Link2 aria-hidden="true" />}
          {applying ? "Привязываем…" : eligibleCount > 0 ? `Привязать (${eligibleCount})` : "Нет писем для привязки"}
        </Button>
      </DialogFooter>
    </>
  )
}

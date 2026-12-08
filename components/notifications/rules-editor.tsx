"use client"

/**
 * Админка правил уведомлений (ТЗ 3.3.2): по каждому событию — получатели,
 * каналы и текст. Сохранённое правило заменяет значения по умолчанию,
 * «Сбросить» возвращает их.
 */
import { useEffect, useState } from "react"
import Link from "next/link"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { PageHeader } from "@/components/ui/page-header"
import { Textarea } from "@/components/ui/textarea"

type Option = { key: string; label: string }

type Rule = {
  eventType: string
  label: string
  tz: string
  group: string
  variables: string[]
  enabled: boolean
  audiences: string[]
  channels: string[]
  title: string
  body: string
  customized: boolean
  updatedAt: string | null
  defaults: { title: string; body: string }
}

type RulesResponse = { rules: Rule[]; audiences: Option[]; channels: Option[] }

type Draft = {
  enabled: boolean
  audiences: string[]
  channels: string[]
  titleTemplate: string
  bodyTemplate: string
}

const GROUP_LABELS: Record<string, string> = {
  requests: "Заявки",
  deadlines: "Сроки и эскалации",
  documents: "Документы",
  meters: "Показания",
  leads: "Обращения с сайта",
  premises: "Помещения",
  system: "Система",
}

function toDraft(rule: Rule): Draft {
  return {
    enabled: rule.enabled,
    audiences: rule.audiences,
    channels: rule.channels,
    titleTemplate: rule.title,
    bodyTemplate: rule.body,
  }
}

function toggle(values: string[], key: string, on: boolean) {
  return on ? [...new Set([...values, key])] : values.filter((value) => value !== key)
}

async function readError(response: Response, fallback: string) {
  const data = (await response.json().catch(() => ({}))) as { error?: string }
  return typeof data.error === "string" && data.error !== "FEATURE_DISABLED" ? data.error : fallback
}

/** `settingsHref` — переход к протоколу настройки (сроки, пороги); страница передаёт его при включённом флаге. */
export function NotificationRulesEditor({ settingsHref }: { settingsHref?: string } = {}) {
  const [data, setData] = useState<RulesResponse | null>(null)
  const [errorMessage, setErrorMessage] = useState("")
  const [openType, setOpenType] = useState<string | null>(null)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState("")

  useEffect(() => {
    let active = true
    async function load() {
      try {
        const response = await fetch("/api/admin/notification-rules", { credentials: "include", cache: "no-store" })
        if (!active) return
        if (!response.ok) {
          setErrorMessage(await readError(response, "Не удалось загрузить правила уведомлений."))
          return
        }
        const body = (await response.json()) as RulesResponse
        if (active) setData(body)
      } catch {
        if (active) setErrorMessage("Нет связи с сервером. Повторите попытку позже.")
      }
    }
    void load()
    return () => {
      active = false
    }
  }, [])

  function open(rule: Rule) {
    setNotice("")
    setErrorMessage("")
    if (openType === rule.eventType) {
      setOpenType(null)
      setDraft(null)
      return
    }
    setOpenType(rule.eventType)
    setDraft(toDraft(rule))
  }

  function replaceRule(rule: Rule) {
    setData((current) =>
      current ? { ...current, rules: current.rules.map((item) => (item.eventType === rule.eventType ? rule : item)) } : current,
    )
    setDraft(toDraft(rule))
  }

  async function submit(rule: Rule, method: "PUT" | "DELETE") {
    if (!draft) return
    setSaving(true)
    setErrorMessage("")
    setNotice("")
    try {
      const response = await fetch(`/api/admin/notification-rules/${encodeURIComponent(rule.eventType)}`, {
        method,
        credentials: "include",
        headers: method === "PUT" ? { "content-type": "application/json" } : undefined,
        body:
          method === "PUT"
            ? JSON.stringify({
                ...draft,
                titleTemplate: draft.titleTemplate.trim() || null,
                bodyTemplate: draft.bodyTemplate.trim() || null,
              })
            : undefined,
      })
      if (!response.ok) {
        setErrorMessage(await readError(response, "Не удалось сохранить правило."))
        return
      }
      const body = (await response.json()) as { rule: Rule }
      replaceRule(body.rule)
      setNotice(method === "PUT" ? "Правило сохранено." : "Восстановлены значения по умолчанию.")
    } catch {
      setErrorMessage("Нет связи с сервером. Повторите попытку позже.")
    } finally {
      setSaving(false)
    }
  }

  const groups = new Map<string, Rule[]>()
  for (const rule of data?.rules ?? []) groups.set(rule.group, [...(groups.get(rule.group) ?? []), rule])

  return (
    <section className="space-y-6" aria-labelledby="rules-title">
      <PageHeader
        title="Правила уведомлений"
        titleId="rules-title"
        description="Кому, по каким каналам и с каким текстом приходит уведомление о событии. Лента в кабинете включена всегда."
        actions={
          settingsHref ? (
            <Button asChild variant="outline" className="h-auto min-h-11 whitespace-normal py-2">
              <Link href={settingsHref}>Настройки протокола: сроки и пороги</Link>
            </Button>
          ) : undefined
        }
      />

      {errorMessage && (
        <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive">
          {errorMessage}
        </p>
      )}
      {notice && (
        <p role="status" className="rounded-md border px-3 py-2 text-sm">
          {notice}
        </p>
      )}

      {!data && !errorMessage && <p className="text-sm text-muted-foreground">Загрузка…</p>}

      {[...groups.entries()].map(([group, rules]) => (
        <div key={group} className="space-y-2">
          <h2 className="text-lg font-semibold">{GROUP_LABELS[group] ?? group}</h2>
          <ul className="divide-y rounded-xl border bg-background">
            {rules.map((rule) => {
              const isOpen = openType === rule.eventType && draft
              return (
                <li key={rule.eventType} className="p-4">
                  <button
                    type="button"
                    className="flex w-full flex-wrap items-center justify-between gap-2 text-left"
                    aria-expanded={Boolean(isOpen)}
                    onClick={() => open(rule)}
                  >
                    <span className="font-medium">{rule.label}</span>
                    <span className="flex flex-wrap gap-2">
                      {!rule.enabled && <Badge variant="outline">Выключено</Badge>}
                      {rule.customized && <Badge variant="secondary">Изменено</Badge>}
                      <span className="text-xs text-muted-foreground">ТЗ {rule.tz}</span>
                    </span>
                  </button>

                  {isOpen && data && (
                    <form
                      className="mt-4 space-y-4"
                      onSubmit={(event) => {
                        event.preventDefault()
                        void submit(rule, "PUT")
                      }}
                    >
                      <label className="flex items-center gap-2 text-sm">
                        <input
                          type="checkbox"
                          checked={draft.enabled}
                          onChange={(event) => setDraft({ ...draft, enabled: event.target.checked })}
                        />
                        Событие включено
                      </label>

                      <fieldset className="space-y-2">
                        <legend className="text-sm font-medium">Получатели</legend>
                        <div className="grid gap-2 sm:grid-cols-2">
                          {data.audiences.map((option) => (
                            <label key={option.key} className="flex items-center gap-2 text-sm">
                              <input
                                type="checkbox"
                                checked={draft.audiences.includes(option.key)}
                                onChange={(event) =>
                                  setDraft({ ...draft, audiences: toggle(draft.audiences, option.key, event.target.checked) })
                                }
                              />
                              {option.label}
                            </label>
                          ))}
                        </div>
                      </fieldset>

                      <fieldset className="space-y-2">
                        <legend className="text-sm font-medium">Каналы</legend>
                        <div className="flex flex-wrap gap-4">
                          {data.channels.map((option) => (
                            <label key={option.key} className="flex items-center gap-2 text-sm">
                              <input
                                type="checkbox"
                                checked={option.key === "IN_APP" || draft.channels.includes(option.key)}
                                disabled={option.key === "IN_APP"}
                                onChange={(event) =>
                                  setDraft({ ...draft, channels: toggle(draft.channels, option.key, event.target.checked) })
                                }
                              />
                              {option.label}
                            </label>
                          ))}
                        </div>
                      </fieldset>

                      <div className="space-y-1">
                        <Label htmlFor={`title-${rule.eventType}`}>Заголовок</Label>
                        <Input
                          id={`title-${rule.eventType}`}
                          value={draft.titleTemplate}
                          maxLength={200}
                          onChange={(event) => setDraft({ ...draft, titleTemplate: event.target.value })}
                        />
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor={`body-${rule.eventType}`}>Текст</Label>
                        <Textarea
                          id={`body-${rule.eventType}`}
                          value={draft.bodyTemplate}
                          maxLength={2000}
                          rows={3}
                          onChange={(event) => setDraft({ ...draft, bodyTemplate: event.target.value })}
                        />
                        <p className="text-xs text-muted-foreground">
                          Переменные: {rule.variables.map((name) => `{{${name}}}`).join(", ")}. Блок{" "}
                          {"{{#имя}}…{{/имя}}"} выводится, только если значение есть.
                        </p>
                      </div>

                      <div className="flex flex-wrap gap-2">
                        <Button type="submit" disabled={saving}>
                          Сохранить
                        </Button>
                        <Button type="button" variant="outline" disabled={saving || !rule.customized} onClick={() => void submit(rule, "DELETE")}>
                          Сбросить к значениям по умолчанию
                        </Button>
                      </div>
                    </form>
                  )}
                </li>
              )
            })}
          </ul>
        </div>
      ))}
    </section>
  )
}

"use client"

import { useState } from "react"
import { Bell, Building2, CircleAlert, FileText, Inbox, Mail, Plus, Trash2, Wrench, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { StatusBadge } from "@/components/ui/status-badge"
import {
  MAILBOX_TAG_ICONS,
  MAILBOX_TAG_TONES,
  MAILBOX_TAG_TONE_LABELS,
  isExcludedTechnicalMailbox,
  normalizeMailAddress,
  type MailboxTagConfig,
  type MailboxTagIcon,
  type MailboxTagTone,
} from "@/lib/mail/service-mailboxes"
import { cn } from "@/lib/utils"

const ICON_COMPONENTS: Record<MailboxTagIcon, typeof Mail> = {
  building: Building2,
  wrench: Wrench,
  mail: Mail,
  bell: Bell,
  inbox: Inbox,
  file: FileText,
}

const ICON_LABELS: Record<MailboxTagIcon, string> = {
  building: "Здание",
  wrench: "Заявки",
  mail: "Письмо",
  bell: "Уведомления",
  inbox: "Входящие",
  file: "Документ",
}

const EMAIL_SIMPLE_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function makeTagId(existing: readonly MailboxTagConfig[]): string {
  const taken = new Set(existing.map((tag) => tag.id))
  for (let idx = 1; idx < 200; idx += 1) {
    const candidate = `tag-${idx}`
    if (!taken.has(candidate)) return candidate
  }
  return `tag-${Date.now()}`
}

export function MailboxTagsEditor({
  tags,
  onChange,
  error,
}: {
  tags: MailboxTagConfig[]
  onChange: (next: MailboxTagConfig[]) => void
  error?: string
}) {
  const [aliasDrafts, setAliasDrafts] = useState<Record<string, string>>({})
  const [aliasErrors, setAliasErrors] = useState<Record<string, string>>({})

  function updateTag(index: number, patch: Partial<MailboxTagConfig>) {
    onChange(tags.map((item, idx) => (idx === index ? { ...item, ...patch } : item)))
  }

  function addTag() {
    if (tags.length >= 30) return
    const nextId = makeTagId(tags)
    onChange([
      ...tags,
      {
        id: nextId,
        label: "Новый ящик",
        fullLabel: "Служебный ящик УК",
        tone: "info",
        icon: "mail",
        aliases: [],
      },
    ])
  }

  function removeTag(index: number) {
    if (tags.length <= 1) return
    onChange(tags.filter((_, idx) => idx !== index))
  }

  function addAlias(index: number) {
    const tag = tags[index]
    if (!tag) return
    const raw = (aliasDrafts[tag.id] ?? "").trim()
    const normalized = normalizeMailAddress(raw)
    if (!normalized || !EMAIL_SIMPLE_RE.test(normalized)) {
      setAliasErrors((prev) => ({ ...prev, [tag.id]: "Укажите корректный email-адрес, например uk_zayavka@eag.su." }))
      return
    }
    if (isExcludedTechnicalMailbox(normalized)) {
      setAliasErrors((prev) => ({ ...prev, [tag.id]: "Технический адрес архива нельзя добавлять в теги ящиков." }))
      return
    }
    if (tag.aliases.includes(normalized)) {
      setAliasErrors((prev) => ({ ...prev, [tag.id]: "Этот адрес уже добавлен в текущий тег." }))
      return
    }
    const otherOwner = tags.find((item, idx) => idx !== index && item.aliases.includes(normalized))
    if (otherOwner) {
      setAliasErrors((prev) => ({
        ...prev,
        [tag.id]: `Адрес уже привязан к тегу «${otherOwner.label}». Сначала уберите его оттуда.`,
      }))
      return
    }
    if (tag.aliases.length >= 30) {
      setAliasErrors((prev) => ({ ...prev, [tag.id]: "Не больше 30 адресов на один тег." }))
      return
    }
    setAliasErrors((prev) => ({ ...prev, [tag.id]: "" }))
    setAliasDrafts((prev) => ({ ...prev, [tag.id]: "" }))
    updateTag(index, { aliases: [...tag.aliases, normalized] })
  }

  function removeAlias(index: number, alias: string) {
    const tag = tags[index]
    if (!tag) return
    updateTag(index, { aliases: tag.aliases.filter((item) => item !== alias) })
  }

  return (
    <div className="space-y-4" data-testid="mailbox-tags-editor">
      <p className="rounded-xl border border-border bg-[var(--surface-sunken)]/55 px-4 py-3 text-sm text-muted-foreground">
        Любой адрес из списка алиасов (например, <span className="font-mono text-foreground">uk_zayavka@eag.su</span>) всегда
        распознаётся как служебный ящик УК, получает выбранный тег и <strong className="font-medium text-foreground">никогда</strong>{" "}
        не привязывается к контрагенту по домену.
      </p>

      {error ? (
        <p role="alert" className="flex items-start gap-1.5 text-sm font-medium text-destructive">
          <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </p>
      ) : null}

      <div className="space-y-4">
        {tags.map((tag, index) => {
          const Icon = ICON_COMPONENTS[tag.icon] ?? Mail
          const draft = aliasDrafts[tag.id] ?? ""
          const aliasErr = aliasErrors[tag.id] ?? ""
          return (
            <div
              key={tag.id}
              data-testid={`mailbox-tag-card-${tag.id}`}
              className="space-y-4 rounded-xl border border-border bg-background/60 p-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/70 pb-3">
                <div className="flex flex-wrap items-center gap-2">
                  <StatusBadge
                    tone={tag.tone}
                    variant={tag.tone === "neutral" ? "outline" : undefined}
                    icon={Icon}
                  >
                    Кому: {tag.label || "Без названия"}
                  </StatusBadge>
                  <span className="font-mono text-xs text-muted-foreground">#{tag.id}</span>
                </div>
                {tags.length > 1 ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="min-h-11 text-destructive hover:bg-destructive/10 hover:text-destructive"
                    onClick={() => removeTag(index)}
                    aria-label={`Удалить тег «${tag.label}»`}
                  >
                    <Trash2 className="size-4" aria-hidden="true" />
                    Удалить тег
                  </Button>
                ) : null}
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor={`mailbox-tag-label-${tag.id}`}>Название тега (в списке и фильтре)</Label>
                  <Input
                    id={`mailbox-tag-label-${tag.id}`}
                    className="h-11 text-base md:text-base"
                    maxLength={40}
                    value={tag.label}
                    onChange={(event) => updateTag(index, { label: event.target.value })}
                    placeholder="Например: Заявки"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor={`mailbox-tag-full-${tag.id}`}>Полное название ящика</Label>
                  <Input
                    id={`mailbox-tag-full-${tag.id}`}
                    className="h-11 text-base md:text-base"
                    maxLength={80}
                    value={tag.fullLabel}
                    onChange={(event) => updateTag(index, { fullLabel: event.target.value })}
                    placeholder="Например: Приём заявок УК"
                  />
                </div>
              </div>

              <div className="space-y-2">
                <p className="text-sm font-medium text-foreground">Цветовой тон (палитра УК «ЭТРО»)</p>
                <div className="flex flex-wrap gap-2" role="group" aria-label={`Цвет тега ${tag.label}`}>
                  {MAILBOX_TAG_TONES.map((toneOption: MailboxTagTone) => {
                    const selected = tag.tone === toneOption
                    return (
                      <button
                        key={toneOption}
                        type="button"
                        aria-pressed={selected}
                        onClick={() => updateTag(index, { tone: toneOption })}
                        className={cn(
                          "inline-flex min-h-11 items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50",
                          selected ? "border-primary bg-accent ring-1 ring-primary/40" : "border-border bg-card hover:bg-accent/50",
                        )}
                      >
                        <StatusBadge
                          tone={toneOption}
                          variant={toneOption === "neutral" ? "outline" : undefined}
                          className="pointer-events-none"
                        >
                          {MAILBOX_TAG_TONE_LABELS[toneOption]}
                        </StatusBadge>
                      </button>
                    )
                  })}
                </div>
              </div>

              <div className="space-y-2">
                <p className="text-sm font-medium text-foreground">Значок</p>
                <div className="flex flex-wrap gap-2" role="group" aria-label={`Значок тега ${tag.label}`}>
                  {MAILBOX_TAG_ICONS.map((iconKey) => {
                    const OptIcon = ICON_COMPONENTS[iconKey]
                    const selected = tag.icon === iconKey
                    return (
                      <button
                        key={iconKey}
                        type="button"
                        aria-pressed={selected}
                        onClick={() => updateTag(index, { icon: iconKey })}
                        className={cn(
                          "inline-flex min-h-11 items-center gap-1.5 rounded-full border px-3 text-sm font-medium outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50",
                          selected ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card hover:bg-accent",
                        )}
                      >
                        <OptIcon className="size-4" aria-hidden="true" />
                        <span>{ICON_LABELS[iconKey]}</span>
                      </button>
                    )
                  })}
                </div>
              </div>

              <div className="space-y-2">
                <Label htmlFor={`mailbox-alias-input-${tag.id}`}>Привязанные email-адреса и алиасы</Label>
                {tag.aliases.length === 0 ? (
                  <p className="rounded-lg border border-dashed border-destructive/50 bg-destructive/5 px-3 py-2 text-sm text-destructive">
                    Добавьте хотя бы один email-адрес, чтобы сохранить этот тег.
                  </p>
                ) : (
                  <ul className="flex flex-wrap gap-2" aria-label={`Адреса тега ${tag.label}`}>
                    {tag.aliases.map((alias) => (
                      <li
                        key={alias}
                        className="inline-flex items-center rounded-full border border-border bg-card pl-3.5 text-sm font-mono"
                      >
                        <span className="break-all">{alias}</span>
                        <button
                          type="button"
                          aria-label={`Удалить адрес ${alias}`}
                          onClick={() => removeAlias(index, alias)}
                          className="ml-1 inline-flex size-11 items-center justify-center rounded-full text-muted-foreground outline-none transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
                        >
                          <X className="size-4" aria-hidden="true" />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                <div className="flex flex-col gap-2 sm:flex-row">
                  <Input
                    id={`mailbox-alias-input-${tag.id}`}
                    type="email"
                    className="h-11 flex-1 font-mono text-base md:text-base"
                    placeholder="например: uk_zayavka@eag.su"
                    value={draft}
                    onChange={(event) => {
                      setAliasDrafts((prev) => ({ ...prev, [tag.id]: event.target.value }))
                      setAliasErrors((prev) => ({ ...prev, [tag.id]: "" }))
                    }}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        event.preventDefault()
                        addAlias(index)
                      }
                    }}
                  />
                  <Button
                    type="button"
                    variant="outline"
                    className="min-h-11 shrink-0"
                    data-testid={`mailbox-add-alias-${tag.id}`}
                    onClick={() => addAlias(index)}
                  >
                    <Plus aria-hidden="true" />
                    Добавить адрес
                  </Button>
                </div>
                {aliasErr ? (
                  <p role="alert" className="text-sm text-destructive">
                    {aliasErr}
                  </p>
                ) : null}
              </div>
            </div>
          )
        })}
      </div>

      <Button
        type="button"
        variant="outline"
        className="min-h-11"
        disabled={tags.length >= 30}
        data-testid="mailbox-add-tag"
        onClick={addTag}
      >
        <Plus aria-hidden="true" />
        Добавить тег ящика
      </Button>
    </div>
  )
}

"use client"

import { useState } from "react"
import { Bell, Building2, Check, CircleAlert, FileText, Inbox, Mail, Pencil, Plus, Trash2, Wrench, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"
import { StatusBadge } from "@/components/ui/status-badge"
import {
  MAILBOX_TAG_EDITOR_TONES,
  MAILBOX_TAG_ICONS,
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

const TONE_SWATCH_STYLES: Record<(typeof MAILBOX_TAG_EDITOR_TONES)[number], { bg: string; border: string; fg: string }> = {
  payment: { bg: "#f4e9df", border: "#91562f", fg: "#7d4a28" },
  info: { bg: "#e6ecf1", border: "#2d4a66", fg: "#2d4a66" },
  success: { bg: "#e4ede4", border: "#2c4a33", fg: "#2c4a33" },
  warning: { bg: "#f8e8df", border: "#a0481f", fg: "#a0481f" },
  neutral: { bg: "#ece8df", border: "#4f4b43", fg: "#4f4b43" },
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

function normalizeEditorTone(tone: MailboxTagTone): (typeof MAILBOX_TAG_EDITOR_TONES)[number] {
  if (tone === "approval" || tone === "external") return "info"
  if (tone === "progress") return "success"
  if (tone === "payment" || tone === "info" || tone === "success" || tone === "warning" || tone === "neutral") {
    return tone
  }
  return "info"
}

function aliasCountLabel(count: number): string {
  const mod100 = count % 100
  const mod10 = mod100 % 10
  if (mod100 >= 11 && mod100 <= 19) return `${count} адресов`
  if (mod10 === 1) return `${count} адрес`
  if (mod10 >= 2 && mod10 <= 4) return `${count} адреса`
  return `${count} адресов`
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
  const [editingIndex, setEditingIndex] = useState<number | null>(null)
  const [aliasDraft, setAliasDraft] = useState("")
  const [aliasError, setAliasError] = useState("")
  const [confirmDelete, setConfirmDelete] = useState(false)

  const editingTag = editingIndex !== null ? tags[editingIndex] ?? null : null

  function openEditor(index: number) {
    setEditingIndex(index)
    setAliasDraft("")
    setAliasError("")
    setConfirmDelete(false)
  }

  function closeEditor() {
    setEditingIndex(null)
    setAliasDraft("")
    setAliasError("")
    setConfirmDelete(false)
  }

  function updateTag(index: number, patch: Partial<MailboxTagConfig>) {
    onChange(tags.map((item, idx) => (idx === index ? { ...item, ...patch } : item)))
  }

  function addTag() {
    if (tags.length >= 30) return
    const nextId = makeTagId(tags)
    const nextIndex = tags.length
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
    openEditor(nextIndex)
  }

  function removeTag(index: number) {
    if (tags.length <= 1) return
    onChange(tags.filter((_, idx) => idx !== index))
    closeEditor()
  }

  function addAlias(index: number) {
    const tag = tags[index]
    if (!tag) return
    const normalized = normalizeMailAddress(aliasDraft.trim())
    if (!normalized || !EMAIL_SIMPLE_RE.test(normalized)) {
      setAliasError("Укажите корректный адрес электронной почты, например uk_zayavka@eag.su.")
      return
    }
    if (isExcludedTechnicalMailbox(normalized)) {
      setAliasError("Технический адрес архива нельзя добавлять в теги ящиков.")
      return
    }
    if (tag.aliases.includes(normalized)) {
      setAliasError("Этот адрес уже добавлен в текущий тег.")
      return
    }
    const otherOwner = tags.find((item, idx) => idx !== index && item.aliases.includes(normalized))
    if (otherOwner) {
      setAliasError(`Адрес уже привязан к тегу «${otherOwner.label}». Сначала уберите его оттуда.`)
      return
    }
    if (tag.aliases.length >= 30) {
      setAliasError("Не больше 30 адресов на один тег.")
      return
    }
    setAliasError("")
    setAliasDraft("")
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
        Любой адрес из списка (например, <span className="font-mono text-foreground">uk_zayavka@eag.su</span>) всегда
        распознаётся как служебный ящик УК, получает выбранный тег и <strong className="font-medium text-foreground">никогда</strong>{" "}
        не привязывается к контрагенту по домену.
      </p>

      {error ? (
        <p role="alert" className="flex items-start gap-1.5 text-sm font-medium text-destructive">
          <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </p>
      ) : null}

      {/* Компактный табличный список тегов без многоуровневых рамок */}
      <div className="overflow-hidden rounded-xl border border-border bg-card">
        <ul className="divide-y divide-border/70">
          {tags.map((tag, index) => {
            const Icon = ICON_COMPONENTS[tag.icon] ?? Mail
            const missingAliases = tag.aliases.length === 0
            return (
              <li
                key={tag.id}
                data-testid={`mailbox-tag-card-${tag.id}`}
                className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1.5">
                  <StatusBadge
                    tone={tag.tone}
                    variant={tag.tone === "neutral" ? "outline" : undefined}
                    icon={Icon}
                  >
                    Кому: {tag.label || "Без названия"}
                  </StatusBadge>
                  <div className="min-w-0 flex-1 basis-44">
                    <p className="truncate text-sm font-medium text-foreground">{tag.fullLabel || tag.label}</p>
                    <p
                      className={cn(
                        "truncate text-sm tabular-nums",
                        missingAliases ? "text-destructive" : "text-muted-foreground",
                      )}
                    >
                      {missingAliases ? (
                        "Нет адресов — добавьте хотя бы один"
                      ) : (
                        <>
                          {aliasCountLabel(tag.aliases.length)}
                          {" · "}
                          <span className="font-mono">{tag.aliases[0]}</span>
                          {tag.aliases.length > 1 ? ` и ещё ${tag.aliases.length - 1}` : ""}
                        </>
                      )}
                    </p>
                  </div>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  className="shrink-0 self-start sm:self-center"
                  onClick={() => openEditor(index)}
                  aria-label={`Изменить тег «${tag.label}»`}
                >
                  <Pencil className="size-4" aria-hidden="true" />
                  Изменить
                </Button>
              </li>
            )
          })}
        </ul>
      </div>

      <Button
        type="button"
        variant="outline"
        disabled={tags.length >= 30}
        data-testid="mailbox-add-tag"
        onClick={addTag}
      >
        <Plus aria-hidden="true" />
        Добавить тег ящика
      </Button>

      {/* Шторка редактирования одного тега */}
      <Sheet
        open={editingTag !== null}
        onOpenChange={(open) => {
          if (!open) closeEditor()
        }}
      >
        <SheetContent side="right" className="flex w-full max-w-lg flex-col gap-0 overflow-hidden p-0">
          {editingTag && editingIndex !== null ? (
            <>
              <SheetHeader className="border-b border-border/70 px-5 py-4">
                <div className="flex items-center gap-2 pr-8">
                  <StatusBadge
                    tone={editingTag.tone}
                    variant={editingTag.tone === "neutral" ? "outline" : undefined}
                    icon={ICON_COMPONENTS[editingTag.icon] ?? Mail}
                  >
                    Кому: {editingTag.label || "Без названия"}
                  </StatusBadge>
                </div>
                <SheetTitle className="text-lg">Настройка тега ящика</SheetTitle>
                <SheetDescription>
                  Изменения попадут в общую форму настроек — нажмите «Сохранить» внизу страницы.
                </SheetDescription>
              </SheetHeader>

              <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-4">
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor={`mailbox-tag-label-${editingTag.id}`}>Название тега</Label>
                    <Input
                      id={`mailbox-tag-label-${editingTag.id}`}
                      maxLength={40}
                      value={editingTag.label}
                      onChange={(event) => updateTag(editingIndex, { label: event.target.value })}
                      placeholder="Например: Заявки"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor={`mailbox-tag-full-${editingTag.id}`}>Полное название ящика</Label>
                    <Input
                      id={`mailbox-tag-full-${editingTag.id}`}
                      maxLength={80}
                      value={editingTag.fullLabel}
                      onChange={(event) => updateTag(editingIndex, { fullLabel: event.target.value })}
                      placeholder="Например: Приём заявок УК"
                    />
                  </div>
                </div>

                {/* Палитра из 5 чётко различимых образцов 28px внутри цели касания 44px */}
                <fieldset className="space-y-2">
                  <legend className="text-sm font-medium text-foreground">Цветовой тон</legend>
                  <div className="flex flex-wrap gap-2">
                    {MAILBOX_TAG_EDITOR_TONES.map((toneOption) => {
                      const activeTone = normalizeEditorTone(editingTag.tone)
                      const selected = activeTone === toneOption
                      const swatch = TONE_SWATCH_STYLES[toneOption]
                      return (
                        <label
                          key={toneOption}
                          className={cn(
                            "inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-full border px-2.5 pr-3.5 text-sm font-medium transition-colors has-[:focus-visible]:ring-[3px] has-[:focus-visible]:ring-ring/50",
                            selected ? "border-primary bg-accent text-foreground" : "border-border bg-card text-foreground hover:bg-accent/50",
                          )}
                        >
                          <input
                            type="radio"
                            name={`mailbox-tone-${editingTag.id}`}
                            value={toneOption}
                            checked={selected}
                            onChange={() => updateTag(editingIndex, { tone: toneOption })}
                            className="sr-only"
                          />
                          <span
                            className="inline-flex size-7 shrink-0 items-center justify-center rounded-full border"
                            style={{ backgroundColor: swatch.bg, borderColor: swatch.border, color: swatch.fg }}
                            aria-hidden="true"
                          >
                            {selected ? <Check className="size-3.5" /> : null}
                          </span>
                          <span>{MAILBOX_TAG_TONE_LABELS[toneOption]}</span>
                        </label>
                      )
                    })}
                  </div>
                </fieldset>

                <fieldset className="space-y-2">
                  <legend className="text-sm font-medium text-foreground">Значок</legend>
                  <div className="flex flex-wrap gap-2">
                    {MAILBOX_TAG_ICONS.map((iconKey) => {
                      const OptIcon = ICON_COMPONENTS[iconKey]
                      const selected = editingTag.icon === iconKey
                      return (
                        <button
                          key={iconKey}
                          type="button"
                          aria-pressed={selected}
                          onClick={() => updateTag(editingIndex, { icon: iconKey })}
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
                </fieldset>

                <div className="space-y-2.5">
                  <Label htmlFor={`mailbox-alias-input-${editingTag.id}`}>Привязанные адреса электронной почты</Label>
                  {editingTag.aliases.length === 0 ? (
                    <p className="rounded-lg border border-dashed border-destructive/50 bg-destructive/5 px-3 py-2 text-sm text-destructive">
                      Добавьте хотя бы один адрес электронной почты, чтобы сохранить этот тег.
                    </p>
                  ) : (
                    <ul className="flex flex-wrap gap-2" aria-label={`Адреса тега ${editingTag.label}`}>
                      {editingTag.aliases.map((alias) => (
                        <li
                          key={alias}
                          className="inline-flex min-h-11 items-center rounded-full border border-border bg-card pl-3.5 text-sm font-mono"
                        >
                          <span className="break-all">{alias}</span>
                          <button
                            type="button"
                            aria-label={`Удалить адрес ${alias}`}
                            onClick={() => removeAlias(editingIndex, alias)}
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
                      id={`mailbox-alias-input-${editingTag.id}`}
                      type="email"
                      className="min-h-11 flex-1 font-mono"
                      placeholder="например: uk_zayavka@eag.su"
                      value={aliasDraft}
                      onChange={(event) => {
                        setAliasDraft(event.target.value)
                        setAliasError("")
                      }}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") {
                          event.preventDefault()
                          addAlias(editingIndex)
                        }
                      }}
                    />
                    <Button
                      type="button"
                      variant="outline"
                      className="shrink-0"
                      data-testid={`mailbox-add-alias-${editingTag.id}`}
                      onClick={() => addAlias(editingIndex)}
                    >
                      <Plus aria-hidden="true" />
                      Добавить
                    </Button>
                  </div>
                  {aliasError ? (
                    <p role="alert" className="text-sm text-destructive">
                      {aliasError}
                    </p>
                  ) : null}
                </div>

                {tags.length > 1 ? (
                  <div className="border-t border-border/70 pt-4">
                    {!confirmDelete ? (
                      <Button
                        type="button"
                        variant="ghost"
                        className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                        onClick={() => setConfirmDelete(true)}
                      >
                        <Trash2 className="size-4" aria-hidden="true" />
                        Удалить тег
                      </Button>
                    ) : (
                      <div className="space-y-2 rounded-xl border border-destructive/35 bg-destructive/5 p-3">
                        <p className="text-sm text-foreground">
                          Удалить тег «{editingTag.label}»? Его адреса перестанут распознаваться как служебный ящик УК.
                        </p>
                        <div className="flex flex-wrap gap-2">
                          <Button
                            type="button"
                            variant="destructive"
                            onClick={() => removeTag(editingIndex)}
                          >
                            Да, удалить тег
                          </Button>
                          <Button type="button" variant="outline" onClick={() => setConfirmDelete(false)}>
                            Отмена
                          </Button>
                        </div>
                      </div>
                    )}
                  </div>
                ) : null}
              </div>

              <SheetFooter className="border-t border-border/70 px-5 py-3">
                <Button type="button" className="w-full sm:w-auto" onClick={closeEditor}>
                  Готово
                </Button>
              </SheetFooter>
            </>
          ) : null}
        </SheetContent>
      </Sheet>
    </div>
  )
}

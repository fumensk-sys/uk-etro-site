/**
 * Хранение настраиваемых тегов служебных ящиков и почтовых алиасов в SiteSetting (`mail.mailbox_tags`).
 *
 * Если запись в БД отсутствует или повреждена — используется дефолтный реестр DEFAULT_MAILBOX_TAGS
 * из `lib/mail/service-mailboxes.ts` (где для «Заявки» уже заведены uk_zayavka@uketro.ru и uk_zayavka@eag.su).
 */
import { Prisma, type PrismaClient } from "@prisma/client"
import { z } from "zod"
import { audit } from "@/lib/audit/log"
import { prisma as defaultPrisma } from "@/lib/prisma"
import {
  DEFAULT_MAILBOX_TAGS,
  MAILBOX_TAG_ICONS,
  MAILBOX_TAG_TONES,
  isExcludedTechnicalMailbox,
  normalizeMailAddress,
  type MailboxTagConfig,
} from "./service-mailboxes"

export const MAILBOX_TAGS_SETTING_KEY = "mail.mailbox_tags"

const tagItemSchema = z
  .object({
    id: z
      .string()
      .trim()
      .min(1, "Укажите идентификатор тега.")
      .max(40, "Идентификатор тега не длиннее 40 символов.")
      .regex(/^[a-z0-9][a-z0-9_-]*$/i, "Идентификатор тега: только латиница, цифры, «-» и «_».")
      .transform((value) => value.toLowerCase()),
    label: z
      .string()
      .trim()
      .min(1, "Укажите название тега.")
      .max(40, "Название тега не длиннее 40 символов."),
    fullLabel: z
      .string()
      .trim()
      .max(80, "Полное название не длиннее 80 символов.")
      .optional(),
    tone: z.enum(MAILBOX_TAG_TONES, { errorMap: () => ({ message: "Выберите цвет из утверждённой палитры." }) }),
    icon: z.enum(MAILBOX_TAG_ICONS).optional(),
    aliases: z
      .array(
        z
          .string()
          .trim()
          .email("Укажите корректный email-адрес.")
          .max(254, "Слишком длинный email-адрес.")
          .transform((value) => value.toLowerCase()),
      )
      .min(1, "Добавьте хотя бы один email-адрес или алиас.")
      .max(30, "Не больше 30 адресов на один тег."),
  })
  .strict()

export const mailboxTagsSettingSchema = z
  .object({
    tags: z
      .array(tagItemSchema)
      .min(1, "Должен остаться хотя бы один тег ящика.")
      .max(30, "Не больше 30 тегов ящиков."),
  })
  .strict()
  .superRefine((data, ctx) => {
    const seenIds = new Set<string>()
    const aliasOwner = new Map<string, string>()

    data.tags.forEach((tag, tagIndex) => {
      if (seenIds.has(tag.id)) {
        ctx.addIssue({
          code: "custom",
          path: ["tags", tagIndex, "id"],
          message: `Идентификатор «${tag.id}» уже используется.`,
        })
      }
      seenIds.add(tag.id)

      tag.aliases.forEach((alias, aliasIndex) => {
        if (isExcludedTechnicalMailbox(alias)) {
          ctx.addIssue({
            code: "custom",
            path: ["tags", tagIndex, "aliases", aliasIndex],
            message: `Технический адрес архива ${alias} нельзя назначать тегом ящика.`,
          })
          return
        }
        const prevOwner = aliasOwner.get(alias)
        if (prevOwner && prevOwner !== tag.id) {
          ctx.addIssue({
            code: "custom",
            path: ["tags", tagIndex, "aliases", aliasIndex],
            message: `Адрес ${alias} уже привязан к другому тегу.`,
          })
        } else {
          aliasOwner.set(alias, tag.id)
        }
      })
    })
  })

export type StoredMailboxTagsSetting = {
  tags: MailboxTagConfig[]
}

function cloneDefaultTags(): MailboxTagConfig[] {
  return DEFAULT_MAILBOX_TAGS.map((tag) => ({
    ...tag,
    aliases: [...tag.aliases],
  }))
}

function normalizeTagList(items: z.infer<typeof mailboxTagsSettingSchema>["tags"]): MailboxTagConfig[] {
  return items.map((tag) => {
    const uniqueAliases = [
      ...new Set(
        tag.aliases
          .map((alias) => normalizeMailAddress(alias))
          .filter((addr): addr is string => addr !== null && !isExcludedTechnicalMailbox(addr)),
      ),
    ]
    return {
      id: tag.id.toLowerCase(),
      label: tag.label.trim(),
      fullLabel: tag.fullLabel?.trim() || tag.label.trim(),
      tone: tag.tone,
      icon: tag.icon ?? "mail",
      aliases: uniqueAliases,
    }
  })
}

export function parseMailboxTagsSetting(value: unknown): StoredMailboxTagsSetting {
  const parsed = mailboxTagsSettingSchema.safeParse(value)
  if (!parsed.success) {
    return { tags: cloneDefaultTags() }
  }
  const normalized = normalizeTagList(parsed.data.tags).filter((tag) => tag.aliases.length > 0)
  return { tags: normalized.length > 0 ? normalized : cloneDefaultTags() }
}

type Db = PrismaClient | Prisma.TransactionClient

export async function readMailboxTagsSetting(db: Db = defaultPrisma): Promise<StoredMailboxTagsSetting> {
  if (!db || !("siteSetting" in db) || !db.siteSetting || typeof db.siteSetting.findUnique !== "function") {
    return { tags: cloneDefaultTags() }
  }
  try {
    const row = await db.siteSetting.findUnique({
      where: { key: MAILBOX_TAGS_SETTING_KEY },
      select: { value: true },
    })
    return parseMailboxTagsSetting(row?.value)
  } catch {
    return { tags: cloneDefaultTags() }
  }
}

export async function readMailboxTags(db: Db = defaultPrisma): Promise<MailboxTagConfig[]> {
  return (await readMailboxTagsSetting(db)).tags
}

export async function writeMailboxTagsSetting(
  actor: { id: string },
  value: z.infer<typeof mailboxTagsSettingSchema>,
  meta: { ip?: string | null; userAgent?: string | null } = {},
  client: PrismaClient = defaultPrisma,
): Promise<StoredMailboxTagsSetting> {
  const checked = mailboxTagsSettingSchema.parse(value)
  const next: StoredMailboxTagsSetting = { tags: normalizeTagList(checked.tags) }
  return client.$transaction(async (tx) => {
    const before = await readMailboxTagsSetting(tx)
    await tx.siteSetting.upsert({
      where: { key: MAILBOX_TAGS_SETTING_KEY },
      create: {
        key: MAILBOX_TAGS_SETTING_KEY,
        value: next as unknown as Prisma.InputJsonValue,
        updatedById: actor.id,
      },
      update: {
        value: next as unknown as Prisma.InputJsonValue,
        updatedById: actor.id,
      },
    })
    await audit(
      {
        actorId: actor.id,
        action: "siteSetting.update",
        entity: "SiteSetting",
        entityId: MAILBOX_TAGS_SETTING_KEY,
        before,
        after: next,
        meta,
      },
      tx,
    )
    return next
  })
}

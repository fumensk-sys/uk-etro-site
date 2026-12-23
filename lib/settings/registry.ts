/**
 * Протокол настройки (ТЗ 1.3) через API: известные ключи SiteSetting, их чтение и запись.
 * Только ADMIN; запись проверяется схемой ключа и пишется в AuditLog (siteSetting.update) в той же транзакции.
 * Неизвестный ключ — 404: произвольные записи в SiteSetting через API не допускаются.
 */
import type { PrismaClient } from "@prisma/client"
import type { z } from "zod"
import { BILLING_RULES_KEY, billingRulesSchema, readBillingRules, writeBillingRules } from "@/lib/billing/settings"
import {
  MAIL_DOMAIN_AUTOLINK_SETTING_KEY,
  mailDomainAutolinkSettingSchema,
} from "@/lib/mail/domain-autolink"
import { readDomainAutolinkSetting, writeDomainAutolinkSetting } from "@/lib/mail/domain-autolink-settings"
import {
  MAILBOX_TAGS_SETTING_KEY,
  mailboxTagsSettingSchema,
  readMailboxTagsSetting,
  writeMailboxTagsSetting,
} from "@/lib/mail/mailbox-tags-settings"
import {
  DEADLINE_SETTINGS_KEY,
  deadlineSettingsSchema,
  loadDeadlineSettings,
  toStoredDeadlineSettings,
  writeDeadlineSettings,
} from "@/lib/notifications/deadlines/settings"
import {
  RECURRENCE_SETTINGS_KEY,
  readRecurrenceSettings,
  recurrenceSettingsSchema,
  writeRecurrenceSettings,
} from "@/lib/requests/recurrence"

type Meta = { ip?: string | null; userAgent?: string | null }

export type SettingDefinition = {
  key: string
  title: string
  schema: z.ZodTypeAny
  read: (db: PrismaClient) => Promise<unknown>
  write: (actor: { id: string }, patch: never, meta: Meta, db: PrismaClient) => Promise<unknown>
}

export const SETTING_DEFINITIONS: readonly SettingDefinition[] = [
  {
    key: DEADLINE_SETTINGS_KEY,
    title: "Контроль сроков: рабочее время, порог эскалации непринятой заявки, напоминание до срока",
    schema: deadlineSettingsSchema,
    read: async (db) => toStoredDeadlineSettings(await loadDeadlineSettings(db)),
    write: (actor, patch, meta, db) => writeDeadlineSettings(actor, patch, meta, db),
  },
  {
    key: RECURRENCE_SETTINGS_KEY,
    title: "Плановые задачи: правило 29–31 числа, перенос на рабочий день, часовой пояс",
    schema: recurrenceSettingsSchema.strict(),
    read: (db) => readRecurrenceSettings(db),
    write: (actor, patch, meta, db) => writeRecurrenceSettings(actor, patch, meta, db),
  },
  {
    key: BILLING_RULES_KEY,
    title: "Начисления: смена тарифа внутри периода, пропуск периода, цена с НДС или без",
    schema: billingRulesSchema.strict(),
    read: (db) => readBillingRules(db),
    write: (actor, patch, meta, db) => writeBillingRules(actor, patch, meta, db),
  },
  {
    key: MAILBOX_TAGS_SETTING_KEY,
    title: "Теги почтовых ящиков и алиасы служебных адресов УК",
    schema: mailboxTagsSettingSchema,
    read: (db) => readMailboxTagsSetting(db),
    write: (actor, patch, meta, db) => writeMailboxTagsSetting(actor, patch, meta, db),
  },
  {
    key: MAIL_DOMAIN_AUTOLINK_SETTING_KEY,
    title: "Правила автопривязки входящих писем по домену отправителя",
    schema: mailDomainAutolinkSettingSchema,
    read: (db) => readDomainAutolinkSetting(db),
    write: (actor, patch, meta, db) => writeDomainAutolinkSetting(actor, patch, meta, db),
  },
]

export function findSetting(key: string): SettingDefinition | undefined {
  return SETTING_DEFINITIONS.find((definition) => definition.key === key)
}

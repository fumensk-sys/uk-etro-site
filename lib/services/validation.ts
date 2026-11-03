import { z } from "zod"
import { SERVICE_CATEGORIES, SERVICE_SCOPES, type ServiceCategoryValue, type ServiceScopeValue } from "@/lib/inquiries/labels"
import type { FieldIssue } from "@/lib/inquiries/validation"
import { RESERVED_SERVICE_SLUGS, SERVICE_PRICE_KINDS, type ServicePriceKindValue } from "./labels"

const text = (max: number) =>
  z
    .string({ invalid_type_error: "Ожидается текст" })
    .trim()
    .max(max, `Не длиннее ${max} символов`)

const slug = z
  .string({ invalid_type_error: "Ожидается текст" })
  .trim()
  .toLowerCase()
  .min(2, "Адрес страницы — не короче 2 символов")
  .max(64, "Адрес страницы — не длиннее 64 символов")
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Адрес страницы: латинские буквы, цифры и дефис")
  .refine((value) => !(RESERVED_SERVICE_SLUGS as readonly string[]).includes(value), "Этот адрес страницы занят")

/** Сумма в рублях: число или строка «12 500,50»; хранится строкой Decimal(12,2). */
const priceAmount = z
  .union([z.number(), z.string(), z.null()], { invalid_type_error: "Цена — число" })
  .transform((value, context) => {
    if (value === null) return null
    const normalized = String(value).replace(/[\s  ]/g, "").replace(",", ".")
    if (normalized === "") return null
    if (!/^\d{1,10}(\.\d{1,2})?$/.test(normalized) || Number(normalized) <= 0) {
      context.addIssue({ code: z.ZodIssueCode.custom, message: "Цена — положительное число, до двух знаков после запятой" })
      return z.NEVER
    }
    return normalized
  })

const fields = {
  slug,
  category: z.enum(SERVICE_CATEGORIES, { message: "Выберите категорию" }),
  scope: z.enum(SERVICE_SCOPES, { message: "Выберите территорию оказания" }),
  title: text(120).min(2, "Укажите название"),
  summary: text(300),
  description: text(8000),
  territory: text(1000),
  conditions: text(4000),
  priceKind: z.enum(SERVICE_PRICE_KINDS, { message: "Неизвестный вид цены" }),
  priceAmount,
  priceUnit: text(40),
  sortOrder: z
    .number({ invalid_type_error: "Порядок — целое число" })
    .int("Порядок — целое число")
    .min(-1000, "Порядок от -1000")
    .max(1000, "Порядок до 1000"),
  isActive: z.boolean({ invalid_type_error: "Ожидается да или нет" }),
}

export const serviceOfferCreateSchema = z
  .object({
    ...fields,
    summary: fields.summary.default(""),
    description: fields.description.default(""),
    territory: fields.territory.default(""),
    conditions: fields.conditions.default(""),
    priceKind: fields.priceKind.default("ON_REQUEST"),
    priceAmount: fields.priceAmount.optional().transform((value) => value ?? null),
    priceUnit: fields.priceUnit.default(""),
    sortOrder: fields.sortOrder.default(0),
    isActive: fields.isActive.default(false),
  })
  .strict("Лишнее поле в услуге")

export const serviceOfferPatchSchema = z.object(fields).partial().strict("Лишнее поле в услуге")

export type ServiceOfferData = {
  slug: string
  category: ServiceCategoryValue
  scope: ServiceScopeValue
  title: string
  summary: string
  description: string
  territory: string
  conditions: string
  priceKind: ServicePriceKindValue
  priceAmount: string | null
  priceUnit: string
  sortOrder: number
  isActive: boolean
}

/**
 * Правила целой карточки (ТЗ 3.1.1): у цены «фиксированная» и «от» есть сумма,
 * «по запросу» суммы не хранит; включить на витрине можно услугу с описанием,
 * территорией оказания и условиями.
 */
export function offerIssues(offer: ServiceOfferData): FieldIssue[] {
  const issues: FieldIssue[] = []
  if (offer.priceKind !== "ON_REQUEST" && !offer.priceAmount) {
    issues.push({ field: "priceAmount", message: "Укажите цену или выберите «по запросу»" })
  }
  if (offer.isActive) {
    if (!offer.description) issues.push({ field: "description", message: "Чтобы включить услугу, заполните описание" })
    if (!offer.territory) issues.push({ field: "territory", message: "Чтобы включить услугу, укажите территорию оказания" })
    if (!offer.conditions) issues.push({ field: "conditions", message: "Чтобы включить услугу, заполните условия" })
  }
  return issues
}

/** «По запросу» не хранит сумму и единицу, чтобы витрина не показала устаревшую цену. */
export function normalizeOffer(offer: ServiceOfferData): ServiceOfferData {
  return offer.priceKind === "ON_REQUEST" ? { ...offer, priceAmount: null, priceUnit: "" } : offer
}

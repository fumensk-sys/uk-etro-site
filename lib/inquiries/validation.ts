import { z } from "zod"
import {
  INQUIRY_STATUSES,
  LEAD_SOURCES,
  SERVICE_CATEGORIES,
  SERVICE_SCOPES,
} from "./labels"

/**
 * Проверка входных данных обращений. Сообщения — для человека, на русском:
 * интерфейс выводит поле error ответа и подсказки по полям из details.
 */

export type FieldIssue = { field: string; message: string }

export function issuesFromZod(error: z.ZodError): FieldIssue[] {
  return error.issues.map((issue) => ({
    field: issue.path.length > 0 ? issue.path.join(".") : "form",
    message: issue.message,
  }))
}

/** Пустая строка из формы означает «не указано». */
const emptyAsUndefined = (value: unknown) => (typeof value === "string" && value.trim() === "" ? undefined : value)

const text = (max: number) =>
  z
    .string({ invalid_type_error: "Ожидается текст" })
    .trim()
    .max(max, `Не длиннее ${max} символов`)

const PHONE_PATTERN = /^[+\d\s().-]+$/

export const publicInquirySchema = z
  .object({
    serviceOfferId: z.preprocess(emptyAsUndefined, text(64).optional()),
    category: z.preprocess(emptyAsUndefined, z.enum(SERVICE_CATEGORIES, { message: "Выберите услугу" }).optional()),
    scope: z.preprocess(emptyAsUndefined, z.enum(SERVICE_SCOPES, { message: "Неизвестная территория услуги" }).optional()),
    name: text(120).default(""),
    organization: text(200).default(""),
    phone: text(32)
      .min(1, "Укажите телефон")
      .refine((value) => PHONE_PATTERN.test(value), "Телефон: только цифры, пробелы, скобки, дефис и +")
      .refine((value) => {
        const digits = value.replace(/\D/g, "").length
        return digits >= 10 && digits <= 15
      }, "Проверьте номер телефона"),
    email: z.preprocess(emptyAsUndefined, text(254).email("Проверьте адрес электронной почты").optional()),
    objectAddress: text(300).default(""),
    comment: text(4000).default(""),
    consent: z.preprocess(
      (value) => value === true || value === "true" || value === "on",
      z.literal(true, { errorMap: () => ({ message: "Нужно согласие на обработку персональных данных" }) }),
    ),
  })
  .superRefine((value, context) => {
    if (!value.name && !value.organization) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ["name"], message: "Укажите имя или организацию" })
    }
  })

export type PublicInquiryInput = z.infer<typeof publicInquirySchema>

const optionalQuery = <T extends z.ZodTypeAny>(schema: T) => z.preprocess(emptyAsUndefined, schema.optional())

export const inquiryListQuerySchema = z.object({
  status: optionalQuery(z.enum(INQUIRY_STATUSES, { message: "Неизвестный статус" })),
  source: optionalQuery(z.enum(LEAD_SOURCES, { message: "Неизвестный источник" })),
  category: optionalQuery(z.enum(SERVICE_CATEGORIES, { message: "Неизвестная категория" })),
  scope: optionalQuery(z.enum(SERVICE_SCOPES, { message: "Неизвестная территория" })),
  assignee: optionalQuery(text(64)),
  q: optionalQuery(text(100)),
  page: z.preprocess(emptyAsUndefined, z.coerce.number().int().min(1, "Страница от 1").default(1)),
  pageSize: z.preprocess(
    emptyAsUndefined,
    z.coerce.number().int().min(1, "Размер страницы от 1").max(100, "Размер страницы до 100").default(20),
  ),
})

export type InquiryListQuery = z.infer<typeof inquiryListQuerySchema>

const nullableId = z.union([text(64).min(1, "Пустой идентификатор"), z.null()]).optional()

/** Правило маршрутизации: пустое условие совпадает с любым обращением. */
export const routingRuleInputSchema = z
  .object({
    source: z.union([z.enum(LEAD_SOURCES, { message: "Неизвестный источник" }), z.null()]).optional(),
    serviceOfferId: nullableId,
    category: z.union([z.enum(SERVICE_CATEGORIES, { message: "Неизвестная категория" }), z.null()]).optional(),
    scope: z.union([z.enum(SERVICE_SCOPES, { message: "Неизвестная территория" }), z.null()]).optional(),
    departmentId: nullableId,
    assigneeId: nullableId,
    isActive: z.boolean({ invalid_type_error: "Ожидается да или нет" }).optional(),
  })
  .strict("Лишнее поле в правиле")

export type RoutingRuleInput = z.infer<typeof routingRuleInputSchema>

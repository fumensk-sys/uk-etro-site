/**
 * HTTP-обработчики переписки (флаг mail): список и поиск, карточка письма, вложения, ручное связывание,
 * очередь разбора. Роль — withAuth (MAIL_ROLES), разбор параметров — zod, сценарии — service.ts.
 */
import type { PrismaClient } from "@prisma/client"
import { z } from "zod"
import { pageResult, parsePagination } from "@/lib/api/pagination"
import { parseJson, parseQuery } from "@/lib/api/validation"
import { createWithAuth, type AuthDeps } from "@/lib/api/with-auth"
import { prisma } from "@/lib/prisma"
import { getClientAddress } from "@/lib/security/request-security"
import { MAIL_ROLES, downloadMailAttachment, getMail, linkMail, listMail, setMailTriage, unlinkMail } from "./service"

export type MailRouteDeps = AuthDeps & { client?: PrismaClient }

const id = z.string().trim().min(1).max(64)
const date = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .transform((value) => new Date(`${value}T00:00:00Z`))

const listQuery = z.object({
  counterpartyId: id.optional(),
  requestId: id.optional(),
  triage: z.enum(["queue", "PENDING", "MATCHED", "AMBIGUOUS", "UNMATCHED", "DISMISSED"]).optional(),
  direction: z.enum(["INBOUND", "OUTBOUND", "INTERNAL", "UNKNOWN"]).optional(),
  q: z.string().trim().max(200).optional(),
  from: date.optional(),
  to: date.optional(),
  page: z.string().optional(),
  pageSize: z.string().optional(),
})

const linkBody = z.object({ counterpartyId: id.optional(), requestId: id.optional() }).strict()
const reason = z.string().trim().min(3, "Укажите причину (не меньше 3 символов).").max(1000)
const unlinkBody = z.object({ reason }).strict()
// AMBIGUOUS — неоднозначное совпадение: письмо возвращается в очередь разбора с объяснением (п. 5.4 handoff).
const triageBody = z.object({ triageStatus: z.enum(["DISMISSED", "UNMATCHED", "AMBIGUOUS"]), reason }).strict()

type MessageParams = { id: string }
type AttachmentParams = { id: string; attachmentId: string }
type LinkParams = { id: string; linkId: string }

export function createMailRoutes(deps: MailRouteDeps = {}) {
  const withAuth = createWithAuth(deps)
  const client = () => deps.client ?? prisma
  const options = { roles: MAIL_ROLES, capability: "mail" as const }
  const meta = (request: Request) => ({ ip: getClientAddress(request), userAgent: request.headers.get("user-agent") })

  return {
    list: withAuth(async ({ request, actor }) => {
      const { page: _page, pageSize: _size, ...query } = parseQuery(request, listQuery)
      const page = parsePagination(request)
      const { items, total } = await listMail(client(), actor, query, page)
      return Response.json(pageResult(items, total, page))
    }, options),

    get: withAuth<MessageParams>(async ({ actor, params }) => Response.json({ message: await getMail(client(), actor, params.id) }), options),

    triage: withAuth<MessageParams>(async ({ request, actor, params }) => {
      const body = await parseJson(request, triageBody)
      return Response.json(await setMailTriage(client(), actor, params.id, body.triageStatus, body.reason, meta(request)))
    }, options),

    attachment: withAuth<AttachmentParams>(async ({ request, actor, params }) => {
      const inline = new URL(request.url).searchParams.get("inline") === "1"
      return downloadMailAttachment(client(), actor, params.id, params.attachmentId, { inline, meta: meta(request) })
    }, options),

    link: withAuth<MessageParams>(async ({ request, actor, params }) => {
      const body = await parseJson(request, linkBody)
      return Response.json({ link: await linkMail(client(), actor, params.id, body, meta(request)) }, { status: 201 })
    }, options),

    unlink: withAuth<LinkParams>(async ({ request, actor, params }) => {
      const body = await parseJson(request, unlinkBody)
      return Response.json(await unlinkMail(client(), actor, params.id, params.linkId, body.reason, meta(request)))
    }, options),
  }
}

export const mailRoutes = createMailRoutes()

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
import {
  addDomainAutolinkRule,
  listDomainAutolinkRuleViews,
  removeDomainAutolinkRule,
  updateDomainAutolinkRule,
} from "../domain-autolink-settings"
import {
  createRequestFromMail,
  createRequestFromMailSchema,
} from "./create-request"
import { runDomainAutolinkBackfill } from "./domain-autolink-backfill"
import {
  downloadTenantPublishedAttachment,
  listPublications,
  listTenantPublishedMail,
  publishMail,
  revokePublication,
} from "./publication"
import {
  MAIL_ROLES,
  downloadMailAttachment,
  getMail,
  linkMail,
  listMail,
  listMailboxTags,
  listMailLinkTargets,
  previewMailAttachment,
  setMailTriage,
  unlinkMail,
} from "./service"

export type MailRouteDeps = AuthDeps & { client?: PrismaClient }

const id = z.string().trim().min(1).max(64)
const date = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .transform((value) => new Date(`${value}T00:00:00Z`))

const listQuery = z.object({
  counterpartyId: id.optional(),
  requestId: id.optional(),
  staffUserId: id.optional(),
  departmentId: id.optional(),
  triage: z.enum(["queue", "internal_staff", "PENDING", "MATCHED", "AMBIGUOUS", "UNMATCHED", "DISMISSED"]).optional(),
  direction: z.enum(["INBOUND", "OUTBOUND", "INTERNAL", "UNKNOWN"]).optional(),
  mailbox: z
    .string()
    .trim()
    .email()
    .max(254)
    .transform((value) => value.toLowerCase())
    .optional(),
  mailboxTag: z
    .string()
    .trim()
    .min(1)
    .max(40)
    .regex(/^[a-z0-9][a-z0-9_-]*$/i)
    .transform((value) => value.toLowerCase())
    .optional(),
  q: z.string().trim().max(200).optional(),
  from: date.optional(),
  to: date.optional(),
  page: z.string().optional(),
  pageSize: z.string().optional(),
})

const linkTargetsQuery = z.object({
  kind: z.enum(["staff", "department"]),
  q: z.string().trim().max(200).optional(),
})

const linkBody = z
  .object({
    counterpartyId: id.optional(),
    requestId: id.optional(),
    staffUserId: id.optional(),
    departmentId: id.optional(),
  })
  .strict()
const reason = z.string().trim().min(3, "Укажите причину (не меньше 3 символов).").max(1000)
const unlinkBody = z.object({ reason }).strict()
// AMBIGUOUS — неоднозначное совпадение: письмо возвращается в очередь разбора с объяснением (п. 5.4 handoff).
const triageBody = z.object({ triageStatus: z.enum(["DISMISSED", "UNMATCHED", "AMBIGUOUS"]), reason }).strict()

// strict: лишние поля (например bcc/headers) не принимаются молча.
const publishBody = z
  .object({
    counterpartyId: id,
    requestId: id.optional(),
    includeBody: z.boolean(),
    customExcerpt: z.string().trim().max(5000).optional(),
    attachmentIds: z.array(id).max(50),
    comment: z.string().trim().max(1000).optional(),
    allowForeignDomain: z.boolean().optional(),
  })
  .strict()

const domainAutolinkListQuery = z.object({
  counterpartyId: id.optional(),
})

const domainAutolinkCreateBody = z
  .object({
    domain: z.string().trim().min(1, "Укажите почтовый домен.").max(253),
    counterpartyId: id,
    excludeUkStaff: z.boolean().optional().default(true),
  })
  .strict()

const domainAutolinkUpdateBody = z
  .object({
    domain: z.string().trim().min(1, "Укажите почтовый домен.").max(253),
    counterpartyId: id.optional(),
    excludeUkStaff: z.boolean(),
  })
  .strict()

const domainAutolinkDeleteBody = z
  .object({
    domain: z.string().trim().min(1, "Укажите почтовый домен.").max(253),
    counterpartyId: id.optional(),
  })
  .strict()

const domainAutolinkBackfillQuery = z.object({
  domain: z.string().trim().min(1).max(253).optional(),
  counterpartyId: id.optional(),
})

const domainAutolinkBackfillBody = z
  .object({
    domain: z.string().trim().min(1).max(253).optional(),
    counterpartyId: id.optional(),
    dryRun: z.boolean().optional().default(true),
  })
  .strict()

type PublicationParams = { id: string; pubId: string }
type TenantAttachmentParams = { pubId: string; attachmentId: string }
type MessageParams = { id: string }
type AttachmentParams = { id: string; attachmentId: string }
type LinkParams = { id: string; linkId: string }

export function createMailRoutes(deps: MailRouteDeps = {}) {
  const withAuth = createWithAuth(deps)
  const client = () => deps.client ?? prisma
  const options = { roles: MAIL_ROLES, capability: "mail" as const }
  const publishOptions = options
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

    attachmentPreview: withAuth<AttachmentParams>(async ({ request, actor, params }) => {
      return previewMailAttachment(client(), actor, params.id, params.attachmentId, new URL(request.url))
    }, options),

    linkTargets: withAuth(async ({ request, actor }) => {
      const query = parseQuery(request, linkTargetsQuery)
      return Response.json(await listMailLinkTargets(client(), actor, query), { headers: { "Cache-Control": "no-store" } })
    }, options),

    mailboxTags: withAuth(
      async ({ actor }) => Response.json(await listMailboxTags(client(), actor), { headers: { "Cache-Control": "no-store" } }),
      options,
    ),

    link: withAuth<MessageParams>(async ({ request, actor, params }) => {
      const body = await parseJson(request, linkBody)
      return Response.json({ link: await linkMail(client(), actor, params.id, body, meta(request)) }, { status: 201 })
    }, options),

    unlink: withAuth<LinkParams>(async ({ request, actor, params }) => {
      const body = await parseJson(request, unlinkBody)
      return Response.json(await unlinkMail(client(), actor, params.id, params.linkId, body.reason, meta(request)))
    }, options),

    publications: withAuth<MessageParams>(
      async ({ actor, params }) => Response.json(await listPublications(client(), actor, params.id)),
      publishOptions,
    ),

    publish: withAuth<MessageParams>(async ({ request, actor, params }) => {
      const body = await parseJson(request, publishBody)
      return Response.json({ publication: await publishMail(client(), actor, params.id, body, meta(request)) }, { status: 201 })
    }, publishOptions),

    unpublish: withAuth<PublicationParams>(
      async ({ request, actor, params }) => Response.json(await revokePublication(client(), actor, params.id, params.pubId, meta(request))),
      publishOptions,
    ),

    createRequest: withAuth<MessageParams>(async ({ request, actor, params }) => {
      const body = await parseJson(request, createRequestFromMailSchema)
      return Response.json(
        await createRequestFromMail(client(), actor, params.id, body, meta(request), { env: deps.env }),
        { status: 201 },
      )
    }, options),

    listDomainAutolink: withAuth(async ({ request }) => {
      const query = parseQuery(request, domainAutolinkListQuery)
      return Response.json(await listDomainAutolinkRuleViews(client(), query), {
        headers: { "Cache-Control": "no-store" },
      })
    }, options),

    createDomainAutolink: withAuth(async ({ request, actor }) => {
      const body = await parseJson(request, domainAutolinkCreateBody)
      const rule = await addDomainAutolinkRule(client(), actor, body, meta(request))
      return Response.json({ rule }, { status: 201 })
    }, options),

    updateDomainAutolink: withAuth(async ({ request, actor }) => {
      const body = await parseJson(request, domainAutolinkUpdateBody)
      const rule = await updateDomainAutolinkRule(client(), actor, body, meta(request))
      return Response.json({ rule })
    }, options),

    deleteDomainAutolink: withAuth(async ({ request, actor }) => {
      const body = await parseJson(request, domainAutolinkDeleteBody)
      return Response.json(await removeDomainAutolinkRule(client(), actor, body, meta(request)))
    }, options),

    previewDomainAutolinkBackfill: withAuth(async ({ request, actor }) => {
      const query = parseQuery(request, domainAutolinkBackfillQuery)
      return Response.json(
        await runDomainAutolinkBackfill(client(), {
          ...query,
          dryRun: true,
          actor,
          meta: meta(request),
        }),
        { headers: { "Cache-Control": "no-store" } },
      )
    }, options),

    runDomainAutolinkBackfill: withAuth(async ({ request, actor }) => {
      const body = await parseJson(request, domainAutolinkBackfillBody)
      return Response.json(
        await runDomainAutolinkBackfill(client(), {
          domain: body.domain,
          counterpartyId: body.counterpartyId,
          dryRun: body.dryRun,
          actor,
          meta: meta(request),
        }),
        { headers: { "Cache-Control": "no-store" } },
      )
    }, options),
  }
}

export const mailRoutes = createMailRoutes()

/** Кабинет арендатора: только явно опубликованное ему (флаг mail, роль TENANT). */
export function createTenantMailRoutes(deps: MailRouteDeps = {}) {
  const withAuth = createWithAuth(deps)
  const client = () => deps.client ?? prisma
  const tenantOptions = { roles: ["TENANT"] as const, capability: "mail" as const }

  return {
    list: withAuth(async ({ actor }) => Response.json(await listTenantPublishedMail(client(), actor)), tenantOptions),
    attachment: withAuth<TenantAttachmentParams>(
      async ({ request, actor, params }) => {
        const inline = new URL(request.url).searchParams.get("inline") === "1"
        return downloadTenantPublishedAttachment(
          client(),
          actor,
          params.pubId,
          params.attachmentId,
          {
            ip: getClientAddress(request),
            userAgent: request.headers.get("user-agent"),
          },
          { inline },
        )
      },
      tenantOptions,
    ),
  }
}

export const tenantMailRoutes = createTenantMailRoutes()

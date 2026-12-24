/**
 * Реестр контрагентов и договоров аренды из 1С (ТЗ 3.8, карточка контрагента ТЗ 3.6.4) — только чтение.
 * Доступ: ADMIN и договорной отдел (как к сканам, lib/access/resources/leases.ts); мастер, руководитель
 * другого профиля и арендатор — 404. Файлы документов — через /api/files/<id> с проверкой по владельцу и журналом.
 */
import type { Prisma, PrismaClient } from "@prisma/client"
import { z } from "zod"
import { ApiError } from "@/lib/api/errors"
import { pageResult, parsePagination } from "@/lib/api/pagination"
import { parseQuery } from "@/lib/api/validation"
import { createWithAuth, type AuthDeps } from "@/lib/api/with-auth"
import { fileUrl } from "@/lib/files/store"
import { prisma } from "@/lib/prisma"

export const LEASE_REGISTRY_ROLES = ["ADMIN", "CONTRACT_OFFICER"] as const

export type LeaseRouteDeps = AuthDeps & { client?: PrismaClient }

const listQuery = z.object({
  q: z.string().trim().max(200).optional(),
  /** archived=true — только архив, false (по умолчанию) — только действующие. */
  archived: z.enum(["true", "false"]).optional(),
  /** includeArchived=true — и действующие, и архивные: поиск в диалоге «Связать» (п. 5.4 handoff). */
  includeArchived: z.enum(["true", "false"]).optional(),
  page: z.string().optional(),
  pageSize: z.string().optional(),
})

const day = (value: Date | null) => (value ? value.toISOString().slice(0, 10) : null)
const money = (value: Prisma.Decimal | null) => (value === null ? null : value.toFixed(2))

export function createLeaseRoutes(deps: LeaseRouteDeps = {}) {
  const withAuth = createWithAuth(deps)
  const client = () => deps.client ?? prisma
  const options = { roles: LEASE_REGISTRY_ROLES }

  return {
    listCounterparties: withAuth(async ({ request }) => {
      const query = parseQuery(request, listQuery)
      const page = parsePagination(request)
      const q = query.q
      const where: Prisma.CounterpartyWhereInput = {
        ...(query.includeArchived === "true" ? {} : { isArchived: query.archived === "true" }),
        ...(q
          ? {
              OR: [
                { name: { contains: q, mode: "insensitive" } },
                { fullName: { contains: q, mode: "insensitive" } },
                { inn: { startsWith: q } },
                { contacts: { some: { fullName: { contains: q, mode: "insensitive" } } } },
                {
                  leaseContracts: {
                    some: {
                      isArchived: false,
                      premises: {
                        some: {
                          premise: {
                            OR: [
                              { number: { contains: q, mode: "insensitive" } },
                              { title: { contains: q, mode: "insensitive" } },
                              { building: { name: { contains: q, mode: "insensitive" } } },
                              { building: { address: { contains: q, mode: "insensitive" } } },
                            ],
                          },
                        },
                      },
                    },
                  },
                },
              ],
            }
          : {}),
      }
      const [rows, total] = await Promise.all([
        client().counterparty.findMany({
          where,
          orderBy: { name: "asc" },
          skip: page.skip,
          take: page.take,
          select: {
            id: true,
            name: true,
            inn: true,
            kpp: true,
            kind: true,
            externalSystem: true,
            isArchived: true,
            _count: { select: { leaseContracts: true, mailLinks: true } },
          },
        }),
        client().counterparty.count({ where }),
      ])
      return Response.json(
        pageResult(
          rows.map(({ _count, ...row }) => ({ ...row, contractsCount: _count.leaseContracts, mailCount: _count.mailLinks })),
          total,
          page,
        ),
      )
    }, options),

    getCounterparty: withAuth<{ id: string }>(async ({ params }) => {
      const row = await client().counterparty.findUnique({
        where: { id: params.id },
        include: {
          contacts: { where: { isArchived: false }, orderBy: { fullName: "asc" } },
          leaseContracts: {
            orderBy: [{ date: "desc" }],
            include: {
              premises: { include: { premise: { select: { id: true, number: true, building: { select: { id: true, name: true, address: true } } } } } },
              amendments: { where: { isArchived: false }, orderBy: { date: "asc" } },
            },
          },
          documents: { orderBy: [{ date: "desc" }, { createdAt: "desc" }, { id: "asc" }] },
          _count: { select: { mailLinks: true } },
        },
      })
      if (!row) throw new ApiError(404, "NOT_FOUND", "Контрагент не найден.")
      const contractIds = row.leaseContracts.map((contract) => contract.id)
      const contractDocuments = contractIds.length
        ? await client().externalDocument.findMany({
            where: { leaseContractId: { in: contractIds } },
            orderBy: [{ date: "desc" }, { createdAt: "desc" }, { id: "asc" }],
          })
        : []
      const fileIds = Array.from(
        new Set([...row.documents, ...contractDocuments].map((item) => item.fileId).filter(Boolean)),
      )
      const storedFiles =
        fileIds.length > 0 && typeof client().storedFile?.findMany === "function"
          ? await client().storedFile.findMany({
              where: { id: { in: fileIds } },
              select: { id: true, originalName: true, mime: true, size: true },
            })
          : []
      const fileById = new Map(storedFiles.map((file) => [file.id, file]))
      const document = (item: {
        id: string
        kind: string
        number: string
        date: Date | null
        title: string
        fileId: string
        signingStatus: string
      }) => {
        const stored = fileById.get(item.fileId)
        return {
          id: item.id,
          kind: item.kind,
          number: item.number,
          date: day(item.date),
          title: item.title,
          signingStatus: item.signingStatus,
          fileName: stored?.originalName ?? null,
          mimeType: stored?.mime ?? null,
          sizeBytes: stored?.size ?? null,
          downloadUrl: fileUrl(item.fileId),
        }
      }
      return Response.json({
        counterparty: {
          id: row.id,
          name: row.name,
          fullName: row.fullName,
          kind: row.kind,
          inn: row.inn,
          kpp: row.kpp,
          ogrn: row.ogrn,
          legalAddress: row.legalAddress,
          postalAddress: row.postalAddress,
          phones: row.phones,
          emails: row.emails,
          comment: row.comment,
          isArchived: row.isArchived,
          externalSystem: row.externalSystem,
          portalUserId: row.portalUserId,
          mailCount: row._count.mailLinks,
          mailUrl: `/api/mail/messages?counterpartyId=${row.id}`,
          contacts: row.contacts.map((contact) => ({ id: contact.id, fullName: contact.fullName, position: contact.position, phones: contact.phones, emails: contact.emails })),
          contracts: row.leaseContracts.map((contract) => ({
            id: contract.id,
            number: contract.number,
            date: day(contract.date),
            kind: contract.kind,
            title: contract.title,
            startDate: day(contract.startDate),
            endDate: day(contract.endDate),
            terminationDate: day(contract.terminationDate),
            status: contract.status,
            monthlyAmount: money(contract.monthlyAmount),
            signingStatus: contract.signingStatus,
            premises: contract.premises.map((item) => ({
              premiseId: item.premiseId,
              number: item.premise.number,
              building: item.premise.building,
              area: item.area,
              monthlyRate: money(item.monthlyRate),
              startDate: day(item.startDate),
              endDate: day(item.endDate),
            })),
            amendments: contract.amendments.map((amendment) => ({
              id: amendment.id,
              number: amendment.number,
              date: day(amendment.date),
              summary: amendment.summary,
              newEndDate: day(amendment.newEndDate),
              newMonthlyAmount: money(amendment.newMonthlyAmount),
              signingStatus: amendment.signingStatus,
            })),
            documents: contractDocuments.filter((item) => item.leaseContractId === contract.id).map(document),
          })),
          documents: row.documents.map(document),
        },
      })
    }, options),
  }
}

export const leaseRoutes = createLeaseRoutes()

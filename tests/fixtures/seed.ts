import { mkdir, rm, writeFile } from "node:fs/promises"
import path from "node:path"
import { PrismaClient } from "@prisma/client"
import { hashPassword } from "../../lib/auth"
import { ACCOUNTS, E2E_PASSWORD, IDS, TEXT } from "./data"
import { RUNTIME_DIRS } from "./env"

/**
 * Детерминированный сид базы e2e (владелец: чат 7 QA). Вызывается из сетап-проекта
 * Playwright после `prisma migrate deploy`. Очищает все таблицы кроме журнала миграций,
 * поэтому работает только с базой, прошедшей requireE2EDatabaseUrl().
 */

/** Минимальный корректный PNG 1×1. */
export const PNG_1X1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
)

/** Минимальный PDF из одной пустой страницы. */
export function minimalPdf(title: string) {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >>",
  ]
  let body = "%PDF-1.4\n"
  const offsets: number[] = []
  objects.forEach((object, index) => {
    offsets.push(Buffer.byteLength(body))
    body += `${index + 1} 0 obj\n${object}\nendobj\n`
  })
  const xref = Buffer.byteLength(body)
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  for (const offset of offsets) body += `${String(offset).padStart(10, "0")} 00000 n \n`
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info << /Title (${title}) >> >>\nstartxref\n${xref}\n%%EOF\n`
  return Buffer.from(body, "latin1")
}

export function createE2EPrisma(databaseUrl: string) {
  return new PrismaClient({ datasourceUrl: databaseUrl, log: ["error"] })
}

export async function resetDatabase(prisma: PrismaClient) {
  const tables = await prisma.$queryRaw<Array<{ tablename: string }>>`
    SELECT tablename FROM pg_tables
    WHERE schemaname = current_schema() AND tablename <> '_prisma_migrations'
  `
  if (tables.length === 0) return
  const list = tables.map(({ tablename }) => `"${tablename.replace(/"/g, '""')}"`).join(", ")
  await prisma.$executeRawUnsafe(`TRUNCATE TABLE ${list} RESTART IDENTITY CASCADE`)
}

export async function resetRuntimeDirs() {
  for (const dir of Object.values(RUNTIME_DIRS)) {
    await rm(dir, { recursive: true, force: true })
    await mkdir(dir, { recursive: true })
  }
}

const DAY = 24 * 60 * 60 * 1000

export async function seedDatabase(prisma: PrismaClient) {
  const passwordHash = await hashPassword(E2E_PASSWORD)
  const now = Date.now()

  // Подразделения до пользователей: User.departmentId ссылается на Department, а руководитель
  // (Department.headId) проставляется после создания пользователей.
  await prisma.department.create({ data: { id: IDS.departmentA, name: TEXT.departmentA, kind: "MAINTENANCE" } })
  await prisma.department.create({ data: { id: IDS.departmentB, name: TEXT.departmentB, kind: "CONTRACTS" } })

  for (const account of Object.values(ACCOUNTS)) {
    await prisma.user.create({
      data: {
        id: account.id,
        email: account.email,
        password: passwordHash,
        firstName: account.firstName,
        lastName: account.lastName,
        phone: account.phone,
        role: account.role,
        companyName: account.companyName ?? "",
        inn: account.inn ?? "",
        isActive: account.isActive,
        departmentId: account.departmentId ?? null,
      },
    })
  }
  await prisma.department.update({ where: { id: IDS.departmentA }, data: { headId: ACCOUNTS.deptHead.id } })

  await prisma.building.create({
    data: {
      id: IDS.buildingA,
      name: TEXT.buildingA,
      address: TEXT.addressA,
      landlordId: ACCOUNTS.landlord.id,
      totalArea: 2400,
      floors: 4,
    },
  })
  await prisma.building.create({
    data: { id: IDS.buildingB, name: TEXT.buildingB, address: TEXT.addressB, totalArea: 900, floors: 1 },
  })

  const premises = [
    {
      id: IDS.premiseFree,
      buildingId: IDS.buildingA,
      number: "101",
      title: TEXT.premiseFreeTitle,
      floor: 1,
      area: 45.5,
      status: "FREE" as const,
      monthlyRent: 45500,
      description: "Светлый офис на первом этаже для e2e-проверок каталога.",
    },
    {
      id: IDS.premiseTenantA,
      buildingId: IDS.buildingA,
      number: "102",
      floor: 1,
      area: 60,
      status: "OCCUPIED" as const,
      monthlyRent: 60000,
      tenantId: ACCOUNTS.tenantA.id,
    },
    {
      id: IDS.premiseTenantB,
      buildingId: IDS.buildingA,
      number: "201",
      floor: 2,
      area: 80,
      status: "OCCUPIED" as const,
      monthlyRent: 80000,
      tenantId: ACCOUNTS.tenantB.id,
    },
    {
      id: IDS.premiseMaintenance,
      buildingId: IDS.buildingB,
      number: "001",
      floor: 1,
      area: 300,
      status: "MAINTENANCE" as const,
      monthlyRent: 150000,
    },
    {
      id: IDS.premiseArchived,
      buildingId: IDS.buildingA,
      number: "301",
      title: TEXT.premiseArchivedTitle,
      floor: 3,
      area: 30,
      status: "FREE" as const,
      monthlyRent: 30000,
      isArchived: true,
    },
  ]
  for (const premise of premises) await prisma.premise.create({ data: premise })

  await prisma.contract.create({
    data: {
      id: IDS.contractA,
      contractNumber: "E2E-001",
      premiseId: IDS.premiseTenantA,
      tenantId: ACCOUNTS.tenantA.id,
      startDate: new Date(now - 180 * DAY),
      endDate: new Date(now + 185 * DAY),
      monthlyRent: 60000,
      status: "ACTIVE",
    },
  })
  await prisma.contract.create({
    data: {
      id: IDS.contractB,
      contractNumber: "E2E-002",
      premiseId: IDS.premiseTenantB,
      tenantId: ACCOUNTS.tenantB.id,
      startDate: new Date(now - 90 * DAY),
      endDate: new Date(now + 275 * DAY),
      monthlyRent: 80000,
      status: "ACTIVE",
    },
  })

  await writeTenantDocument(prisma, IDS.tenantDocA, ACCOUNTS.tenantA.id, TEXT.tenantDocA, "akt-sverki-alfa.pdf")
  await writeTenantDocument(prisma, IDS.tenantDocB, ACCOUNTS.tenantB.id, TEXT.tenantDocB, "akt-sverki-beta.pdf")

  await prisma.request.create({
    data: {
      id: IDS.requestA,
      departmentId: IDS.departmentA,
      premiseId: IDS.premiseTenantA,
      authorId: ACCOUNTS.tenantA.id,
      type: "PLUMBING",
      priority: "MEDIUM",
      subject: TEXT.requestA,
      description: "Капает кран в санузле на первом этаже.",
      status: "NEW",
      createdAt: new Date(now - 2 * 60 * 60 * 1000),
      slaDeadline: new Date(now + 2 * DAY),
    },
  })
  await prisma.request.create({
    data: {
      id: IDS.requestADone,
      departmentId: IDS.departmentA,
      premiseId: IDS.premiseTenantA,
      authorId: ACCOUNTS.tenantA.id,
      assignedToId: ACCOUNTS.employee.id,
      type: "ELECTRICAL",
      priority: "LOW",
      subject: TEXT.requestADone,
      description: "Перегорела лампа над входной дверью.",
      status: "DONE",
      createdAt: new Date(now - 6 * DAY),
      slaDeadline: new Date(now - 3 * DAY),
      completedAt: new Date(now - 4 * DAY),
    },
  })
  await prisma.request.create({
    data: {
      id: IDS.requestB,
      departmentId: IDS.departmentB,
      premiseId: IDS.premiseTenantB,
      authorId: ACCOUNTS.tenantB.id,
      assignedToId: ACCOUNTS.employee.id,
      type: "ELECTRICAL",
      priority: "HIGH",
      subject: TEXT.requestB,
      description: "Во втором этаже не горит свет в коридоре.",
      status: "IN_PROGRESS",
      createdAt: new Date(now - DAY),
      slaDeadline: new Date(now + DAY),
    },
  })
  await prisma.request.create({
    data: {
      id: IDS.requestPlanned,
      departmentId: IDS.departmentA,
      premiseId: IDS.premiseTenantA,
      authorId: ACCOUNTS.admin.id,
      assignedToId: ACCOUNTS.employee.id,
      type: "GENERAL",
      priority: "MEDIUM",
      subject: TEXT.requestPlanned,
      description: "Плановая служебная задача, арендатор её не видит.",
      status: "NEW",
      createdAt: new Date(now - 3 * 60 * 60 * 1000),
      slaDeadline: new Date(now + 7 * DAY),
      isPlanned: true,
      recurrence: "MONTHLY",
    },
  })
  await prisma.requestComment.create({
    data: { requestId: IDS.requestA, userId: ACCOUNTS.admin.id, comment: "E2E: заявка принята, мастер подойдёт." },
  })

  await writeAttachment(prisma, IDS.attachmentA, IDS.requestA, "e2e-alfa-photo.png")
  await writeAttachment(prisma, IDS.attachmentB, IDS.requestB, "e2e-beta-photo.png")

  await prisma.requestTemplate.create({
    data: {
      id: IDS.template,
      name: "E2E Сантехника",
      category: "PLUMBING",
      // Описание заявки собирается только из полей шаблона, поэтому обязательное поле нужно.
      fields: JSON.stringify([
        { key: "details", label: "Описание проблемы", type: "textarea", required: true },
        { key: "room", label: "Помещение санузла", type: "text", required: false },
      ]),
    },
  })

  // Этап 2, витрина (ТЗ 3.1.1–3.1.3, сценарий 1): услуга за пределами территории и правило
  // маршрутизации, которое отдаёт её обращения подразделению «Альфа» (руководитель deptHead).
  await prisma.serviceOffer.create({
    data: {
      id: IDS.serviceExternal,
      slug: TEXT.serviceExternalSlug,
      category: "CLEANING",
      scope: "EXTERNAL",
      title: TEXT.serviceExternal,
      summary: "Генеральная и поддерживающая уборка на объекте заказчика.",
      description: "Выезд бригады с инвентарём и средствами. Объём и график согласует ответственный специалист.",
      territory: TEXT.serviceExternalTerritory,
      conditions: "Договор оказания услуг заключается после согласования объёма.",
      priceKind: "FROM",
      priceAmount: 5000,
      priceUnit: "за выезд",
      isActive: true,
    },
  })
  await prisma.routingRule.create({
    data: { id: IDS.routingExternal, serviceOfferId: IDS.serviceExternal, departmentId: IDS.departmentA },
  })

  // Вид работ с обязательными фото до и после (ТЗ 3.2.4, сценарий 3).
  await prisma.workType.create({
    data: {
      id: IDS.workTypePhotos,
      name: TEXT.workTypePhotos,
      category: "PLUMBING",
      photosBeforeRequired: true,
      photosAfterRequired: true,
    },
  })

  await prisma.lead.create({
    data: {
      id: IDS.lead,
      name: TEXT.lead,
      phone: "+7 900 000-00-10",
      email: "ivan.lead@uketro.test",
      premiseId: IDS.premiseFree,
      comment: "E2E: хочу посмотреть офис 101.",
      consent: true,
    },
  })
}

async function writeAttachment(prisma: PrismaClient, id: string, requestId: string, fileName: string) {
  await writeFile(path.join(RUNTIME_DIRS.uploads, fileName), PNG_1X1)
  await prisma.requestAttachment.create({
    data: { id, requestId, fileUrl: `/api/uploads/${fileName}`, fileName },
  })
}

async function writeTenantDocument(
  prisma: PrismaClient,
  id: string,
  tenantId: string,
  title: string,
  fileName: string,
) {
  const storageKey = `documents/${tenantId}/${id}.pdf`
  const filePath = path.join(RUNTIME_DIRS.uploads, ...storageKey.split("/"))
  await mkdir(path.dirname(filePath), { recursive: true })
  await writeFile(filePath, minimalPdf(title))
  await prisma.tenantDocument.create({
    data: { id, tenantId, type: "ACT", title, fileName, storageKey },
  })
}

#!/usr/bin/env node
// Design Harness, экран 6: контрагенты с договорами, переписка, очередь разбора, коннектор, помещения.
// Только для временной базы с именем на _test/_ci/_dev/_e2e. Идемпотентен (ключи upsert), существующие данные не трогает.
// Состояние heartbeat пересчитывается от текущего времени при каждом запуске.
//
//   DATABASE_URL=postgresql://…/uk_etro_design_test node scripts/design/seed-mail.mjs
import { createHash } from "node:crypto"
import { mkdirSync, writeFileSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { deflateSync } from "node:zlib"
import { PrismaClient } from "@prisma/client"

const database = (() => {
  try {
    return decodeURIComponent(new URL(process.env.DATABASE_URL ?? "").pathname.replace(/^\//, ""))
  } catch {
    return ""
  }
})()
if (process.env.NODE_ENV === "production" || !/_(test|ci|dev|e2e)$/.test(database)) {
  console.error(`Отказ: сид дизайна разрешён только для тестовой базы, получена «${database}».`)
  process.exit(1)
}

const prisma = new PrismaClient()
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..")
const uploads = process.env.UPLOAD_DIR?.trim() || path.join(root, "uploads")
const MINUTE = 60_000

/* ───────── файлы: настоящие PDF и PNG, чтобы работали скачивание и просмотр ───────── */

function pdfBytes(text) {
  const stream = `BT /F1 20 Tf 72 740 Td (${text}) Tj ET`
  const parts = [
    "<</Type/Catalog/Pages 2 0 R>>",
    "<</Type/Pages/Kids[3 0 R]/Count 1>>",
    "<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>",
    `<</Length ${stream.length}>>\nstream\n${stream}\nendstream`,
    "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>",
  ]
  let body = "%PDF-1.4\n"
  const offsets = []
  parts.forEach((part, index) => {
    offsets.push(body.length)
    body += `${index + 1} 0 obj\n${part}\nendobj\n`
  })
  const xref = body.length
  body += `xref\n0 ${parts.length + 1}\n0000000000 65535 f \n`
  for (const offset of offsets) body += `${String(offset).padStart(10, "0")} 00000 n \n`
  body += `trailer\n<</Size ${parts.length + 1}/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF\n`
  return Buffer.from(body, "latin1")
}

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})
function crc32(buffer) {
  let c = 0xffffffff
  for (const byte of buffer) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
function chunk(type, data) {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type, "ascii"), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body))
  return Buffer.concat([length, body, crc])
}
function pngBytes(width, height, rgb) {
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header.set([8, 2, 0, 0, 0], 8)
  const row = Buffer.alloc(1 + width * 3)
  const raw = Buffer.alloc(row.length * height)
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const stripe = (Math.floor(x / 16) + Math.floor(y / 16)) % 2 === 0
      const offset = y * row.length + 1 + x * 3
      raw[offset] = stripe ? rgb[0] : 243
      raw[offset + 1] = stripe ? rgb[1] : 241
      raw[offset + 2] = stripe ? rgb[2] : 233
    }
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ])
}

const sha = (bytes) => createHash("sha256").update(bytes).digest("hex")

function writeUpload(storageKey, bytes) {
  const target = path.join(uploads, ...storageKey.split("/"))
  mkdirSync(path.dirname(target), { recursive: true })
  writeFileSync(target, bytes)
}

async function mailBlob(bytes, detectedType) {
  const sha256 = sha(bytes)
  const storageKey = `mail/${sha256.slice(0, 2)}/${sha256}`
  writeUpload(storageKey, bytes)
  await prisma.mailBlob.upsert({ where: { sha256 }, update: {}, create: { sha256, size: bytes.length, detectedType, storageKey } })
  return { sha256, size: bytes.length }
}

async function storedDocument({ counterpartyId, name, bytes }) {
  const sha256 = sha(bytes)
  const storageKey = `design/${sha256.slice(0, 16)}.pdf`
  writeUpload(storageKey, bytes)
  const existing = await prisma.storedFile.findUnique({ where: { storageKey } })
  if (existing) return { id: existing.id, sha256 }
  const row = await prisma.storedFile.create({
    data: { ownerKind: "counterparty", ownerId: counterpartyId, purpose: "lease-document", originalName: name, mime: "application/pdf", size: bytes.length, sha256, storageKey },
  })
  return { id: row.id, sha256 }
}

const day = (value) => new Date(`${value}T00:00:00Z`)
const at = (value) => new Date(`${value}+07:00`)

try {
  /* ───────── помещения для доступности и каталога ───────── */
  const building = await prisma.building.findFirstOrThrow({ orderBy: { name: "asc" }, select: { id: true } })
  const premiseDefs = [
    { number: "401", title: "Офис 401, панорамные окна", floor: 4, area: 64, status: "FREE", monthlyRent: 52000, visibility: "AUTO", description: "Светлый open space на четвёртом этаже: две переговорные, кухня-зона, отдельный вход с лифтового холла. Мебель по договорённости." },
    { number: "402", title: "Офис 402, угловой", floor: 4, area: 88.5, status: "OCCUPIED", monthlyRent: 61000, visibility: "AUTO", plannedVacateAt: "2026-12-01", description: "Угловой офис с двумя кабинетами и приёмной. Арендатор выезжает в конце ноября, помещение будет готово к показу после уборки." },
    { number: "403", title: "Торговая площадь 403", floor: 1, area: 142, status: "OCCUPIED", monthlyRent: 98000, visibility: "AUTO", description: "Торговая площадь с витринными окнами на Демонстрационную улицу. Отдельный вход, зона разгрузки со двора." },
    { number: "404", title: "Склад 404 (скрыт с сайта)", floor: 1, area: 210, status: "FREE", monthlyRent: 42000, visibility: "HIDDEN", description: "Сухой склад с воротами и пандусом. Скрыт с сайта до согласования условий с собственником." },
  ]
  for (const def of premiseDefs) {
    const { plannedVacateAt, ...rest } = def
    const data = { ...rest, buildingId: building.id, ...(plannedVacateAt ? { plannedVacateAt: day(plannedVacateAt) } : {}) }
    await prisma.premise.upsert({ where: { buildingId_number: { buildingId: building.id, number: def.number } }, update: {}, create: data })
  }
  const premises = await prisma.premise.findMany({ where: { buildingId: building.id }, select: { id: true, number: true } })
  const premiseId = (number) => premises.find((item) => item.number === number)?.id

  /* ───────── контрагенты, договоры, допсоглашения, документы ───────── */
  const cpDefs = [
    {
      key: "design-cp-1",
      name: "ООО «Демо-Ритейл»",
      fullName: "Общество с ограниченной ответственностью «Демо-Ритейл»",
      kind: "LEGAL",
      inn: "5408123401",
      kpp: "540801001",
      ogrn: "1125476012345",
      legalAddress: "630099, г. Новосибирск, ул. Демонстрационная, 1, офис 101",
      postalAddress: "630099, г. Новосибирск, а/я 14",
      phones: ["+7 (383) 200-10-01"],
      emails: ["office@demo-retail.test", "m.petrova@demo-retail.test"],
      comment: "Арендатор с 2024 года. Договор продлевается ежегодно.",
      contacts: [
        { key: "design-cp-1-c1", fullName: "Петрова Мария Игоревна", position: "Директор по развитию", phones: ["+7 (913) 000-11-22"], emails: ["m.petrova@demo-retail.test"] },
        { key: "design-cp-1-c2", fullName: "Громов Алексей Павлович", position: "Главный бухгалтер", phones: ["+7 (383) 200-10-02"], emails: ["buh@demo-retail.test"] },
      ],
      contract: { key: "design-lc-1", number: "ДА-101/2024", date: "2024-03-01", title: "Аренда помещения 101, Демо-бизнес-центр", startDate: "2024-03-01", endDate: "2026-12-31", status: "ACTIVE", monthlyAmount: "89500.00", signingStatus: "SIGNED", premises: [{ number: "101", area: 54.5, rate: "89500.00" }] },
      amendments: [
        { key: "design-la-1", number: "1", date: "2025-03-01", summary: "Продление срока действия договора на 2025 год, индексация ставки на 6 процентов.", newEndDate: "2025-12-31", newMonthlyAmount: "84400.00", signingStatus: "SIGNED" },
        { key: "design-la-2", number: "2", date: "2026-01-15", summary: "Продление срока действия договора на 2026 год, индексация ставки на 6 процентов.", newEndDate: "2026-12-31", newMonthlyAmount: "89500.00", signingStatus: "SIGNED" },
      ],
      documents: [
        { key: "design-ed-1", kind: "contract", number: "ДА-101/2024", date: "2024-03-01", title: "Договор аренды ДА-101/2024 (скан)", text: "Lease agreement DA-101/2024", level: "contract" },
        { key: "design-ed-2", kind: "amendment", number: "2", date: "2026-01-15", title: "Допсоглашение 2 к договору ДА-101/2024 (скан)", text: "Amendment 2", level: "contract" },
        { key: "design-ed-3", kind: "act", number: "17", date: "2026-10-31", title: "Акт сверки за октябрь 2026", text: "Reconciliation act October 2026", level: "counterparty" },
      ],
    },
    {
      key: "design-cp-2",
      name: "ИП Демонстрационный П. С.",
      fullName: "Индивидуальный предприниматель Демонстрационный Пётр Сергеевич",
      kind: "IP",
      inn: "540912345678",
      kpp: null,
      ogrn: "315547600012345",
      legalAddress: "630005, г. Новосибирск, ул. Образцовая, 12, кв. 40",
      postalAddress: "",
      phones: ["+7 (913) 555-01-02"],
      emails: ["demo-ip@demo.test"],
      comment: "",
      contacts: [{ key: "design-cp-2-c1", fullName: "Демонстрационный Пётр Сергеевич", position: "Предприниматель", phones: ["+7 (913) 555-01-02"], emails: ["demo-ip@demo.test"] }],
      contract: { key: "design-lc-2", number: "ДА-202/2025", date: "2025-06-01", title: "Аренда помещения 202, Демо-бизнес-центр", startDate: "2025-06-01", endDate: "2027-05-31", status: "ACTIVE", monthlyAmount: "132000.00", signingStatus: "SENT", premises: [{ number: "202", area: 120, rate: "132000.00" }] },
      amendments: [],
      documents: [{ key: "design-ed-4", kind: "contract", number: "ДА-202/2025", date: "2025-06-01", title: "Договор аренды ДА-202/2025 (скан)", text: "Lease agreement DA-202/2025", level: "contract" }],
    },
    {
      key: "design-cp-3",
      name: "ООО «Север-Логистика»",
      fullName: "Общество с ограниченной ответственностью «Север-Логистика»",
      kind: "LEGAL",
      inn: "5406987654",
      kpp: "540601001",
      ogrn: "1155476098765",
      legalAddress: "630030, г. Новосибирск, ул. Складская, 7",
      postalAddress: "",
      phones: ["+7 (383) 300-20-30"],
      emails: ["info@sever-log.test"],
      comment: "Договор расторгнут по соглашению сторон, контрагент в архиве.",
      isArchived: true,
      contacts: [],
      contract: { key: "design-lc-3", number: "ДА-404/2023", date: "2023-02-01", title: "Аренда склада 404", startDate: "2023-02-01", endDate: "2025-01-31", status: "TERMINATED", monthlyAmount: "42000.00", signingStatus: "SIGNED", terminationDate: "2025-01-31", premises: [{ number: "404", area: 210, rate: "42000.00" }] },
      amendments: [],
      documents: [],
    },
  ]

  const counterparties = {}
  for (const def of cpDefs) {
    const where = { externalSystem_externalId: { externalSystem: "ONE_C_BUH", externalId: def.key } }
    const cpData = {
      name: def.name, fullName: def.fullName, kind: def.kind, inn: def.inn, kpp: def.kpp, ogrn: def.ogrn,
      legalAddress: def.legalAddress, postalAddress: def.postalAddress, phones: def.phones, emails: def.emails,
      comment: def.comment, isArchived: Boolean(def.isArchived), externalSystem: "ONE_C_BUH", externalId: def.key,
    }
    const cp = await prisma.counterparty.upsert({ where, update: {}, create: cpData })
    counterparties[def.key] = cp.id

    for (const contact of def.contacts) {
      await prisma.counterpartyContact.upsert({
        where: { externalSystem_externalId: { externalSystem: "ONE_C_BUH", externalId: contact.key } },
        update: {},
        create: { counterpartyId: cp.id, fullName: contact.fullName, position: contact.position, phones: contact.phones, emails: contact.emails, externalSystem: "ONE_C_BUH", externalId: contact.key },
      })
    }

    const c = def.contract
    const contract = await prisma.leaseContract.upsert({
      where: { externalSystem_externalId: { externalSystem: "ONE_C_BUH", externalId: c.key } },
      update: {},
      create: {
        number: c.number, date: day(c.date), counterpartyId: cp.id, kind: "Аренда", title: c.title, startDate: day(c.startDate),
        endDate: day(c.endDate), terminationDate: c.terminationDate ? day(c.terminationDate) : null, status: c.status,
        monthlyAmount: c.monthlyAmount, signingStatus: c.signingStatus, externalSystem: "ONE_C_BUH", externalId: c.key,
      },
    })
    for (const item of c.premises) {
      const id = premiseId(item.number) ?? (await prisma.premise.findFirst({ where: { number: item.number }, select: { id: true } }))?.id
      if (!id) continue
      await prisma.leaseContractPremise.upsert({
        where: { leaseContractId_premiseId: { leaseContractId: contract.id, premiseId: id } },
        update: {},
        create: { leaseContractId: contract.id, premiseId: id, area: item.area, monthlyRate: item.rate, startDate: day(c.startDate), endDate: c.endDate ? day(c.endDate) : null },
      })
    }
    for (const item of def.amendments) {
      await prisma.leaseAmendment.upsert({
        where: { externalSystem_externalId: { externalSystem: "ONE_C_BUH", externalId: item.key } },
        update: {},
        create: {
          leaseContractId: contract.id, number: item.number, date: day(item.date), summary: item.summary, newEndDate: day(item.newEndDate),
          newMonthlyAmount: item.newMonthlyAmount, signingStatus: item.signingStatus, externalSystem: "ONE_C_BUH", externalId: item.key,
        },
      })
    }
    for (const doc of def.documents) {
      const bytes = pdfBytes(doc.text)
      const file = await storedDocument({ counterpartyId: cp.id, name: `${doc.key}.pdf`, bytes })
      await prisma.externalDocument.upsert({
        where: { externalSystem_externalId: { externalSystem: "ONE_C_BUH", externalId: doc.key } },
        update: {},
        create: {
          kind: doc.kind, number: doc.number, date: day(doc.date), title: doc.title, fileId: file.id, sha256: file.sha256,
          leaseContractId: doc.level === "contract" ? contract.id : null, counterpartyId: doc.level === "counterparty" ? cp.id : null,
          signingStatus: "SIGNED", externalSystem: "ONE_C_BUH", externalId: doc.key,
        },
      })
    }
  }

  /* ───────── переписка ───────── */
  const source = await prisma.mailSource.upsert({ where: { key: "design-exchange" }, update: {}, create: { key: "design-exchange", kind: "EXCHANGE_MAILBOX" } })
  void source
  const admin = await prisma.user.findUnique({ where: { email: "admin@demo.uketro.test" }, select: { id: true } })
  const request = await prisma.request.findFirst({ orderBy: { createdAt: "asc" }, select: { id: true } })

  const pdfPolicy = await mailBlob(pdfBytes("Draft amendment to lease DA-101/2024"), "application/pdf")
  const pdfReconcile = await mailBlob(pdfBytes("Reconciliation act October 2026"), "application/pdf")
  const pdfInvoice = await mailBlob(pdfBytes("Invoice for security services"), "application/pdf")
  const pdfAct = await mailBlob(pdfBytes("Signed reconciliation act"), "application/pdf")
  const png = await mailBlob(pngBytes(320, 200, [44, 74, 51]), "image/png")
  const fake = (name) => ({ sha256: sha(Buffer.from(name)), size: 245_760 })

  const OWN = "uketro.ru"
  const messages = [
    {
      key: "a1", messageId: "<design-a1@demo-retail.test>", subject: "Продление договора аренды, помещение 101", direction: "INBOUND",
      sentAt: "2026-11-12T10:15:00", from: ["Мария Петрова", "m.petrova@demo-retail.test"], to: [["Договорный отдел УК ЭТРО", `contracts@${OWN}`]], cc: [["Алексей Громов", "buh@demo-retail.test"]],
      text: "Добрый день!\n\nПросим подготовить допсоглашение о продлении договора ДА-101/2024 на 2027 год. Условия оставляем прежними, индексацию обсудим на встрече.\n\nПроект допсоглашения во вложении.\n\nС уважением,\nМария Петрова\nООО «Демо-Ритейл»",
      triage: "MATCHED", cp: "design-cp-1",
      attachments: [{ part: "1", name: "Проект допсоглашения.pdf", type: "application/pdf", ...pdfPolicy, state: "STORED", scan: "CLEAN" }],
    },
    {
      key: "a2", messageId: "<design-a2@uketro.ru>", inReplyTo: "<design-a1@demo-retail.test>", subject: "Продление договора аренды, помещение 101", direction: "OUTBOUND",
      sentAt: "2026-11-13T09:40:00", from: ["Ольга Контрактова", `contracts@${OWN}`], to: [["Мария Петрова", "m.petrova@demo-retail.test"]],
      text: "Мария, добрый день!\n\nПроект получили, передали юристам. Ответим до 18 ноября. Для подготовки допсоглашения пришлите, пожалуйста, актуальную схему размещения оборудования.\n\nС уважением,\nДоговорный отдел УК ЭТРО",
      triage: "MATCHED", cp: "design-cp-1", request: true,
      attachments: [{ part: "1", name: "Схема парковки для арендаторов.png", type: "image/png", ...png, state: "STORED", scan: "CLEAN" }],
    },
    {
      key: "a3", messageId: "<design-a3@demo-retail.test>", inReplyTo: "<design-a2@uketro.ru>", references: ["<design-a1@demo-retail.test>", "<design-a2@uketro.ru>"],
      subject: "Продление договора аренды, помещение 101", direction: "INBOUND", sentAt: "2026-11-17T16:20:00",
      from: ["Мария Петрова", "m.petrova@demo-retail.test"], to: [["Договорный отдел УК ЭТРО", `contracts@${OWN}`]],
      text: "Добрый день!\n\nНаправляем подписанный экземпляр допсоглашения. Просим вернуть копию. Пункт 2 изменён по итогам встречи. Реквизиты и фото витрины во вложениях.",
      html: `<p>Добрый день!</p><p>Направляем подписанный экземпляр допсоглашения. <b>Просим вернуть</b> копию.</p><script>document.title = "x"; alert("xss")</script><img src="https://tracker.example.test/pixel.gif" width="1" height="1" alt=""><p onclick="alert(1)">Пункт 2 изменён по итогам встречи.</p><p><a href="javascript:alert(1)">Открыть по ссылке</a> или <a href="https://demo-retail.test/docs">перейти на сайт арендатора</a>.</p><table><tr><th>Пункт</th><th>Было</th><th>Стало</th></tr><tr><td>Срок</td><td>до 31.12.2026</td><td>до 31.12.2027</td></tr></table>`,
      externalImagesBlocked: true, triage: "MATCHED", cp: "design-cp-1",
      attachments: [
        { part: "1", name: "Подписанное допсоглашение.pdf", type: "application/pdf", ...fake("a3-infected"), state: "QUARANTINED", scan: "INFECTED", reason: "INFECTED" },
        { part: "2", name: "Реквизиты и документы.zip", type: "application/zip", ...fake("a3-zip"), state: "REJECTED", scan: "NOT_SCANNED", reason: "ARCHIVE" },
        { part: "3", name: "Фото витрины.jpg", type: "image/jpeg", ...fake("a3-photo"), state: "AWAITING_UPLOAD", scan: "NOT_SCANNED" },
        { part: "4", name: "Акт сверки за октябрь.pdf", type: "application/pdf", ...pdfAct, state: "STORED", scan: "CLEAN" },
      ],
    },
    {
      key: "b1", messageId: "<design-b1@demo.test>", subject: "Акт сверки за октябрь 2026", direction: "INBOUND", sentAt: "2026-11-05T11:05:00",
      from: ["Пётр Демонстрационный", "demo-ip@demo.test"], to: [["Бухгалтерия УК ЭТРО", `buh@${OWN}`]],
      text: "Здравствуйте! Просим сверить расчёты за октябрь 2026 года. Наш акт сверки во вложении.",
      triage: "MATCHED", cp: "design-cp-2",
      attachments: [{ part: "1", name: "Акт сверки за октябрь 2026.pdf", type: "application/pdf", ...pdfReconcile, state: "STORED", scan: "CLEAN" }],
    },
    {
      key: "b2", messageId: "<design-b2@uketro.ru>", inReplyTo: "<design-b1@demo.test>", subject: "Акт сверки за октябрь 2026", direction: "OUTBOUND", sentAt: "2026-11-06T15:30:00",
      from: ["Бухгалтерия УК ЭТРО", `buh@${OWN}`], to: [["Пётр Демонстрационный", "demo-ip@demo.test"]],
      text: "Акт сверки подписан с нашей стороны, вторую копию отправим почтой. Расхождений нет.",
      triage: "MATCHED", cp: "design-cp-2", attachments: [],
    },
    {
      key: "c1", messageId: "<design-c1@uketro.ru>", subject: "Подготовка помещения 402 к сдаче", direction: "INTERNAL", sentAt: "2026-11-18T09:10:00",
      from: ["Начальник АХО", `ahu@${OWN}`], to: [["Договорный отдел УК ЭТРО", `contracts@${OWN}`]], cc: [["Администратор", `admin@${OWN}`]],
      text: "Арендатор помещения 402 освобождает помещение 1 декабря. Уборку и осмотр проведём 2 декабря, готовность подтвердим актом.",
      triage: "DISMISSED", attachments: [],
    },
    {
      key: "d1", messageId: "<design-d1@sever-log.test>", subject: "Счёт на оплату услуг охраны", direction: "INBOUND", sentAt: "2026-11-19T12:45:00",
      from: ["Андрей Волков", "a.volkov@sever-log.test"], to: [["Бухгалтерия УК ЭТРО", `buh@${OWN}`]],
      text: "Направляем счёт на оплату услуг охраны за ноябрь. Просим оплатить в течение пяти банковских дней.",
      triage: "AMBIGUOUS",
      attachments: [{ part: "1", name: "Счёт на оплату.pdf", type: "application/pdf", ...pdfInvoice, state: "STORED", scan: "CLEAN" }],
    },
    {
      key: "d2", messageId: "<design-d2@promsklad.test>", subject: "Коммерческое предложение по аренде склада", direction: "INBOUND", sentAt: "2026-11-20T08:30:00",
      from: ["Отдел продаж ПромСклад", "info@promsklad-nsk.test"], to: [["УК ЭТРО", `info@${OWN}`]],
      text: "Здравствуйте! Предлагаем рассмотреть аренду складских площадей от 500 кв. м в Новосибирске. Готовы выслать прайс.",
      triage: "UNMATCHED", attachments: [],
    },
  ]

  for (const msg of messages) {
    const dedupKey = `design:${msg.key}`
    const exists = await prisma.mailMessage.findUnique({ where: { dedupKey }, select: { id: true } })
    if (exists) continue
    const participants = [
      { role: "FROM", address: msg.from[1], name: msg.from[0], position: 0 },
      ...(msg.to ?? []).map(([name, address], index) => ({ role: "TO", address, name, position: index })),
      ...(msg.cc ?? []).map(([name, address], index) => ({ role: "CC", address, name, position: index })),
    ]
    const created = await prisma.mailMessage.create({
      data: {
        dedupKey, messageId: msg.messageId, inReplyTo: msg.inReplyTo ?? null, references: msg.references ?? (msg.inReplyTo ? [msg.inReplyTo] : []),
        sentAt: at(msg.sentAt), subject: msg.subject, fromAddress: msg.from[1], fromName: msg.from[0], direction: msg.direction, text: msg.text,
        htmlSanitized: msg.html ?? null, externalImagesBlocked: Boolean(msg.externalImagesBlocked), state: "COMPLETE",
        receivedAt: at(msg.sentAt), completedAt: at(msg.sentAt), triageStatus: msg.triage,
        participants: { create: participants },
        attachments: {
          create: msg.attachments.map((item) => ({
            partKey: item.part, fileName: item.name, declaredType: item.type, detectedType: item.state === "STORED" ? item.type : null,
            size: item.size, sha256: item.sha256, scanStatus: item.scan, state: item.state, reason: item.reason ?? null,
            scanEngine: item.scan === "NOT_SCANNED" ? null : "clamav", scannedAt: item.scan === "NOT_SCANNED" ? null : at(msg.sentAt),
          })),
        },
      },
      select: { id: true },
    })
    if (msg.cp) {
      await prisma.mailLink.create({ data: { messageId: created.id, counterpartyId: counterparties[msg.cp], method: "AUTO" } })
    }
    if (msg.request && request) {
      await prisma.mailLink.create({ data: { messageId: created.id, requestId: request.id, method: "MANUAL", createdById: admin?.id ?? null } })
    }
  }

  /* ───────── коннектор: свежий и просроченный heartbeat, ошибки ───────── */
  const now = Date.now()
  const heartbeats = [
    {
      connectorId: "etro-connector-01", version: "0.1.0", status: "OK", startedAt: new Date(now - 26 * 3_600_000), sentAt: new Date(now - 40_000),
      receivedAt: new Date(now - 40_000), lastSuccessAt: new Date(now - 2 * MINUTE),
      queuePending: 2, queueUncertain: 0, queueFailed: 0, queueQuarantined: 0,
      sources: [{ key: "exchange-main", kind: "EXCHANGE_MAILBOX", lastSyncAt: new Date(now - 90_000).toISOString(), lastErrorCode: null }],
    },
    {
      connectorId: "etro-connector-archive", version: "0.1.0", status: "DEGRADED", startedAt: new Date(now - 72 * 3_600_000), sentAt: new Date(now - 47 * MINUTE),
      receivedAt: new Date(now - 47 * MINUTE), lastSuccessAt: new Date(now - 3 * 3_600_000),
      queuePending: 14, queueUncertain: 1, queueFailed: 2, queueQuarantined: 1,
      sources: [
        { key: "archive-2025", kind: "ARCHIVE_IMPORT", lastSyncAt: new Date(now - 3 * 3_600_000).toISOString(), lastErrorCode: "SCAN_TIMEOUT" },
        { key: "journal-spool", kind: "JOURNAL_DIRECTORY", lastSyncAt: new Date(now - 50 * MINUTE).toISOString(), lastErrorCode: null },
      ],
    },
  ]
  for (const heartbeat of heartbeats) {
    await prisma.connectorHeartbeat.upsert({ where: { connectorId: heartbeat.connectorId }, update: heartbeat, create: heartbeat })
  }
  const errors = [
    { connectorId: "etro-connector-archive", key: "design:scan-timeout", stage: "SCAN", code: "SCAN_TIMEOUT", message: "Антивирус не ответил за 60 секунд, файл возвращён в очередь.", sourceKey: "archive-2025", itemKey: "item-0031", attempts: 4, occurredAt: new Date(now - 3 * 3_600_000), resolvedAt: null },
    { connectorId: "etro-connector-archive", key: "design:platform-rejected", stage: "SEND", code: "PLATFORM_REJECTED", message: "Платформа отклонила письмо: VALIDATION_ERROR.", sourceKey: "journal-spool", itemKey: "item-0107", attempts: 3, occurredAt: new Date(now - 5 * 3_600_000), resolvedAt: null },
    { connectorId: "etro-connector-01", key: "design:ews-throttle", stage: "FETCH", code: "EWS_THROTTLED", message: "Exchange ограничил частоту запросов, повтор через 5 минут.", sourceKey: "exchange-main", itemKey: null, attempts: 1, occurredAt: new Date(now - 26 * 3_600_000), resolvedAt: new Date(now - 25 * 3_600_000) },
  ]
  for (const error of errors) {
    await prisma.connectorError.upsert({ where: { connectorId_key: { connectorId: error.connectorId, key: error.key } }, update: {}, create: error })
  }

  console.log("seed-mail: готово (контрагенты 3, писем 8, очередь разбора 2, коннекторы 2, помещения 4)")
} finally {
  await prisma.$disconnect()
}

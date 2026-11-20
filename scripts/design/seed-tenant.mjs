#!/usr/bin/env node
// Design Harness, экран 3 (кабинет арендатора и платные работы): демо-данные для скриншотов.
// Только для временной базы с именем на _test/_ci/_dev/_e2e. Идемпотентен: заявки ищутся по теме.
//
//   $env:DATABASE_URL='postgresql://…/uk_etro_design_test?schema=public'
//   $env:DESIGN_BASE_URL='http://127.0.0.1:3010'   (необязательно: загрузка вложений через API)
//   node scripts/design/seed-tenant.mjs
//
// Заявки и платные работы создаются через Prisma. Вложения (фото, PDF, КП) нельзя создать без файлов
// в хранилище, поэтому они загружаются существующими API от имени арендатора и договорного отдела;
// если сервер недоступен, вложения пропускаются, остальные данные остаются.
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
  console.error(`Отказ: сид экрана 3 разрешён только для тестовой базы, получена «${database}».`)
  process.exit(1)
}

const prisma = new PrismaClient()
const HOUR = 3_600_000
const PASSWORD = process.env.DESIGN_PASSWORD || "Design-Local-Pass-12"
const BASE_URL = (process.env.DESIGN_BASE_URL || "http://127.0.0.1:3010").replace(/\/$/, "")

const at = (hoursAgo) => new Date(Date.now() - hoursAgo * HOUR)

try {
  const tenant = await prisma.user.findUniqueOrThrow({ where: { email: "tenant1@demo.uketro.test" } })
  const master = await prisma.user.findUniqueOrThrow({ where: { email: "master@demo.uketro.test" } })
  const officer = await prisma.user.findUniqueOrThrow({ where: { email: "contracts@demo.uketro.test" } })
  const premise =
    (await prisma.premise.findFirst({ where: { tenantId: tenant.id }, select: { id: true } })) ??
    (await prisma.premise.findFirstOrThrow({ select: { id: true } }))
  const department = await prisma.department.findFirst({ select: { id: true } })

  // [тема, статус, часы назад (создана), срок (часы от сейчас), приоритет, описание, события, оценка]
  const REQUESTS = [
    {
      key: "new",
      subject: "Не закрывается входная дверь в помещение",
      status: "NEW",
      created: 3,
      deadline: 45,
      priority: "HIGH",
      assigned: false,
      description:
        "Тема: Не закрывается входная дверь\nОписание проблемы: входная дверь в помещение не доходит до косяка, замок не защёлкивается. Дверь приходится придерживать, вечером помещение не закрыть.",
      events: [],
    },
    {
      key: "progress",
      subject: "Заменить розетки в переговорной",
      status: "IN_PROGRESS",
      created: 30,
      deadline: 18,
      priority: "MEDIUM",
      assigned: true,
      description:
        "Тема: Розетки в переговорной\nОписание проблемы: две розетки у окна греются и искрят при подключении проектора. Нужна проверка линии и замена розеток.",
      events: [
        { action: "assign", from: "NEW", to: "ASSIGNED", hours: 28, actor: "officer" },
        { action: "accept", from: "ASSIGNED", to: "ACCEPTED", hours: 26, actor: "master" },
        { action: "start", from: "ACCEPTED", to: "IN_PROGRESS", hours: 5, actor: "master" },
      ],
    },
    {
      key: "done",
      subject: "Прочистить засор в раковине санузла",
      status: "DONE",
      created: 96,
      deadline: -48,
      priority: "MEDIUM",
      assigned: true,
      completedHoursAgo: 24,
      description:
        "Тема: Засор в раковине\nОписание проблемы: вода в раковине санузла уходит очень медленно, появился запах.",
      events: [
        { action: "assign", from: "NEW", to: "ASSIGNED", hours: 94, actor: "officer" },
        { action: "accept", from: "ASSIGNED", to: "ACCEPTED", hours: 90, actor: "master" },
        { action: "start", from: "ACCEPTED", to: "IN_PROGRESS", hours: 28, actor: "master" },
        {
          action: "complete",
          from: "IN_PROGRESS",
          to: "DONE",
          hours: 24,
          actor: "master",
          payload: {
            comment: "Сифон прочищен тросом, прокладки заменены. Проверили слив, вода уходит свободно.",
            acceptance: "ACCEPTED",
            acceptedByName: "Администратор Демо-Ритейл",
            acceptedAt: at(24).toISOString(),
          },
        },
      ],
    },
    {
      key: "rated",
      subject: "Заменить лампы в коридоре",
      status: "DONE",
      created: 200,
      deadline: -150,
      priority: "LOW",
      assigned: true,
      completedHoursAgo: 150,
      description: "Тема: Лампы в коридоре\nОписание проблемы: в коридоре у входа не горят четыре лампы из десяти.",
      rating: 5,
      ratingComment: "Пришли в тот же день, всё заменили аккуратно.",
      events: [
        { action: "assign", from: "NEW", to: "ASSIGNED", hours: 198, actor: "officer" },
        { action: "accept", from: "ASSIGNED", to: "ACCEPTED", hours: 195, actor: "master" },
        { action: "start", from: "ACCEPTED", to: "IN_PROGRESS", hours: 152, actor: "master" },
        {
          action: "complete",
          from: "IN_PROGRESS",
          to: "DONE",
          hours: 150,
          actor: "master",
          payload: {
            comment: "Заменены четыре лампы, проверена работа выключателей.",
            acceptance: "ACCEPTED",
            acceptedByName: "Администратор Демо-Ритейл",
            acceptedAt: at(150).toISOString(),
          },
        },
      ],
    },
    // Платные работы: договорной отдел видит их в /admin/paid-works, мастер — только решение и условия.
    {
      key: "paid-pending",
      subject: "Установить дополнительную розетку 380 В у стеллажей",
      status: "ON_APPROVAL",
      paidWorkStatus: "PENDING",
      created: 20,
      deadline: 70,
      priority: "MEDIUM",
      assigned: true,
      description:
        "Тема: Дополнительная розетка\nОписание проблемы: нужна отдельная розетка 380 В у стеллажей для зарядки погрузчика.",
      events: [
        { action: "assign", from: "NEW", to: "ASSIGNED", hours: 19, actor: "officer" },
        { action: "accept", from: "ASSIGNED", to: "ACCEPTED", hours: 18, actor: "master" },
        {
          action: "submit_for_approval",
          from: "ACCEPTED",
          to: "ON_APPROVAL",
          hours: 6,
          actor: "master",
          payload: {
            comment:
              "Нужна новая линия от щитка до стеллажей, около 18 м кабеля ВВГнг 5x4, автомат на 25 А и розетка 380 В в монтажной коробке. Работы выходят за рамки обслуживания по договору, нужен коммерческий расчёт.",
          },
        },
      ],
      approval: {
        basis: "Договор аренды, раздел 5: работы по изменению электрической сети помещения выполняются за счёт арендатора.",
        conditions: "",
        events: [
          { type: "REQUIRED", hours: 5, comment: "Договор аренды, раздел 5: работы по изменению электрической сети помещения выполняются за счёт арендатора.", to: "PENDING", from: "NOT_REQUIRED" },
        ],
      },
    },
    {
      key: "paid-permitted",
      subject: "Перенести кондиционер в переговорную",
      status: "IN_PROGRESS",
      paidWorkStatus: "APPROVED_BEFORE_PAYMENT",
      created: 120,
      deadline: 30,
      priority: "MEDIUM",
      assigned: true,
      description:
        "Тема: Перенос кондиционера\nОписание проблемы: просим перенести внутренний блок кондиционера из торгового зала в переговорную.",
      events: [
        { action: "assign", from: "NEW", to: "ASSIGNED", hours: 118, actor: "officer" },
        { action: "accept", from: "ASSIGNED", to: "ACCEPTED", hours: 116, actor: "master" },
        {
          action: "submit_for_approval",
          from: "ACCEPTED",
          to: "ON_APPROVAL",
          hours: 100,
          actor: "master",
          payload: { comment: "Перенос внутреннего блока, трассы 6 м и дренажа. Нужна заправка фреоном и новый кронштейн." },
        },
        { action: "approve", from: "ON_APPROVAL", to: "ACCEPTED", hours: 70, actor: "officer" },
        { action: "start", from: "ACCEPTED", to: "IN_PROGRESS", hours: 40, actor: "master" },
      ],
      approval: {
        basis: "Договор аренды, раздел 5: изменение инженерных систем помещения выполняется за счёт арендатора.",
        conditions: "Работы выполняются после 19:00 и в выходные. Доступ в помещение согласовать с администратором арендатора за сутки.",
        amount: "48000.00",
        permitReason:
          "Арендатор действующий, оплата по счёту подтверждена письмом на срок до 5 банковских дней. Разрешено начальником договорного отдела.",
        decidedHours: 72,
        events: [
          { type: "REQUIRED", hours: 99, comment: "Договор аренды, раздел 5: изменение инженерных систем помещения выполняется за счёт арендатора.", from: "NOT_REQUIRED", to: "PENDING" },
          { type: "APPROVED", hours: 90, comment: "Согласован коммерческий расчёт.", from: "PENDING", to: "AWAITING_PAYMENT", metadata: { amount: "48000.00" } },
          { type: "TERMS_SET", hours: 89, comment: null, metadata: { amountFrom: "48000.00", amountTo: "48000.00" } },
          {
            type: "PERMITTED_BEFORE_PAYMENT",
            hours: 72,
            comment:
              "Арендатор действующий, оплата по счёту подтверждена письмом на срок до 5 банковских дней. Разрешено начальником договорного отдела.",
            from: "AWAITING_PAYMENT",
            to: "APPROVED_BEFORE_PAYMENT",
          },
        ],
      },
    },
  ]

  const ids = {}
  for (const item of REQUESTS) {
    const existing = await prisma.request.findFirst({ where: { subject: item.subject }, select: { id: true } })
    if (existing) {
      ids[item.key] = existing.id
      continue
    }
    const actors = { master: master.id, officer: officer.id }
    const created = await prisma.request.create({
      data: {
        subject: item.subject,
        description: item.description,
        type: "GENERAL",
        priority: item.priority,
        status: item.status,
        paidWorkStatus: item.paidWorkStatus ?? "NOT_REQUIRED",
        premiseId: premise.id,
        authorId: tenant.id,
        assignedToId: item.assigned ? master.id : null,
        departmentId: item.assigned ? (department?.id ?? null) : null,
        createdAt: at(item.created),
        slaDeadline: new Date(Date.now() + item.deadline * HOUR),
        completedAt: item.completedHoursAgo ? at(item.completedHoursAgo) : null,
        rating: item.rating ?? null,
        ratingComment: item.ratingComment ?? null,
        ratedAt: item.rating ? at((item.completedHoursAgo ?? 24) - 2) : null,
      },
      select: { id: true },
    })
    ids[item.key] = created.id
    for (const event of item.events) {
      await prisma.requestEvent.create({
        data: {
          requestId: created.id,
          actorId: actors[event.actor] ?? null,
          action: event.action,
          fromStatus: event.from,
          toStatus: event.to,
          payload: event.payload ?? undefined,
          createdAt: at(event.hours),
        },
      })
    }
    if (item.approval) {
      const approval = item.approval
      const row = await prisma.paidWorkApproval.create({
        data: {
          requestId: created.id,
          basis: approval.basis,
          conditions: approval.conditions,
          amount: approval.amount ?? null,
          permitReason: approval.permitReason ?? null,
          requiredById: officer.id,
          decidedById: approval.decidedHours ? officer.id : null,
          decidedAt: approval.decidedHours ? at(approval.decidedHours) : null,
        },
        select: { id: true },
      })
      for (const event of approval.events) {
        await prisma.paidWorkEvent.create({
          data: {
            approvalId: row.id,
            type: event.type,
            actorId: officer.id,
            fromStatus: event.from ?? null,
            toStatus: event.to ?? null,
            comment: event.comment ?? null,
            metadata: event.metadata ?? undefined,
            createdAt: at(event.hours),
          },
        })
      }
    }
  }

  const phones = { "tenant1@demo.uketro.test": "+7 913 555-01-31" }
  for (const [email, phone] of Object.entries(phones)) await prisma.user.updateMany({ where: { email }, data: { phone } })
  console.log(`Заявки и платные работы добавлены в «${database}»: ${Object.keys(ids).length} шт.`)

  // ---- Вложения: через существующие API, иначе файлов в хранилище не будет ----
  const crc = (() => {
    const table = Array.from({ length: 256 }, (_, n) => {
      let c = n
      for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
      return c >>> 0
    })
    return (buffer) => {
      let c = 0xffffffff
      for (const byte of buffer) c = table[(c ^ byte) & 0xff] ^ (c >>> 8)
      return (c ^ 0xffffffff) >>> 0
    }
  })()
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type, "ascii"), data])
    const length = Buffer.alloc(4)
    length.writeUInt32BE(data.length)
    const sum = Buffer.alloc(4)
    sum.writeUInt32BE(crc(body))
    return Buffer.concat([length, body, sum])
  }
  // Простая «фотография»: стена, светлый косяк и тёмная щель двери; цвета без жёлтого.
  const png = (width, height, shade) => {
    const raw = Buffer.alloc((width * 3 + 1) * height)
    for (let y = 0; y < height; y += 1) {
      const row = y * (width * 3 + 1)
      for (let x = 0; x < width; x += 1) {
        const door = x > width * 0.28 && x < width * 0.72
        const gap = x > width * 0.68 && x < width * 0.7
        const base = gap ? 28 : door ? 150 - shade : 205 - Math.round((y / height) * 38)
        const offset = row + 1 + x * 3
        raw[offset] = Math.max(base - 14, 0)
        raw[offset + 1] = base
        raw[offset + 2] = Math.max(base - 22, 0)
      }
    }
    const header = Buffer.alloc(13)
    header.writeUInt32BE(width, 0)
    header.writeUInt32BE(height, 4)
    header[8] = 8
    header[9] = 2
    return Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      chunk("IHDR", header),
      chunk("IDAT", deflateSync(raw)),
      chunk("IEND", Buffer.alloc(0)),
    ])
  }
  const pdf = (title, lines) => {
    const content = [
      "BT /F1 18 Tf 56 780 Td (" + title + ") Tj ET",
      ...lines.map((line, index) => `BT /F1 12 Tf 56 ${740 - index * 22} Td (${line}) Tj ET`),
    ].join("\n")
    const objects = [
      "<< /Type /Catalog /Pages 2 0 R >>",
      "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
      "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
      "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
      `<< /Length ${Buffer.byteLength(content)} >>\nstream\n${content}\nendstream`,
    ]
    let out = "%PDF-1.4\n"
    const offsets = []
    objects.forEach((body, index) => {
      offsets.push(Buffer.byteLength(out))
      out += `${index + 1} 0 obj\n${body}\nendobj\n`
    })
    const xref = Buffer.byteLength(out)
    out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
    out += offsets.map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`).join("")
    out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
    return Buffer.from(out, "latin1")
  }

  const login = async (email) => {
    const response = await fetch(`${BASE_URL}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: BASE_URL },
      body: JSON.stringify({ email, password: PASSWORD }),
    })
    if (!response.ok) throw new Error(`вход ${email}: HTTP ${response.status}`)
    return response.headers.getSetCookie().map((cookie) => cookie.split(";")[0]).join("; ")
  }
  const upload = async (url, cookie, fields, file) => {
    const form = new FormData()
    for (const [key, value] of Object.entries(fields)) form.set(key, value)
    form.set("file", new Blob([file.bytes], { type: file.type }), file.name)
    const response = await fetch(`${BASE_URL}${url}`, { method: "POST", headers: { Cookie: cookie, Origin: BASE_URL }, body: form })
    if (!response.ok) throw new Error(`${url}: HTTP ${response.status} ${(await response.text()).slice(0, 200)}`)
  }

  try {
    const tenantCookie = await login("tenant1@demo.uketro.test")
    const officerCookie = await login("contracts@demo.uketro.test")
    const attachTo = async (key, files) => {
      if ((await prisma.requestAttachment.count({ where: { requestId: ids[key] } })) > 0) return
      for (const file of files) await upload(`/api/requests/${ids[key]}/attachments`, tenantCookie, {}, file)
    }
    await attachTo("new", [
      { name: "dver-obshchiy-vid.png", type: "image/png", bytes: png(480, 360, 0) },
      { name: "zamok-krupno.png", type: "image/png", bytes: png(480, 360, 40) },
      {
        name: "akt-osmotra-dveri.pdf",
        type: "application/pdf",
        bytes: pdf("Akt osmotra vkhodnoy dveri", ["Pomeshchenie 101, Novosibirsk, Planetnaya st. 30/1", "Dver ne dokhodit do kosyaka, zamok ne zashchelkivaetsya."]),
      },
    ])
    await attachTo("done", [{ name: "sifon-do-remonta.png", type: "image/png", bytes: png(480, 360, 20) }])

    const addDocuments = async (key, documents) => {
      const approval = await prisma.paidWorkApproval.findUnique({
        where: { requestId: ids[key] },
        select: { id: true, _count: { select: { documents: true } } },
      })
      if (!approval || approval._count.documents > 0) return
      for (const document of documents) {
        await upload(`/api/paid-works/${ids[key]}/documents`, officerCookie, { kind: document.kind }, document.file)
      }
    }
    await addDocuments("paid-permitted", [
      {
        kind: "PROPOSAL",
        file: {
          name: "kp-perenos-kondicionera.pdf",
          type: "application/pdf",
          bytes: pdf("Kommercheskoe predlozhenie", ["Perenos vnutrennego bloka kondicionera, trassa 6 m", "Itogo: 48 000 rub.", "Srok vypolneniya: 3 rabochikh dnya"]),
        },
      },
      {
        kind: "INVOICE",
        file: {
          name: "schet-perenos-kondicionera.pdf",
          type: "application/pdf",
          bytes: pdf("Schet na oplatu", ["Poluchatel: UK ETRO", "Naznachenie: perenos kondicionera", "Summa: 48 000 rub."]),
        },
      },
    ])
    console.log("Вложения загружены через API (фото, PDF заявки, КП и счёт платных работ).")
  } catch (error) {
    console.warn(`Вложения пропущены: ${error instanceof Error ? error.message : error}`)
  }

  console.log("Идентификаторы:", JSON.stringify(ids))
} finally {
  await prisma.$disconnect()
}

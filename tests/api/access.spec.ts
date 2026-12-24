import { SAME_ORIGIN, expectJsonError } from "../fixtures/auth"
import { ACCOUNTS, E2E_PASSWORD, IDS, TEXT } from "../fixtures/data"
import { isFeatureOn } from "../fixtures/env"
import { expect, test } from "../fixtures/test"

/**
 * Тесты прав прямыми запросами (сценарий 12 ТЗ 5.1, пункты 2.3–2.4; контракт платформы, раздел 4).
 * Запрос идёт мимо интерфейса: проверяется сервер, а не скрытая кнопка. Отказ не должен
 * раскрывать чужие данные; по контракту Этапа 2 невидимый объект отдаёт 404, видимый без права — 403.
 */

const JSON_HEADERS = { ...SAME_ORIGIN, "Content-Type": "application/json" }
const DENIED = [403, 404]

test.describe("аноним", () => {
  test("закрытые API отвечают 401 без данных", async ({ apiAs }) => {
    const anonymous = await apiAs(null)
    for (const path of ["/api/requests", "/api/users/me", "/api/tenant-documents", "/api/leads", "/api/admin/overview", "/api/users"]) {
      const response = await anonymous.get(path)
      const body = await expectJsonError(response, [401])
      expect(body.error, path).toBe("UNAUTHORIZED")
    }
    const create = await anonymous.post("/api/requests", { headers: JSON_HEADERS, data: { subject: "x" } })
    await expectJsonError(create, [401])
  })

  test("закрытые и устаревшие маршруты не существуют (404)", async ({ apiAs }) => {
    const admin = await apiAs("admin")
    for (const path of [
      "/api/uploads/e2e-alfa-photo.png",
      "/api/premises",
      "/api/buildings",
      "/api/contracts",
      "/api/auth/register",
      "/api/documents/upload",
    ]) {
      const response = await admin.get(path)
      expect(response.status(), path).toBe(404)
    }
    const webhook = await admin.post("/api/webhooks/sbis", { headers: JSON_HEADERS, data: {} })
    expect(webhook.status()).toBe(404)
  })
})

test.describe("защита от межсайтовых запросов", () => {
  test("мутации без своего Origin отклоняются", async ({ apiAs }) => {
    const anonymous = await apiAs(null)
    const login = await anonymous.post("/api/auth/login", {
      headers: { Origin: "https://evil.example", "Content-Type": "application/json" },
      data: { email: ACCOUNTS.tenantA.email, password: E2E_PASSWORD },
    })
    expect((await expectJsonError(login, [403])).error).toBe("ORIGIN_DENIED")

    const tenant = await apiAs("tenantA")
    const data = { premiseId: IDS.premiseTenantA, type: "GENERAL", priority: "LOW", subject: "E2E: межсайтовый", description: "x" }
    const foreignOrigins: Array<Record<string, string>> = [{ Origin: "https://evil.example" }, {}]
    for (const headers of foreignOrigins) {
      const response = await tenant.post("/api/requests", { headers: { ...headers, "Content-Type": "application/json" }, data })
      expect((await expectJsonError(response, [403])).error).toBe("ORIGIN_DENIED")
    }
  })
})

test.describe("арендатор не видит чужое", () => {
  test("список заявок содержит только свои, без плановых задач УК", async ({ apiAs }) => {
    const response = await (await apiAs("tenantA")).get("/api/requests")
    expect(response.status()).toBe(200)
    const { requests } = (await response.json()) as { requests: Array<{ id: string }> }
    const ids = requests.map((request) => request.id)
    expect(ids).toEqual(expect.arrayContaining([IDS.requestA, IDS.requestADone]))
    expect(ids).not.toContain(IDS.requestB)
    expect(ids).not.toContain(IDS.requestPlanned)
  })

  test("чужая заявка, её фото и комментарии недоступны", async ({ apiAs, db }) => {
    const tenant = await apiAs("tenantA")
    for (const id of [IDS.requestB, IDS.requestPlanned]) {
      const response = await tenant.get(`/api/requests/${id}`)
      await expectJsonError(response, [404])
      expect(await response.text()).not.toContain(id === IDS.requestB ? TEXT.requestB : TEXT.requestPlanned)
    }

    const photo = await tenant.get(`/api/requests/${IDS.requestB}/attachments/${IDS.attachmentB}`)
    expect(DENIED).toContain(photo.status())
    expect(photo.headers()["content-type"] ?? "").not.toContain("image/")

    const comment = "E2E: чужой комментарий"
    const posted = await tenant.post(`/api/requests/${IDS.requestB}/comments`, { headers: JSON_HEADERS, data: { comment } })
    expect(DENIED).toContain(posted.status())
    expect(await db.requestComment.count({ where: { requestId: IDS.requestB, comment } })).toBe(0)
  })

  test("заявку на чужое помещение создать нельзя", async ({ apiAs, db }) => {
    const subject = "E2E: заявка на чужое помещение"
    const response = await (await apiAs("tenantA")).post("/api/requests", {
      headers: JSON_HEADERS,
      data: { premiseId: IDS.premiseTenantB, type: "GENERAL", priority: "LOW", subject, description: "x" },
    })
    expect(DENIED).toContain(response.status())
    expect(await db.request.count({ where: { subject } })).toBe(0)
  })

  test("статус заявки арендатор не меняет", async ({ apiAs, db }) => {
    const tenant = await apiAs("tenantA")
    for (const path of [`/api/requests/${IDS.requestA}/status`, `/api/requests/${IDS.requestA}`]) {
      const response = await tenant.patch(path, { headers: JSON_HEADERS, data: { status: "done" } })
      await expectJsonError(response, [403])
    }
    expect((await db.request.findUniqueOrThrow({ where: { id: IDS.requestA } })).status).toBe("NEW")
  })

  test("документы: свои скачиваются, чужие нет", async ({ apiAs }) => {
    const tenant = await apiAs("tenantA")
    const list = await tenant.get("/api/tenant-documents")
    expect(list.status()).toBe(200)
    const { documents } = (await list.json()) as { documents: Array<{ id: string }> }
    expect(documents.map((document) => document.id)).toEqual([IDS.tenantDocA])

    const own = await tenant.get(`/api/tenant-documents/${IDS.tenantDocA}/download`)
    expect(own.status()).toBe(200)
    expect(own.headers()["content-type"]).toContain("application/pdf")

    const foreign = await tenant.get(`/api/tenant-documents/${IDS.tenantDocB}/download`)
    expect(DENIED).toContain(foreign.status())
    expect((await foreign.body()).subarray(0, 5).toString("latin1")).not.toBe("%PDF-")
  })

  test("оценка без действующего токена не принимается", async ({ apiAs, db }) => {
    const rate = async (account: "tenantA" | null) =>
      (await apiAs(account)).post(`/api/requests/${IDS.requestADone}/rating`, {
        headers: JSON_HEADERS,
        data: { token: "e2e-forged-token", rating: 1, comment: "подделка" },
      })
    await expectJsonError(await rate("tenantA"), [400])
    // Без сессии тоже 400: ссылка из письма работает без входа, проверяется только токен.
    await expectJsonError(await rate(null), [400])
    expect((await db.request.findUniqueOrThrow({ where: { id: IDS.requestADone } })).rating).toBeNull()
  })
})

test.describe("разделы администратора закрыты для других ролей", () => {
  const cases = [
    { account: "tenantA", method: "get", path: "/api/users" },
    { account: "tenantA", method: "get", path: "/api/admin/overview" },
    { account: "tenantA", method: "get", path: "/api/admin/contracts" },
    { account: "tenantA", method: "get", path: "/api/leads" },
    { account: "tenantA", method: "patch", path: `/api/leads/${IDS.lead}` },
    { account: "employee", method: "get", path: "/api/users" },
    { account: "employee", method: "get", path: "/api/admin/reports" },
    { account: "employee", method: "get", path: "/api/admin/properties" },
    { account: "employee", method: "post", path: "/api/request-templates" },
    { account: "employee", method: "get", path: "/api/tenant-documents" },
    // Руководитель подразделения: без управления учётными записями, объектов и документов.
    { account: "deptHead", method: "get", path: "/api/users" },
    { account: "deptHead", method: "get", path: "/api/admin/reports" },
    { account: "deptHead", method: "get", path: "/api/admin/properties" },
    { account: "deptHead", method: "get", path: "/api/admin/contracts" },
    { account: "deptHead", method: "post", path: "/api/request-templates" },
    { account: "deptHead", method: "get", path: "/api/tenant-documents" },
    // Договорной отдел: «Объекты» и «Документы» открыты, но учётные записи, отчёты, шаблоны и DELETE документов — только ADMIN.
    { account: "contractOfficer", method: "get", path: "/api/users" },
    { account: "contractOfficer", method: "get", path: "/api/admin/reports" },
    { account: "contractOfficer", method: "post", path: "/api/request-templates" },
    { account: "contractOfficer", method: "delete", path: `/api/tenant-documents/${IDS.tenantDocA}` },
  ] as const

  for (const { account, method, path } of cases) {
    test(`${account}: ${method.toUpperCase()} ${path} → 404`, async ({ apiAs }) => {
      const client = await apiAs(account)
      const response = await client[method](
        path,
        method === "get" ? undefined : method === "delete" ? { headers: SAME_ORIGIN } : { headers: JSON_HEADERS, data: {} },
      )
      const body = await expectJsonError(response, [404])
      expect(body.error).toBe("FEATURE_DISABLED")
    })
  }

  test("договорному отделу открыты «Объекты» и «Документы», но удаление документа запрещено", async ({ apiAs }) => {
    const officer = await apiAs("contractOfficer")
    for (const path of [
      "/api/admin/properties",
      "/api/admin/contracts",
      "/api/tenant-documents",
      `/api/tenant-documents/${IDS.tenantDocA}/download`,
    ]) {
      expect((await officer.get(path)).status(), path).toBe(200)
    }
    const del = await officer.delete(`/api/tenant-documents/${IDS.tenantDocA}`, { headers: SAME_ORIGIN })
    expect(DENIED).toContain(del.status())
  })

  test("администратору те же API доступны", async ({ apiAs }) => {
    const admin = await apiAs("admin")
    for (const path of ["/api/users", "/api/admin/overview", "/api/admin/contracts", "/api/leads", "/api/admin/reports"]) {
      expect((await admin.get(path)).status(), path).toBe(200)
    }
  })
})

test.describe("вход", () => {
  for (const account of ["tenantBlocked", "landlord", "lead"] as const) {
    test(`${ACCOUNTS[account].role}${ACCOUNTS[account].isActive ? "" : " (заблокирован)"} не получает сессию`, async ({ apiAs }) => {
      const response = await (await apiAs(null)).post("/api/auth/login", {
        headers: JSON_HEADERS,
        data: { email: ACCOUNTS[account].email, password: E2E_PASSWORD },
      })
      expect((await expectJsonError(response, [401])).error).toBe("Неверная электронная почта или пароль.")
      expect(response.headers()["set-cookie"] ?? "").not.toContain("uketro_session=")
    })
  }

  test("перебор пароля упирается в лимит: 5 попыток за 15 минут", async ({ apiAs }) => {
    const client = await apiAs(null, { "X-Real-IP": "198.51.100.15" })
    const attempt = () =>
      client.post("/api/auth/login", { headers: JSON_HEADERS, data: { email: "bruteforce@uketro.test", password: "wrong-password" } })
    for (let index = 1; index <= 5; index += 1) {
      expect((await attempt()).status(), `попытка ${index}`).toBe(401)
    }
    const blocked = await attempt()
    expect((await expectJsonError(blocked, [429])).error).toBe("RATE_LIMITED")
    expect(Number(blocked.headers()["retry-after"])).toBeGreaterThan(0)
  })
})

test.describe("обратная связь", () => {
  test("с одного адреса принимается 5 сообщений за 15 минут, шестое — 429", async ({ apiAs }) => {
    const client = await apiAs(null, { "X-Real-IP": "198.51.100.25" })
    const send = (index: number) =>
      client.post("/api/feedback", {
        headers: JSON_HEADERS,
        data: { name: "E2E Гость", email: "guest@uketro.test", message: `E2E: сообщение ${index}`, consent: true },
      })
    for (let index = 1; index <= 5; index += 1) {
      expect((await send(index)).status(), `сообщение ${index}`).toBe(201)
    }
    expect((await send(6)).status()).toBe(429)
  })
})

test.describe("Этап 2: права по контракту платформы", () => {
  test("DEPT_HEAD и CONTRACT_OFFICER входят как персонал (ТЗ 2.3)", async ({ apiAs }) => {
    for (const account of ["deptHead", "contractOfficer"] as const) {
      const client = await apiAs(account)
      const me = await client.get("/api/users/me")
      expect(me.status(), account).toBe(200)
      expect(JSON.stringify(await me.json()), account).toContain(ACCOUNTS[account].role)
      expect((await client.get("/api/admin/overview")).status(), account).toBe(200)
    }
  })

  test("договорной отдел и руководитель не видят заявки чужого подразделения (ТЗ 2.3–2.4)", async ({ apiAs }) => {
    // Сужение прав по подразделению (lib/access/requests.ts, PR #10) действует для этих ролей при любых флагах.
    // requestA — подразделение «Альфа» (руководитель deptHead), requestB — «Бета» (contractOfficer).
    const officer = await apiAs("contractOfficer")
    await expectJsonError(await officer.get(`/api/requests/${IDS.requestA}`), [404])
    await expectJsonError(await officer.get(`/api/requests/${IDS.requestA}/attachments/${IDS.attachmentA}`), [404])
    expect((await officer.get(`/api/requests/${IDS.requestB}`)).status()).toBe(200)

    const head = await apiAs("deptHead")
    // requestB — подразделение «Бета», но назначена мастеру из «Альфа»: руководитель «Альфа» видит заявки своих сотрудников.
    expect((await head.get(`/api/requests/${IDS.requestB}`)).status()).toBe(200)
    expect((await head.get(`/api/requests/${IDS.requestA}`)).status()).toBe(200)
  })

  test("мастер видит назначенные ему заявки, с подразделениями — только их (ТЗ 2.3)", async ({ apiAs }) => {
    const employee = await apiAs("employee")
    const visibleIds = async () => {
      const { requests } = (await (await employee.get("/api/requests")).json()) as { requests: Array<{ id: string }> }
      return requests.map((request) => request.id)
    }
    // requestB назначена мастеру: видна при любых флагах. requestA — новая, без исполнителя.
    expect(await visibleIds()).toContain(IDS.requestB)
    if (isFeatureOn("DEPARTMENTS")) {
      await expectJsonError(await employee.get(`/api/requests/${IDS.requestA}`), [404])
      expect(await visibleIds()).not.toContain(IDS.requestA)
    } else {
      // Линия Этапа 1: пока флаг подразделений выключен, мастер видит все заявки, как раньше (docs/DEPLOY.md).
      expect((await employee.get(`/api/requests/${IDS.requestA}`)).status()).toBe(200)
      expect(await visibleIds()).toContain(IDS.requestA)
    }
  })

  test("невидимый объект отдаёт 404, а не 403: фото чужой заявки (контракт платформы, раздел 4)", async ({ apiAs }) => {
    const tenant = await apiAs("tenantA")
    await expectJsonError(await tenant.get(`/api/requests/${IDS.requestB}/attachments/${IDS.attachmentB}`), [404])
  })

  test("невидимый объект отдаёт 404, а не 403: документ чужого арендатора", async ({ apiAs }) => {
    const tenant = await apiAs("tenantA")
    await expectJsonError(await tenant.get(`/api/tenant-documents/${IDS.tenantDocB}/download`), [404])
  })

  test("мастер не выполняет действий над чужим заданием (404)", async ({ apiAs }) => {
    // requestA не назначена мастеру: обработчик кабинета отвечает 404, не раскрывая заявку (lib/employee/actions-route.ts).
    const employee = await apiAs("employee")
    const response = await employee.post(`/api/employee/tasks/${IDS.requestA}/actions`, {
      headers: JSON_HEADERS,
      data: { action: "accept", idempotencyKey: "e2e-foreign-task-accept" },
    })
    await expectJsonError(response, [404])
  })

  test("тарифы, начисления и управление приборами закрыты мастеру; чтение активных приборов открыто (ТЗ 3.4.3, 3.5.4)", async ({ apiAs }) => {
    // Денежные данные модуля приборов — BILLING_VIEW_ROLES (lib/billing/access.ts): ADMIN, DEPT_HEAD, CONTRACT_OFFICER.
    for (const account of ["employee", "tenantA"] as const) {
      const client = await apiAs(account)
      for (const path of ["/api/tariffs", "/api/charges", "/api/meters/export?period=2026-10", "/api/meters/readings"]) {
        expect.soft((await client.get(path)).status(), `${account}: ${path}`).toBe(404)
      }
    }
    // Мастеру запрещены создание/редактирование приборов, подтверждение показаний и финансовые разделы.
    const employee = await apiAs("employee")
    expect.soft((await employee.get("/admin/tariffs")).status(), "employee: /admin/tariffs").toBe(404)
    expect.soft((await employee.get("/admin/charges")).status(), "employee: /admin/charges").toBe(404)
    expect.soft((await employee.post("/api/meters", { headers: JSON_HEADERS, data: {} })).status(), "employee: POST /api/meters").toBe(404)
    expect.soft((await employee.patch("/api/meters/e2e-missing", { headers: JSON_HEADERS, data: {} })).status(), "employee: PATCH /api/meters/:id").toBe(404)
    expect.soft(
      DENIED.includes((await employee.patch("/api/meters/e2e-missing/readings/r1", { headers: JSON_HEADERS, data: { action: "CONFIRM" } })).status()),
      "employee: CONFIRM reading denied",
    ).toBe(true)

    // С выключенным модулем приборов (флаги production) всем 404 — это проверяет flags.spec.ts.
    if (!isFeatureOn("METERS")) return
    expect.soft((await employee.get("/api/meters")).status(), "employee: GET /api/meters").toBe(200)
    expect.soft((await employee.get("/api/meters/options")).status(), "employee: GET /api/meters/options").toBe(200)
    for (const account of ["admin", "deptHead", "contractOfficer"] as const) {
      const client = await apiAs(account)
      for (const path of ["/api/tariffs", "/api/charges"]) {
        expect.soft((await client.get(path)).status(), `${account}: ${path}`).toBe(200)
      }
    }
  })

  test("обращения с сайта не видит арендатор", async ({ apiAs }) => {
    const tenant = await apiAs("tenantA")
    await expectJsonError(await tenant.get("/api/inquiries"), [404])
  })
})

test.describe("Сценарий 12: переписка, реестр 1С, настройки и сводка (аудит 3.7)", () => {
  test("мастер и арендатор не получают письма, вложения, реестр 1С, настройки и сводку по УК", async ({ apiAs }) => {
    const paths = [
      "/api/mail/messages",
      "/api/mail/messages/e2e-any-message",
      "/api/mail/messages/e2e-any-message/attachments/e2e-any-attachment",
      "/api/counterparties",
      "/api/counterparties/e2e-any-counterparty",
      "/api/admin/settings",
      "/api/admin/settings/notifications.deadlines",
      "/api/admin/overview",
    ]
    for (const account of ["employee", "tenantA"] as const) {
      const client = await apiAs(account)
      for (const path of paths) {
        expect.soft((await client.get(path)).status(), `${account}: ${path}`).toBe(404)
      }
      const link = await client.post("/api/mail/messages/e2e-any-message/links", { headers: JSON_HEADERS, data: { counterpartyId: "x" } })
      expect.soft(link.status(), `${account}: link`).toBe(404)
      const settings = await client.patch("/api/admin/settings/notifications.deadlines", { headers: JSON_HEADERS, data: { unacceptedMinutes: 5 } })
      expect.soft(settings.status(), `${account}: settings`).toBe(404)
    }
  })

  test("входящие заявки с контактами заявителей закрыты мастеру и руководителю подразделения (152-ФЗ), открыты договорному отделу", async ({ apiAs }) => {
    for (const account of ["employee", "deptHead"] as const) {
      const client = await apiAs(account)
      for (const path of ["/api/leads", "/api/leads?format=csv"]) {
        const response = await client.get(path)
        // Закрыт прокси (404) либо модуль выключен флагом: контакты заявителей не отдаются ни в каком случае.
        expect([403, 404], `${account}: ${path}`).toContain(response.status())
      }
    }
    const officer = await apiAs("contractOfficer")
    const response = await officer.get("/api/leads")
    if (response.status() === 404) return // модуль заявок выключен флагом
    expect(response.status()).toBe(200)
  })
  test("администратор читает и меняет протокол настройки", async ({ apiAs }) => {
    const admin = await apiAs("admin")
    const list = await admin.get("/api/admin/settings")
    expect(list.status()).toBe(200)
    const keys = ((await list.json()) as { items: { key: string }[] }).items.map((item) => item.key)
    expect(keys).toEqual([
      "notifications.deadlines",
      "requests.recurrence",
      "billing.rules",
      "mail.mailbox_tags",
      "mail.domain_autolink_rules",
    ])
    const bad = await admin.patch("/api/admin/settings/notifications.deadlines", { headers: JSON_HEADERS, data: { workHours: "17:00-08:00" } })
    expect(bad.status()).toBe(400)
  })
})

test.describe("служебные проверки", () => {
  for (const probe of ["live", "ready"] as const) {
    test(`health ${probe} отвечает 200`, async ({ apiAs }) => {
      const response = await (await apiAs(null)).get(`/api/health/${probe}`)
      expect(response.status()).toBe(200)
      expect(await response.json()).toEqual(expect.objectContaining({ ok: true }))
    })
  }
})

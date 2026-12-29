import test from "node:test"
import assert from "node:assert/strict"
import { createRequestAttachmentHandlers, getRequestAttachmentUrl } from "@/lib/request-attachments"
import { serializeRequest } from "@/lib/request-serializers"
import { getStage1Surface } from "@/lib/stage1-surface"
import { GET as uploadsGet } from "@/app/api/uploads/[filename]/route"

test("getRequestAttachmentUrl constructs expected path", () => {
  assert.equal(
    getRequestAttachmentUrl("req-42", "att-99"),
    "/api/requests/req-42/attachments/att-99"
  )
})

test("serializeRequest maps attachment fileUrl to scoped helpdesk attachment route", () => {
  const req = {
    id: "req-1",
    authorId: "user-1",
    premiseId: "prem-1",
    type: "GENERAL",
    priority: "MEDIUM" as const,
    status: "NEW" as const,
    subject: "Test Request",
    description: "Description",
    desiredDate: null,
    rating: null,
    review: null,
    isPlanned: false,
    recurrence: "NONE" as const,
    recurrenceSourceId: null,
    recurrenceAnchorDay: null,
    recurrenceNominalAt: null,
    resolutionNote: null,
    contractId: null,
    departmentId: null,
    workTypeId: null,
    assignedToId: null,
    createdAt: new Date("2026-09-01T10:00:00.000Z"),
    updatedAt: new Date("2026-09-01T10:00:00.000Z"),
    slaDeadline: new Date("2026-09-02T10:00:00.000Z"),
    completedAt: null,
    ratingComment: null,
    ratedAt: null,
    ratingTokenHash: null,
    ratingTokenExpiresAt: null,
    ratingTokenUsedAt: null,
    externalAddress: "",
    externalAddressNote: "",
    inquiryId: null,
    paidWorkStatus: "NOT_REQUIRED" as const,
    attachments: [
      {
        id: "att-1",
        requestId: "req-1",
        fileUrl: "/api/uploads/photo-1.jpg",
        fileName: "photo-1.jpg",
        createdAt: new Date("2026-09-01T10:00:00.000Z"),
      },
    ],
  }

  const serialized = serializeRequest(req)
  assert.equal(serialized.attachments.length, 1)
  assert.equal(serialized.attachments[0].id, "att-1")
  assert.equal(serialized.attachments[0].fileUrl, "/api/requests/req-1/attachments/att-1")
  assert.equal(serialized.attachments[0].fileName, "photo-1.jpg")
})

test("tenant owner receives 200 and image bytes when HELPDESK=true and DOCUMENTS=false", async () => {
  const imageBytes = Buffer.from("fake-jpeg-bytes")
  const handlers = createRequestAttachmentHandlers({
    env: { UKETRO_FEATURE_HELPDESK: "true", UKETRO_FEATURE_DOCUMENTS: "false" },
    requireUser: async () => ({ id: "tenant-owner", role: "TENANT" }),
    findRequest: async (id) =>
      id === "req-100"
        ? { id: "req-100", authorId: "tenant-owner", isPlanned: false, premise: null }
        : null,
    findAttachment: async (reqId, attId) =>
      reqId === "req-100" && attId === "att-1"
        ? { id: "att-1", requestId: "req-100", fileUrl: "/api/uploads/pic.jpg", fileName: "pic.jpg" }
        : null,
    readStoredFile: async (filename) =>
      filename === "pic.jpg"
        ? { buffer: imageBytes, size: imageBytes.length, contentType: "image/jpeg" }
        : null,
  })

  const response = await handlers.GET(
    new Request("https://uketro.ru/api/requests/req-100/attachments/att-1"),
    { params: Promise.resolve({ id: "req-100", attachmentId: "att-1" }) }
  )

  assert.equal(response.status, 200)
  assert.equal(response.headers.get("Content-Type"), "image/jpeg")
  assert.equal(response.headers.get("Content-Length"), String(imageBytes.length))
  assert.equal(response.headers.get("Cache-Control"), "private, no-store")
  assert.equal(response.headers.get("X-Content-Type-Options"), "nosniff")
  assert.match(response.headers.get("Content-Security-Policy") ?? "", /sandbox/)
  assert.equal(response.headers.get("Content-Disposition"), `inline; filename="pic.jpg"; filename*=UTF-8''pic.jpg`)
  const body = Buffer.from(await response.arrayBuffer())
  assert.deepEqual(body, imageBytes)
})

// Документы арендатора (PDF, DOCX, #18) идут тем же старым маршрутом: заголовки как у файлов платформы,
// DOCX и неизвестный тип скачиваются с исходным именем, а не открываются на сайте (замечание чата 7).
test("documents are served with nosniff and a download name, unknown types are never rendered", async () => {
  const docxMime = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
  const stored: Record<string, { name: string; contentType: string }> = {
    "act.docx": { name: "Акт осмотра.docx", contentType: docxMime },
    "act.pdf": { name: "Акт осмотра.pdf", contentType: "application/pdf" },
    "odd.bin": { name: "odd.html", contentType: "application/octet-stream" },
  }
  const handlers = createRequestAttachmentHandlers({
    env: { UKETRO_FEATURE_HELPDESK: "true" },
    requireUser: async () => ({ id: "tenant-owner", role: "TENANT" }),
    findRequest: async () => ({ id: "req-100", authorId: "tenant-owner", isPlanned: false, premise: null }),
    findAttachment: async (requestId, attachmentId) => ({
      id: attachmentId,
      requestId,
      fileUrl: `/api/uploads/${attachmentId}`,
      fileName: stored[attachmentId].name,
    }),
    readStoredFile: async (filename) => ({ buffer: Buffer.from("x"), size: 1, contentType: stored[filename].contentType }),
  })
  const headers = async (attachmentId: string) => {
    const response = await handlers.GET(new Request(`https://uketro.ru/api/requests/req-100/attachments/${attachmentId}`), {
      params: Promise.resolve({ id: "req-100", attachmentId }),
    })
    assert.equal(response.status, 200)
    assert.equal(response.headers.get("X-Content-Type-Options"), "nosniff")
    return { type: response.headers.get("Content-Type"), disposition: response.headers.get("Content-Disposition") ?? "" }
  }
  const docx = await headers("act.docx")
  assert.equal(docx.type, docxMime)
  assert.match(docx.disposition, /^attachment; filename="[ -~]+"; filename\*=UTF-8''%D0%90%D0%BA%D1%82/)
  assert.match((await headers("act.pdf")).disposition, /^inline; /)
  const odd = await headers("odd.bin")
  assert.equal(odd.type, "application/octet-stream")
  assert.match(odd.disposition, /^attachment; /)
})

test("other tenant receives 404: the request is not disclosed", async () => {
  const handlers = createRequestAttachmentHandlers({
    env: { UKETRO_FEATURE_HELPDESK: "true", UKETRO_FEATURE_DOCUMENTS: "false" },
    requireUser: async () => ({ id: "tenant-stranger", role: "TENANT" }),
    findRequest: async (id) =>
      id === "req-100"
        ? { id: "req-100", authorId: "tenant-owner", isPlanned: false, premise: null }
        : null,
    findAttachment: async () => assert.fail("Should not query attachment for forbidden request"),
    readStoredFile: async () => assert.fail("Should not read file for forbidden request"),
  })

  const response = await handlers.GET(
    new Request("https://uketro.ru/api/requests/req-100/attachments/att-1"),
    { params: Promise.resolve({ id: "req-100", attachmentId: "att-1" }) }
  )

  assert.equal(response.status, 404)
  const json = await response.json()
  assert.equal(json.error, "Заявка не найдена.")
})

test("anonymous user receives 401 Unauthorized", async () => {
  const handlers = createRequestAttachmentHandlers({
    env: { UKETRO_FEATURE_HELPDESK: "true", UKETRO_FEATURE_DOCUMENTS: "false" },
    requireUser: async () => null,
  })

  const response = await handlers.GET(
    new Request("https://uketro.ru/api/requests/req-100/attachments/att-1"),
    { params: Promise.resolve({ id: "req-100", attachmentId: "att-1" }) }
  )

  assert.equal(response.status, 401)
  const json = await response.json()
  assert.equal(json.error, "Требуется авторизация.")
})

test("helpdesk disabled returns 404 FEATURE_DISABLED even with DOCUMENTS=true", async () => {
  const handlers = createRequestAttachmentHandlers({
    env: { UKETRO_FEATURE_HELPDESK: "false", UKETRO_FEATURE_DOCUMENTS: "true" },
    requireUser: async () => assert.fail("Should not authenticate when feature is disabled"),
  })

  const response = await handlers.GET(
    new Request("https://uketro.ru/api/requests/req-100/attachments/att-1"),
    { params: Promise.resolve({ id: "req-100", attachmentId: "att-1" }) }
  )

  assert.equal(response.status, 404)
  const json = await response.json()
  assert.deepEqual(json, { error: "FEATURE_DISABLED", feature: "helpdesk" })
})

test("staff access to attachments follows department scope", async () => {
  const imageBytes = Buffer.from("admin-image")
  const run = async (
    role: string,
    scope: { managedDepartmentIds: string[]; narrowEmployees: boolean },
    request: { departmentId?: string | null; assignedToId?: string | null; authorId?: string },
    departmentId: string | null = null,
  ) => {
    const handlers = createRequestAttachmentHandlers({
      env: { UKETRO_FEATURE_HELPDESK: "true", UKETRO_FEATURE_DOCUMENTS: "false" },
      requireUser: async () => ({ id: `staff-${role}`, role, departmentId }),
      findRequest: async () => ({ id: "req-100", authorId: "tenant-owner", isPlanned: false, premise: null, ...request }),
      findAttachment: async () => ({ id: "att-1", requestId: "req-100", fileUrl: "/api/uploads/pic.jpg", fileName: "pic.jpg" }),
      readStoredFile: async () => ({ buffer: imageBytes, size: imageBytes.length, contentType: "image/png" }),
      loadScope: async () => scope,
    })
    const response = await handlers.GET(
      new Request("https://uketro.ru/api/requests/req-100/attachments/att-1"),
      { params: Promise.resolve({ id: "req-100", attachmentId: "att-1" }) },
    )
    return response.status
  }
  const lineOne = { managedDepartmentIds: [], narrowEmployees: false }
  const narrowed = { managedDepartmentIds: [], narrowEmployees: true }
  assert.equal(await run("ADMIN", narrowed, { departmentId: "d-other" }), 200)
  // Линия Этапа 1 (флаг departments выключен): сотрудник видит все заявки, как раньше.
  assert.equal(await run("EMPLOYEE", lineOne, { departmentId: "d-other" }), 200)
  assert.equal(await run("EMPLOYEE", narrowed, { departmentId: "d-other" }), 404)
  assert.equal(await run("EMPLOYEE", narrowed, { assignedToId: "staff-EMPLOYEE" }), 200)
  assert.equal(await run("DEPT_HEAD", { managedDepartmentIds: ["d-own"], narrowEmployees: false }, { departmentId: "d-own" }), 200)
  assert.equal(await run("DEPT_HEAD", { managedDepartmentIds: ["d-own"], narrowEmployees: false }, { departmentId: "d-other" }), 404)
  assert.equal(await run("CONTRACT_OFFICER", lineOne, { departmentId: "d-contracts" }, "d-contracts"), 200)
  assert.equal(await run("CONTRACT_OFFICER", lineOne, { departmentId: "d-other" }, "d-contracts"), 404)
  assert.equal(await run("CONTRACT_OFFICER", lineOne, { authorId: "staff-CONTRACT_OFFICER" }, "d-contracts"), 200)
})

test("landlord authorization is scoped to owned buildings", async () => {
  const imageBytes = Buffer.from("landlord-image")
  const createHandlers = (landlordId: string) =>
    createRequestAttachmentHandlers({
      env: { UKETRO_FEATURE_HELPDESK: "true", UKETRO_FEATURE_DOCUMENTS: "false" },
      requireUser: async () => ({ id: landlordId, role: "LANDLORD" }),
      findRequest: async () => ({
        id: "req-100",
        authorId: "tenant-1",
        isPlanned: false,
        premise: { building: { landlordId: "landlord-owner" } },
      }),
      findAttachment: async () => ({ id: "att-1", requestId: "req-100", fileUrl: "/api/uploads/pic.jpg", fileName: "pic.jpg" }),
      readStoredFile: async () => ({ buffer: imageBytes, size: imageBytes.length, contentType: "image/jpeg" }),
    })

  // Owning landlord -> 200
  const allowedResp = await createHandlers("landlord-owner").GET(
    new Request("https://uketro.ru/api/requests/req-100/attachments/att-1"),
    { params: Promise.resolve({ id: "req-100", attachmentId: "att-1" }) }
  )
  assert.equal(allowedResp.status, 200)

  // Other landlord -> 404
  const deniedResp = await createHandlers("landlord-other").GET(
    new Request("https://uketro.ru/api/requests/req-100/attachments/att-1"),
    { params: Promise.resolve({ id: "req-100", attachmentId: "att-1" }) }
  )
  assert.equal(deniedResp.status, 404)
})

test("non-existent request returns 404", async () => {
  const handlers = createRequestAttachmentHandlers({
    env: { UKETRO_FEATURE_HELPDESK: "true", UKETRO_FEATURE_DOCUMENTS: "false" },
    requireUser: async () => ({ id: "tenant-owner", role: "TENANT" }),
    findRequest: async () => null,
  })

  const response = await handlers.GET(
    new Request("https://uketro.ru/api/requests/req-missing/attachments/att-1"),
    { params: Promise.resolve({ id: "req-missing", attachmentId: "att-1" }) }
  )

  assert.equal(response.status, 404)
  const json = await response.json()
  assert.equal(json.error, "Заявка не найдена.")
})

test("attachment belonging to another request returns 404", async () => {
  const handlers = createRequestAttachmentHandlers({
    env: { UKETRO_FEATURE_HELPDESK: "true", UKETRO_FEATURE_DOCUMENTS: "false" },
    requireUser: async () => ({ id: "tenant-owner", role: "TENANT" }),
    findRequest: async () => ({ id: "req-1", authorId: "tenant-owner", isPlanned: false, premise: null }),
    findAttachment: async () => null,
  })

  const response = await handlers.GET(
    new Request("https://uketro.ru/api/requests/req-1/attachments/att-foreign"),
    { params: Promise.resolve({ id: "req-1", attachmentId: "att-foreign" }) }
  )

  assert.equal(response.status, 404)
  const json = await response.json()
  assert.equal(json.error, "Вложение не найдено.")
})

test("missing stored file on disk returns 404", async () => {
  const handlers = createRequestAttachmentHandlers({
    env: { UKETRO_FEATURE_HELPDESK: "true", UKETRO_FEATURE_DOCUMENTS: "false" },
    requireUser: async () => ({ id: "tenant-owner", role: "TENANT" }),
    findRequest: async () => ({ id: "req-1", authorId: "tenant-owner", isPlanned: false, premise: null }),
    findAttachment: async () => ({ id: "att-1", requestId: "req-1", fileUrl: "/api/uploads/gone.jpg", fileName: "gone.jpg" }),
    readStoredFile: async () => null,
  })

  const response = await handlers.GET(
    new Request("https://uketro.ru/api/requests/req-1/attachments/att-1"),
    { params: Promise.resolve({ id: "req-1", attachmentId: "att-1" }) }
  )

  assert.equal(response.status, 404)
  const json = await response.json()
  assert.equal(json.error, "Файл не найден.")
})

test("generic /api/uploads/[filename] route stays guarded by documents capability", async () => {
  const prevDocs = process.env.UKETRO_FEATURE_DOCUMENTS
  const prevHelpdesk = process.env.UKETRO_FEATURE_HELPDESK
  try {
    process.env.UKETRO_FEATURE_DOCUMENTS = "false"
    process.env.UKETRO_FEATURE_HELPDESK = "true"

    const response = await uploadsGet(
      new Request("https://uketro.ru/api/uploads/any-file.jpg"),
      { params: Promise.resolve({ filename: "any-file.jpg" }) }
    )

    assert.equal(response.status, 404)
    const json = await response.json()
    assert.deepEqual(json, { error: "FEATURE_DISABLED", feature: "documents" })
  } finally {
    if (prevDocs === undefined) delete process.env.UKETRO_FEATURE_DOCUMENTS
    else process.env.UKETRO_FEATURE_DOCUMENTS = prevDocs
    if (prevHelpdesk === undefined) delete process.env.UKETRO_FEATURE_HELPDESK
    else process.env.UKETRO_FEATURE_HELPDESK = prevHelpdesk
  }
})

test("stage 1 surface classification permits attachment subroute for cabinet roles and excludes EMPLOYEE from POST upload", () => {
  const getDecision = getStage1Surface("/api/requests/req-1/attachments/att-1", "GET")
  assert.equal(getDecision.kind, "allow")
  assert.deepEqual(getDecision.requiredRoles, ["TENANT", "ADMIN", "DEPT_HEAD", "CONTRACT_OFFICER", "EMPLOYEE"])

  const postUploadDecision = getStage1Surface("/api/requests/req-1/attachments", "POST")
  assert.equal(postUploadDecision.kind, "allow")
  assert.deepEqual(postUploadDecision.requiredRoles, ["TENANT", "ADMIN", "DEPT_HEAD", "CONTRACT_OFFICER"])
  assert.equal(postUploadDecision.requiredRoles?.includes("EMPLOYEE"), false)

  const postDecision = getStage1Surface("/api/requests/req-1/attachments/att-1", "POST")
  assert.equal(postDecision.kind, "notFound")
})

test("GET attachment resolves StoredFile (/api/files/<id>) attachments seamlessly", async () => {
  const pdfBytes = Buffer.from("%PDF-1.4\nstored-platform-file\n%%EOF")
  const handlers = createRequestAttachmentHandlers({
    env: { UKETRO_FEATURE_HELPDESK: "true" },
    requireUser: async () => ({ id: "tenant-owner", role: "TENANT" }),
    findRequest: async () => ({ id: "req-200", authorId: "tenant-owner", isPlanned: false, premise: null }),
    findAttachment: async () => ({
      id: "att-stored-1",
      requestId: "req-200",
      fileUrl: "/api/files/sf-123?ext=.pdf",
      fileName: "Схема.pdf",
    }),
    readPlatformFile: async (fileId) =>
      fileId === "sf-123" ? { buffer: pdfBytes, size: pdfBytes.byteLength, contentType: "application/pdf" } : null,
  })

  const res = await handlers.GET(new Request("https://uketro.ru/api/requests/req-200/attachments/att-stored-1"), {
    params: Promise.resolve({ id: "req-200", attachmentId: "att-stored-1" }),
  })
  assert.equal(res.status, 200)
  assert.equal(res.headers.get("Content-Type"), "application/pdf")
  assert.equal(res.headers.get("X-Content-Type-Options"), "nosniff")
  assert.deepEqual(Buffer.from(await res.arrayBuffer()), pdfBytes)
})

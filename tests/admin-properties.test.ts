import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import test from "node:test"
import { occupancyStatus, propertyPhotoKey, serializeAdminProperty } from "../lib/admin-properties"
import { createAdminPropertyHandlers, MAX_PROPERTY_PHOTO_BYTES } from "../lib/admin-properties-route"
import { buildAdminPropertyUpdateData } from "../lib/admin-properties-production"

const VALID_JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9])
const VALID_PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d])

type Row = {
  id: string
  buildingId: string
  number: string
  title: string
  address: string
  floor: number
  area: number
  visibility?: "AUTO" | "SHOWN" | "HIDDEN"
  isArchived: boolean
  tenantId: string | null
}

function memoryApi(
  auditEvents: Array<{
    type: string
    success: boolean
    actorId: string
    entityId: string
    before?: Record<string, unknown> | null
    after?: Record<string, unknown> | null
  }> = [],
) {
  const premises = new Map<string, Row>([
    ["p1", { id: "p1", buildingId: "b1", number: "1", title: "Офис", address: "ул. 1", floor: 2, area: 40, visibility: "AUTO", isArchived: false, tenantId: null }],
  ])
  const photos = new Map<string, { id: string; premiseId: string; storageKey: string }>()
  const files = new Map<string, Buffer>()
  let seq = 2
  return createAdminPropertyHandlers({
    env: { UKETRO_FEATURE_ADMIN_PROPERTIES: "true" },
    requireUser: async (request) => {
      const role = request.headers.get("x-test-role")
      const id = request.headers.get("x-test-user") ?? "actor"
      if (!role) return null
      return { id, role }
    },
    tenantExists: async (id) => id === "t1" || id === "t2",
    writeAudit: async (event) => {
      auditEvents.push(event)
    },
    listTenants: async () => [{ id: "t1", firstName: "Иван", lastName: "Арендаторов", companyName: "ООО Альфа" }],
    listProperties: async (isArchived) =>
      [...premises.values()].filter((row) => row.isArchived === isArchived),
    createProperty: async (input) => {
      const row: Row = {
        id: `p${seq++}`,
        buildingId: `b${seq}`,
        number: input.number,
        title: input.title,
        address: input.address,
        floor: input.floor,
        area: input.area,
        visibility: input.visibility ?? "AUTO",
        isArchived: false,
        tenantId: null,
      }
      premises.set(row.id, row)
      return row
    },
    updateProperty: async (id, patch) => {
      const row = premises.get(id)
      if (!row) return null
      Object.assign(row, patch)
      return row
    },
    findProperty: async (id) => premises.get(id) ?? null,
    savePhoto: async (premiseId, fileName, bytes) => {
      const storageKey = propertyPhotoKey(premiseId, fileName)
      files.set(storageKey, bytes)
      const photo = { id: `ph${photos.size + 1}`, premiseId, storageKey }
      photos.set(photo.id, photo)
      return photo
    },
    listPhotos: async (premiseId) => [...photos.values()].filter((photo) => photo.premiseId === premiseId),
    findPhoto: async (premiseId, photoId) => {
      const photo = photos.get(photoId)
      if (!photo || photo.premiseId !== premiseId) return null
      return photo
    },
    deletePhoto: async (photoId) => {
      const photo = photos.get(photoId)
      if (!photo) return null
      photos.delete(photoId)
      files.delete(photo.storageKey)
      return photo
    },
    readPhoto: async (storageKey) => files.get(storageKey) ?? null,
  })
}

function request(path: string, init: { method?: string; role?: string; user?: string; body?: BodyInit; headers?: HeadersInit } = {}) {
  const headers = new Headers(init.headers)
  if (init.role) headers.set("x-test-role", init.role)
  if (init.user) headers.set("x-test-user", init.user)
  return new Request(`https://uketro.ru${path}`, { method: init.method ?? "GET", headers, body: init.body })
}

test("occupancy is occupied only when a tenant is bound", () => {
  assert.equal(occupancyStatus(null), "FREE")
  assert.equal(occupancyStatus("t1"), "OCCUPIED")
})

test("serializeAdminProperty preserves explicit DB status OCCUPIED/MAINTENANCE even without tenantId", () => {
  const occupiedNoPortalTenant = serializeAdminProperty({
    id: "p-pr",
    buildingId: "b-pr",
    number: "ТЦ-1",
    title: "Площади в ТЦ «Практика Уюта»",
    floor: 2,
    area: 648,
    status: "OCCUPIED",
    isArchived: false,
    tenantId: null,
  })
  assert.equal(occupiedNoPortalTenant.status, "OCCUPIED")

  const maintenance = serializeAdminProperty({
    id: "p-m",
    buildingId: "b-pr",
    number: "2",
    title: "Помещение",
    floor: 1,
    area: 50,
    status: "MAINTENANCE",
    isArchived: false,
    tenantId: null,
  })
  assert.equal(maintenance.status, "MAINTENANCE")
})

test("admin properties stay closed when the flag is off", async () => {
  const api = createAdminPropertyHandlers({
    env: { UKETRO_FEATURE_ADMIN_PROPERTIES: "false" },
    requireUser: async () => ({ id: "a", role: "ADMIN" }),
    listProperties: async () => [],
    createProperty: async () => {
      throw new Error("should not create")
    },
    updateProperty: async () => null,
    findProperty: async () => null,
    savePhoto: async () => {
      throw new Error("should not save")
    },
    listPhotos: async () => [],
    findPhoto: async () => null,
    deletePhoto: async () => null,
    readPhoto: async () => null,
  })
  const response = await api.GET(request("/api/admin/properties", { role: "ADMIN" }))
  assert.equal(response.status, 404)
  assert.equal((await response.json()).error, "FEATURE_DISABLED")
})

test("EMPLOYEE cannot mutate properties and anonymous is 401", async () => {
  const api = memoryApi()
  const create = await api.POST(
    request("/api/admin/properties", {
      method: "POST",
      role: "EMPLOYEE",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title: "Склад", address: "ул. 2", number: "2", floor: 1, area: 20 }),
    }),
  )
  const archive = await api.PATCH(
    request("/api/admin/properties/p1", {
      method: "PATCH",
      role: "EMPLOYEE",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ isArchived: true }),
    }),
    { params: Promise.resolve({ id: "p1" }) },
  )
  const anon = await api.GET(request("/api/admin/properties"))
  assert.equal(create.status, 403)
  assert.equal(archive.status, 403)
  assert.equal(anon.status, 401)
})

test("ADMIN can create edit and archive without deleting the row", async () => {
  const api = memoryApi()
  const created = await api.POST(
    request("/api/admin/properties", {
      method: "POST",
      role: "ADMIN",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title: "Склад", address: "ул. 2", number: "2", floor: 1, area: 20 }),
    }),
  )
  assert.equal(created.status, 201)
  const body = await created.json()
  assert.equal(body.property.status, "FREE")
  const id = body.property.id as string
  const archived = await api.PATCH(
    request(`/api/admin/properties/${id}`, {
      method: "PATCH",
      role: "ADMIN",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ isArchived: true, title: "Склад-архив" }),
    }),
    { params: Promise.resolve({ id }) },
  )
  assert.equal(archived.status, 200)
  const archivedBody = await archived.json()
  assert.equal(archivedBody.property.isArchived, true)
  assert.equal(archivedBody.property.title, "Склад-архив")
  const listed = await api.GET(request("/api/admin/properties", { role: "ADMIN" }))
  const list = await listed.json()
  assert.equal(list.properties.some((item: { id: string }) => item.id === id), false)
  const archiveListed = await api.GET(request("/api/admin/properties?archived=true", { role: "ADMIN" }))
  const archiveList = await archiveListed.json()
  assert.equal(archiveList.properties.some((item: { id: string }) => item.id === id), true)
})

test("ADMIN property price update is preserved in the returned row", async () => {
  const api = memoryApi()
  const updated = await api.PATCH(
    request("/api/admin/properties/p1", {
      method: "PATCH",
      role: "ADMIN",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ monthlyRent: 76543, description: "Обновлено" }),
    }),
    { params: Promise.resolve({ id: "p1" }) },
  )
  assert.equal(updated.status, 200)
  const body = await updated.json()
  assert.equal(body.property.monthlyRent, 76543)
  assert.equal(body.property.description, "Обновлено")
  assert.deepEqual(
    buildAdminPropertyUpdateData({ monthlyRent: 76543, description: "Обновлено" }),
    { monthlyRent: 76543, description: "Обновлено" },
  )
})

test("a new tenant from «Объекты» closes the readiness cycle of the previous lease (ТЗ 3.7)", () => {
  const reset = {
    plannedVacateAt: null,
    readyAt: null,
    readyConfirmedAt: null,
    readyConfirmedById: null,
    autoPublish: false,
    availabilityNoticeKey: null,
  }
  assert.deepEqual(buildAdminPropertyUpdateData({ tenantId: "b" }, { tenantId: "a" }, false), { tenantId: "b", status: "OCCUPIED", ...reset })
  assert.deepEqual(buildAdminPropertyUpdateData({ tenantId: null }, { tenantId: "a" }, true), { tenantId: null, status: "FREE", ...reset })
  assert.deepEqual(
    buildAdminPropertyUpdateData({ tenantId: "a", title: "Офис" }, { tenantId: "a" }, false),
    { title: "Офис", tenantId: "a", status: "OCCUPIED" },
    "сохранение карточки с тем же арендатором не трогает цикл",
  )
  assert.deepEqual(
    buildAdminPropertyUpdateData({ tenantId: null, description: "Новое описание" }, { tenantId: null }, true),
    { description: "Новое описание", tenantId: null },
    "с модулем 3.7 сохранение не затирает «На ремонте» и «Занято» из «Доступности»",
  )
})

test("photo roundtrip stays under properties/<id> and IDOR misses return 404", async () => {
  const api = memoryApi()
  const form = new FormData()
  form.set("file", new File([VALID_JPEG], "front.jpg", { type: "image/jpeg" }))
  const uploaded = await api.POST_PHOTO(
    request("/api/admin/properties/p1/photos", { method: "POST", role: "ADMIN", body: form }),
    { params: Promise.resolve({ id: "p1" }) },
  )
  assert.equal(uploaded.status, 201)
  const photo = (await uploaded.json()).photo as { id: string; storageKey: string }
  assert.match(photo.storageKey, /^properties\/p1\//)
  const downloaded = await api.GET_PHOTO(
    request(`/api/admin/properties/p1/photos/${photo.id}`, { role: "ADMIN" }),
    { params: Promise.resolve({ id: "p1", photoId: photo.id }) },
  )
  assert.equal(downloaded.status, 200)
  assert.equal(downloaded.headers.get("Cache-Control"), "private, no-store")
  assert.equal(downloaded.headers.get("X-Content-Type-Options"), "nosniff")
  const expectedPhotoName = photo.storageKey.split("/").pop()!
  assert.equal(
    downloaded.headers.get("Content-Disposition"),
    `attachment; filename="${expectedPhotoName}"; filename*=UTF-8''${expectedPhotoName}`,
  )
  const idor = await api.GET_PHOTO(
    request(`/api/admin/properties/other/photos/${photo.id}`, { role: "ADMIN" }),
    { params: Promise.resolve({ id: "other", photoId: photo.id }) },
  )
  assert.equal(idor.status, 404)
})

test("admin properties UI is a live editor not a placeholder", () => {
  const source = readFileSync(join(process.cwd(), "app/admin/properties/page.tsx"), "utf8")
  assert.match(source, /\/api\/admin\/properties/)
  assert.doesNotMatch(source, /FeaturePlaceholder/)
  assert.match(source, /isArchived|Архив/)
  assert.match(source, /propertyView/)
  assert.match(source, /archived=true/)
  assert.match(source, /CampusBuildingPicker/)
})

test("ADMIN can bind a property to a 3D campus corpus via siteKey and invalid siteKey returns 400", async () => {
  const api = memoryApi()
  const created = await api.POST(
    request("/api/admin/properties", {
      method: "POST",
      role: "ADMIN",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        title: "Офис в корпусе 12",
        siteKey: "planetnaya-30k12",
        number: "301",
        floor: 2,
        area: 95,
      }),
    }),
  )
  assert.equal(created.status, 201)
  const createdBody = await created.json()
  assert.equal(createdBody.property.address, "ул. Планетная, зд. 30, корп. 12")
  assert.equal(createdBody.property.siteKey, "planetnaya-30k12")

  const legacyAlias = await api.POST(
    request("/api/admin/properties", {
      method: "POST",
      role: "ADMIN",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        title: "Секция в корпусе 1Б (legacy slug)",
        siteKey: "krasina-69",
        number: "1Б-10",
        floor: 1,
        area: 120,
      }),
    }),
  )
  assert.equal(legacyAlias.status, 201)
  const legacyAliasBody = await legacyAlias.json()
  assert.equal(legacyAliasBody.property.siteKey, "planetnaya-30k1b")
  assert.equal(legacyAliasBody.property.address, "ул. Планетная, зд. 30, корп. 1Б (ул. Красина, 69)")

  const moved = await api.PATCH(
    request(`/api/admin/properties/${createdBody.property.id}`, {
      method: "PATCH",
      role: "ADMIN",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ siteKey: "planetnaya-30", address: "ул. Планетная, 30" }),
    }),
    { params: Promise.resolve({ id: createdBody.property.id }) },
  )
  assert.equal(moved.status, 200)
  const movedBody = await moved.json()
  assert.equal(movedBody.property.siteKey, "planetnaya-30")

  const invalid = await api.POST(
    request("/api/admin/properties", {
      method: "POST",
      role: "ADMIN",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        title: "Неверный корпус",
        siteKey: "non-existent-building",
        number: "1",
        floor: 1,
        area: 20,
      }),
    }),
  )
  assert.equal(invalid.status, 400)
})

test("CONTRACT_OFFICER manages properties, 3D siteKey and photos, gets tenants list, and cannot unhide 30 к6", async () => {
  const api = memoryApi()

  // Чтение списка + выпадающий список арендаторов без /api/users.
  const listed = await api.GET(request("/api/admin/properties", { role: "CONTRACT_OFFICER" }))
  assert.equal(listed.status, 200)
  const listBody = await listed.json()
  assert.equal(listBody.properties.length, 1)
  assert.deepEqual(listBody.tenants, [{ id: "t1", firstName: "Иван", lastName: "Арендаторов", companyName: "ООО Альфа" }])

  // Создание, привязка к 3D-корпусу, редактирование, архив и восстановление.
  const created = await api.POST(
    request("/api/admin/properties", {
      method: "POST",
      role: "CONTRACT_OFFICER",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        title: "Офис отдела аренды",
        siteKey: "planetnaya-30k5",
        number: "501",
        floor: 2,
        area: 65,
      }),
    }),
  )
  assert.equal(created.status, 201)
  const propId = (await created.json()).property.id as string

  const archived = await api.PATCH(
    request(`/api/admin/properties/${propId}`, {
      method: "PATCH",
      role: "CONTRACT_OFFICER",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ isArchived: true }),
    }),
    { params: Promise.resolve({ id: propId }) },
  )
  assert.equal(archived.status, 200)
  assert.equal((await archived.json()).property.isArchived, true)

  const restored = await api.PATCH(
    request(`/api/admin/properties/${propId}`, {
      method: "PATCH",
      role: "CONTRACT_OFFICER",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ isArchived: false }),
    }),
    { params: Promise.resolve({ id: propId }) },
  )
  assert.equal(restored.status, 200)
  assert.equal((await restored.json()).property.isArchived, false)

  // Фотографии: загрузка, чтение, удаление.
  const form = new FormData()
  form.set("file", new File([VALID_JPEG], "room.jpg", { type: "image/jpeg" }))
  const uploaded = await api.POST_PHOTO(
    request(`/api/admin/properties/${propId}/photos`, { method: "POST", role: "CONTRACT_OFFICER", body: form }),
    { params: Promise.resolve({ id: propId }) },
  )
  assert.equal(uploaded.status, 201)
  const photoId = (await uploaded.json()).photo.id as string
  const photosRes = await api.GET_PHOTOS(
    request(`/api/admin/properties/${propId}/photos`, { role: "CONTRACT_OFFICER" }),
    { params: Promise.resolve({ id: propId }) },
  )
  assert.equal(photosRes.status, 200)
  assert.equal((await photosRes.json()).photos.length, 1)
  const deletedPhoto = await api.DELETE_PHOTO(
    request(`/api/admin/properties/${propId}/photos/${photoId}`, { method: "DELETE", role: "CONTRACT_OFFICER" }),
    { params: Promise.resolve({ id: propId, photoId }) },
  )
  assert.equal(deletedPhoto.status, 200)

  // Защитный инвариант ул. Планетная, 30 к6: visibility = HIDDEN нельзя снять ни при создании, ни при PATCH.
  const created30k6 = await api.POST(
    request("/api/admin/properties", {
      method: "POST",
      role: "CONTRACT_OFFICER",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        title: "Помещение 30 к6",
        address: "ул. Планетная, 30 к6",
        number: "6-1",
        floor: 1,
        area: 100,
        visibility: "SHOWN",
      }),
    }),
  )
  assert.equal(created30k6.status, 201)
  const prop30k6 = (await created30k6.json()).property as { id: string; visibility: string }
  assert.equal(prop30k6.visibility, "HIDDEN")

  const unhideAttempt = await api.PATCH(
    request(`/api/admin/properties/${prop30k6.id}`, {
      method: "PATCH",
      role: "CONTRACT_OFFICER",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ visibility: "AUTO" }),
    }),
    { params: Promise.resolve({ id: prop30k6.id }) },
  )
  assert.equal(unhideAttempt.status, 200)
  assert.equal((await unhideAttempt.json()).property.visibility, "HIDDEN")

  // DEPT_HEAD и TENANT по-прежнему получают 403.
  for (const role of ["DEPT_HEAD", "TENANT"]) {
    assert.equal((await api.GET(request("/api/admin/properties", { role }))).status, 403, role)
  }

  // Экран «Объекты» не вызывает ADMIN-only /api/users.
  const source = readFileSync(join(process.cwd(), "app/admin/properties/page.tsx"), "utf8")
  assert.doesNotMatch(source, /\/api\/users/)
})

test("SEC-01: POST_PHOTO отклоняет поддельный MIME и файлы > 10 МБ, а PREMISE_TENANT_CHANGED пишет реальные actorId, entityId и before/after", async () => {
  const auditEvents: Array<{
    type: string
    success: boolean
    actorId: string
    entityId: string
    before?: Record<string, unknown> | null
    after?: Record<string, unknown> | null
  }> = []
  const api = memoryApi(auditEvents)

  // 1. Поддельный JPEG (SVG/HTML под видом image/jpeg) -> 400
  const fakeForm = new FormData()
  fakeForm.set("file", new File([Buffer.from("<svg onload=alert(1)>")], "evil.jpg", { type: "image/jpeg" }))
  const fakeRes = await api.POST_PHOTO(
    request("/api/admin/properties/p1/photos", { method: "POST", role: "ADMIN", body: fakeForm }),
    { params: Promise.resolve({ id: "p1" }) },
  )
  assert.equal(fakeRes.status, 400)

  // 2. Пустой файл -> 400
  const emptyForm = new FormData()
  emptyForm.set("file", new File([Buffer.alloc(0)], "empty.png", { type: "image/png" }))
  const emptyRes = await api.POST_PHOTO(
    request("/api/admin/properties/p1/photos", { method: "POST", role: "ADMIN", body: emptyForm }),
    { params: Promise.resolve({ id: "p1" }) },
  )
  assert.equal(emptyRes.status, 400)

  // 3. Файл > 10 МБ -> 413
  const hugeBytes = Buffer.alloc(MAX_PROPERTY_PHOTO_BYTES + 1, 0x00)
  VALID_PNG.copy(hugeBytes, 0)
  const hugeForm = new FormData()
  hugeForm.set("file", new File([hugeBytes], "huge.png", { type: "image/png" }))
  const hugeRes = await api.POST_PHOTO(
    request("/api/admin/properties/p1/photos", { method: "POST", role: "ADMIN", body: hugeForm }),
    { params: Promise.resolve({ id: "p1" }) },
  )
  assert.equal(hugeRes.status, 413)

  // 4. Смена арендатора помещения передаёт реальные actorId, entityId и before/after в PREMISE_TENANT_CHANGED
  const assignRes = await api.PATCH(
    request("/api/admin/properties/p1", {
      method: "PATCH",
      role: "CONTRACT_OFFICER",
      user: "officer-42",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ tenantId: "t1" }),
    }),
    { params: Promise.resolve({ id: "p1" }) },
  )
  assert.equal(assignRes.status, 200)
  assert.equal(auditEvents.length, 1)
  assert.deepEqual(auditEvents[0], {
    type: "PREMISE_TENANT_CHANGED",
    success: true,
    actorId: "officer-42",
    entityId: "p1",
    before: { tenantId: null },
    after: { tenantId: "t1" },
  })
})

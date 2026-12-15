import assert from "node:assert/strict"
import test from "node:test"
import { filterPublicCatalog, isCabinetOnlyStorefrontAddress } from "../lib/catalog"
import { isCabinetOnlyAddress, resolveCampusSiteKey } from "../lib/catalog-engineering"
import { canAuthorCreateRequestOnPremise, type ContractLookup } from "../lib/auth-server"
import { createHelpdeskPremisesHandler } from "../lib/helpdesk-premises-route"
import { createLeaseRoutes } from "../lib/leases/routes"
import { requestListWhere } from "../lib/requests/request-list-query"
import {
  isBuilding30K6,
  matchElektroagregatCounterparty,
  runSetup30K6,
} from "../scripts/setup-cabinet-building-30k6.mjs"

test("ул. Планетная, 30 к6 гарантированно исключена с публичного сайта и 3D-карты", () => {
  for (const addr of [
    "ул. Планетная, 30 к6",
    "Новосибирск, ул. Планетная, 30к6",
    "Планетная ул., 30, корп. 6 — помещение 6-АО",
  ]) {
    assert.equal(isCabinetOnlyAddress(addr), true, `ожидалось isCabinetOnlyAddress=true для «${addr}»`)
    assert.equal(isCabinetOnlyStorefrontAddress(addr), true)
    assert.equal(resolveCampusSiteKey(addr), null, "30 к6 не должен привязываться к публичной 3D-карте")
  }

  // Другие корпуса не затрагиваются
  for (const okAddr of ["ул. Планетная, 30", "ул. Планетная, 30 к5", "ул. Планетная, 30 к12", "ул. Планетная, 30 к60"]) {
    assert.equal(isCabinetOnlyAddress(okAddr), false, `не должен отсекать «${okAddr}»`)
  }

  const publicItems = filterPublicCatalog([
    { id: "p-30k5", address: "ул. Планетная, 30 к5" },
    { id: "p-30k6-ao", address: "ул. Планетная, 30 к6 — помещение 6-АО" },
    { id: "p-30k6-td", address: "ул. Планетная, 30к6 — помещение 6-ТД" },
  ])
  assert.deepEqual(publicItems.map((item) => item.id), ["p-30k5"])
})

test("арендатор, связанный с 30 к6 через контрагента (АО/ТД Электроагрегат) и LeaseContract, видит помещение в helpdesk и может создать заявку", async () => {
  const premises = [
    {
      id: "p-30k6-ao",
      number: "6-АО",
      title: "Корпус 6 — АО «Электроагрегат»",
      floor: 1,
      area: 500,
      status: "OCCUPIED",
      tenantId: null,
      linkedTenantIds: ["user-ao"],
      building: { name: "Корпус 6", address: "ул. Планетная, 30 к6" },
    },
    {
      id: "p-30k6-td",
      number: "6-ТД",
      title: "Корпус 6 — ТД «Электроагрегат»",
      floor: 1,
      area: 500,
      status: "OCCUPIED",
      tenantId: "user-td",
      linkedTenantIds: ["user-td"],
      building: { name: "Корпус 6", address: "ул. Планетная, 30 к6" },
    },
  ]

  // Пользователь АО «Электроагрегат» (привязан через LeaseContract/portalUserId) видит своё помещение 30 к6
  const aoRes = await createHelpdeskPremisesHandler({
    env: { UKETRO_FEATURE_HELPDESK: "true" },
    requireUser: async () => ({ id: "user-ao", role: "TENANT" }),
    listPremises: async () => premises,
  })()
  assert.equal(aoRes.status, 200)
  assert.deepEqual((await aoRes.json()).premises.map((p: { id: string }) => p.id), ["p-30k6-ao"])

  // Чужой арендатор не видит 30 к6
  const foreignRes = await createHelpdeskPremisesHandler({
    env: { UKETRO_FEATURE_HELPDESK: "true" },
    requireUser: async () => ({ id: "user-other", role: "TENANT" }),
    listPremises: async () => premises,
  })()
  assert.deepEqual((await foreignRes.json()).premises, [])

  // Сотрудник УК видит оба помещения 30 к6 для создания заявок
  const staffRes = await createHelpdeskPremisesHandler({
    env: { UKETRO_FEATURE_HELPDESK: "true" },
    requireUser: async () => ({ id: "admin-1", role: "ADMIN" }),
    listPremises: async () => premises,
  })()
  assert.equal((await staffRes.json()).premises.length, 2)

  // canAuthorCreateRequestOnPremise разрешает заявку по LeaseContract (portalUserId) и прямому tenantId, запрещает чужому
  const mockDb: ContractLookup = {
    contract: { findFirst: async () => null },
    leaseContractPremise: {
      findFirst: async (args) =>
        args.where.premiseId === "p-30k6-ao" && args.where.leaseContract.counterparty.portalUserId === "user-ao"
          ? { id: "lcp-1" }
          : null,
    },
  }
  assert.equal(
    await canAuthorCreateRequestOnPremise(mockDb, { id: "user-ao", role: "TENANT" }, { id: "p-30k6-ao", landlordId: null, tenantId: null }),
    true,
  )
  assert.equal(
    await canAuthorCreateRequestOnPremise(mockDb, { id: "user-td", role: "TENANT" }, { id: "p-30k6-td", landlordId: null, tenantId: "user-td" }),
    true,
  )
  assert.equal(
    await canAuthorCreateRequestOnPremise(mockDb, { id: "user-other", role: "TENANT" }, { id: "p-30k6-ao", landlordId: null, tenantId: null }),
    false,
  )
})

test("поиск контрагентов (в т.ч. в диалоге привязки писем) и заявок поддерживает адрес связанного объекта «30 к6»", async () => {
  let capturedWhere: unknown = null
  const routes = createLeaseRoutes({
    loadActor: async () => ({
      id: "a1",
      role: "ADMIN",
      email: "admin@demo.uketro.test",
      firstName: "Админ",
      lastName: "Тест",
      departmentId: null,
      sessionId: "s1",
    }),
    client: {
      counterparty: {
        findMany: async (args: { where: unknown }) => {
          capturedWhere = args.where
          return []
        },
        count: async () => 0,
      },
    } as never,
  })

  const res = await routes.listCounterparties(
    new Request("http://localhost/api/counterparties?q=30%20%D0%BA6"),
    { params: Promise.resolve({}) },
  )
  assert.equal(res.status, 200)
  const serializedWhere = JSON.stringify(capturedWhere)
  assert.match(serializedWhere, /leaseContracts/)
  assert.match(serializedWhere, /"address":\{"contains":"30 к6"/)

  const reqWhere = JSON.stringify(
    requestListWhere({
      q: "30 к6",
      statuses: [],
      priority: null,
      category: null,
      premiseId: null,
      authorId: null,
      assignedToId: null,
    }),
  )
  assert.match(reqWhere, /"address":\{"contains":"30"/)
})

test("setup-cabinet-building-30k6: распознавание 30 к6, сопоставление АО/ТД Электроагрегат без дублей и идемпотентность", async () => {
  assert.equal(isBuilding30K6({ name: "Корпус 6", address: "ул. Планетная, 30 к6" }), true)
  assert.equal(isBuilding30K6({ name: "Корпус 5", address: "ул. Планетная, 30 к5" }), false)

  const existingCps = [
    { id: "cp-1c-ao", name: 'АО "Электроагрегат"', fullName: "Акционерное общество Электроагрегат", isArchived: false },
    { id: "cp-1c-td", name: 'ООО "ТД Электроагрегат"', fullName: 'ООО "Торговый дом Электроагрегат"', isArchived: false },
  ]
  assert.equal(matchElektroagregatCounterparty(existingCps, "AO")?.id, "cp-1c-ao")
  assert.equal(matchElektroagregatCounterparty(existingCps, "TD")?.id, "cp-1c-td")

  // In-memory Prisma mock для проверки dry-run и двойного apply (идемпотентность)
  const state = {
    buildings: [] as Array<{ id: string; name: string; address: string; floors: number; totalArea: number }>,
    premises: [] as Array<{ id: string; buildingId: string; number: string; title: string; visibility: string; isArchived: boolean; tenantId: string | null }>,
    counterparties: [...existingCps.map((c) => ({ ...c, inn: null, portalUserId: null }))],
    leaseContracts: [] as Array<{ id: string; externalSystem: string; externalId: string; counterpartyId: string; status: string; isArchived: boolean }>,
    leaseContractPremises: [] as Array<{ id: string; leaseContractId: string; premiseId: string }>,
  }
  let seq = 1
  const dbMock = {
    building: {
      findMany: async () => [...state.buildings],
      create: async ({ data }: { data: { name: string; address: string; floors: number; totalArea: number } }) => {
        const row = { id: `b-${seq++}`, ...data }
        state.buildings.push(row)
        return row
      },
    },
    counterparty: {
      findMany: async () => [...state.counterparties],
      create: async ({ data }: { data: { name: string; fullName: string; kind: string } }) => {
        assert.equal(data.kind, "LEGAL", "вид контрагента должен соответствовать enum CounterpartyKind (LEGAL)")
        const row = { id: `cp-${seq++}`, name: data.name, fullName: data.fullName, inn: null, isArchived: false, portalUserId: null }
        state.counterparties.push(row)
        return row
      },
    },
    premise: {
      findUnique: async ({ where }: { where: { buildingId_number: { buildingId: string; number: string } } }) =>
        state.premises.find((p) => p.buildingId === where.buildingId_number.buildingId && p.number === where.buildingId_number.number) ?? null,
      create: async ({ data }: { data: { buildingId: string; number: string; title: string; visibility: string; isArchived: boolean; tenantId: string | null } }) => {
        const row = { id: `p-${seq++}`, ...data }
        state.premises.push(row)
        return row
      },
      update: async ({ where, data }: { where: { id: string }; data: Partial<{ visibility: string; isArchived: boolean; tenantId: string | null }> }) => {
        const row = state.premises.find((p) => p.id === where.id)!
        Object.assign(row, data)
        return row
      },
    },
    leaseContract: {
      findUnique: async ({ where }: { where: { externalSystem_externalId: { externalSystem: string; externalId: string } } }) =>
        state.leaseContracts.find(
          (c) =>
            c.externalSystem === where.externalSystem_externalId.externalSystem &&
            c.externalId === where.externalSystem_externalId.externalId,
        ) ?? null,
      create: async ({ data }: { data: { externalSystem: string; externalId: string; counterpartyId: string; status: string; isArchived: boolean } }) => {
        const row = { id: `lc-${seq++}`, ...data }
        state.leaseContracts.push(row)
        return row
      },
      update: async ({ where, data }: { where: { id: string }; data: Partial<{ status: string; isArchived: boolean }> }) => {
        const row = state.leaseContracts.find((c) => c.id === where.id)!
        Object.assign(row, data)
        return row
      },
    },
    leaseContractPremise: {
      findUnique: async ({ where }: { where: { leaseContractId_premiseId: { leaseContractId: string; premiseId: string } } }) =>
        state.leaseContractPremises.find(
          (l) =>
            l.leaseContractId === where.leaseContractId_premiseId.leaseContractId &&
            l.premiseId === where.leaseContractId_premiseId.premiseId,
        ) ?? null,
      upsert: async ({ create }: { create: { leaseContractId: string; premiseId: string } }) => {
        const existing = state.leaseContractPremises.find(
          (l) => l.leaseContractId === create.leaseContractId && l.premiseId === create.premiseId,
        )
        if (existing) return existing
        const row = { id: `lcp-${seq++}`, ...create }
        state.leaseContractPremises.push(row)
        return row
      },
      create: async ({ data }: { data: { leaseContractId: string; premiseId: string } }) => {
        const row = { id: `lcp-${seq++}`, ...data }
        state.leaseContractPremises.push(row)
        return row
      },
    },
  }

  // 1. Dry-run ничего не пишет
  const dry = await runSetup30K6(dbMock as never, { apply: false })
  assert.equal(dry.building.action, "create")
  assert.equal(state.buildings.length, 0)
  assert.deepEqual(dry.counterparties.map((c) => c.action), ["reuse", "reuse"])

  // 2. Первый apply создаёт 1 здание, 2 скрытых помещения и 2 связки, переиспользуя контрагентов из 1С
  const first = await runSetup30K6(dbMock as never, { apply: true })
  assert.equal(first.building.action, "create")
  assert.equal(state.buildings.length, 1)
  assert.equal(state.premises.length, 2)
  assert.ok(state.premises.every((p) => p.visibility === "HIDDEN" && !p.isArchived))
  assert.equal(state.counterparties.length, 2, "существующие контрагенты 1С не дублируются")
  assert.equal(state.leaseContractPremises.length, 2)

  // 3. Повторный apply полностью идемпотентен
  const second = await runSetup30K6(dbMock as never, { apply: true })
  assert.equal(second.building.action, "reuse")
  assert.deepEqual(second.premises.map((p) => p.action), ["reuse", "reuse"])
  assert.deepEqual(second.links.map((l) => l.action), ["reuse", "reuse"])
  assert.equal(state.buildings.length, 1)
  assert.equal(state.premises.length, 2)
  assert.equal(state.leaseContracts.length, 2)

  // 4. При отсутствии контрагентов в базе они создаются с валидным enum CounterpartyKind = "LEGAL"
  const createdKinds: string[] = []
  const emptyState = {
    buildings: [] as Array<{ id: string; name: string; address: string; floors: number; totalArea: number }>,
    premises: [] as Array<{ id: string; buildingId: string; number: string; title: string; visibility: string; isArchived: boolean; tenantId: string | null }>,
    counterparties: [] as Array<{ id: string; name: string; fullName: string; kind: string; inn: null; isArchived: boolean; portalUserId: null }>,
    leaseContracts: [] as Array<{ id: string; externalSystem: string; externalId: string; counterpartyId: string; status: string; isArchived: boolean }>,
    leaseContractPremises: [] as Array<{ id: string; leaseContractId: string; premiseId: string }>,
  }
  const emptyDbMock = {
    building: {
      findMany: async () => [...emptyState.buildings],
      create: async ({ data }: { data: { name: string; address: string; floors: number; totalArea: number } }) => {
        const row = { id: `eb-${seq++}`, ...data }
        emptyState.buildings.push(row)
        return row
      },
    },
    counterparty: {
      findMany: async () => [...emptyState.counterparties],
      create: async ({ data }: { data: { name: string; fullName: string; kind: string } }) => {
        createdKinds.push(data.kind)
        const row = { id: `ecp-${seq++}`, name: data.name, fullName: data.fullName, kind: data.kind, inn: null, isArchived: false, portalUserId: null }
        emptyState.counterparties.push(row)
        return row
      },
    },
    premise: {
      findUnique: async ({ where }: { where: { buildingId_number: { buildingId: string; number: string } } }) =>
        emptyState.premises.find((p) => p.buildingId === where.buildingId_number.buildingId && p.number === where.buildingId_number.number) ?? null,
      create: async ({ data }: { data: { buildingId: string; number: string; title: string; visibility: string; isArchived: boolean; tenantId: string | null } }) => {
        const row = { id: `ep-${seq++}`, ...data }
        emptyState.premises.push(row)
        return row
      },
      update: async ({ where, data }: { where: { id: string }; data: Partial<{ visibility: string; isArchived: boolean; tenantId: string | null }> }) => {
        const row = emptyState.premises.find((p) => p.id === where.id)!
        Object.assign(row, data)
        return row
      },
    },
    leaseContract: {
      findUnique: async ({ where }: { where: { externalSystem_externalId: { externalSystem: string; externalId: string } } }) =>
        emptyState.leaseContracts.find(
          (c) =>
            c.externalSystem === where.externalSystem_externalId.externalSystem &&
            c.externalId === where.externalSystem_externalId.externalId,
        ) ?? null,
      create: async ({ data }: { data: { externalSystem: string; externalId: string; counterpartyId: string; status: string; isArchived: boolean } }) => {
        const row = { id: `elc-${seq++}`, ...data }
        emptyState.leaseContracts.push(row)
        return row
      },
      update: async ({ where, data }: { where: { id: string }; data: Partial<{ status: string; isArchived: boolean }> }) => {
        const row = emptyState.leaseContracts.find((c) => c.id === where.id)!
        Object.assign(row, data)
        return row
      },
    },
    leaseContractPremise: {
      findUnique: async () => null,
      upsert: async ({ create }: { create: { leaseContractId: string; premiseId: string } }) => {
        const row = { id: `elcp-${seq++}`, ...create }
        emptyState.leaseContractPremises.push(row)
        return row
      },
      create: async ({ data }: { data: { leaseContractId: string; premiseId: string } }) => {
        const row = { id: `elcp-${seq++}`, ...data }
        emptyState.leaseContractPremises.push(row)
        return row
      },
    },
  }
  const fresh = await runSetup30K6(emptyDbMock as never, { apply: true })
  assert.deepEqual(fresh.counterparties.map((c) => c.action), ["create", "create"])
  assert.deepEqual(createdKinds, ["LEGAL", "LEGAL"])
})

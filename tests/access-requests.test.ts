import assert from "node:assert/strict"
import test from "node:test"
import { assertCanAccess, canAccess, overrideResourceForTest, registerResource } from "../lib/access/policy"
import { canManageRequest, canSeeRequest, loadRequestScope, requestWhereForScope, type RequestScope } from "../lib/access/requests"

const narrowed = (ids: string[] = []): RequestScope => ({ managedDepartmentIds: ids, narrowEmployees: true })
const lineOne: RequestScope = { managedDepartmentIds: [], narrowEmployees: false }
const req = (over: Partial<{ authorId: string; assignedToId: string | null; departmentId: string | null; isPlanned: boolean }> = {}) => ({
  authorId: "tenant-1",
  assignedToId: null,
  departmentId: null,
  isPlanned: false,
  ...over,
})
const actor = (role: string, id = "u1", departmentId: string | null = null) => ({ id, role, departmentId })

test("filter and in-memory check agree for every role", () => {
  assert.deepEqual(requestWhereForScope(actor("ADMIN"), narrowed()), {})
  assert.deepEqual(requestWhereForScope(actor("TENANT"), narrowed()), { authorId: "u1", isPlanned: false })
  assert.deepEqual(requestWhereForScope(actor("EMPLOYEE"), lineOne), {})
  assert.deepEqual(requestWhereForScope(actor("EMPLOYEE"), narrowed()), { OR: [{ assignedToId: "u1" }] })
  assert.deepEqual(requestWhereForScope(actor("DEPT_HEAD"), narrowed(["d1"])), {
    OR: [
      { assignedToId: "u1" },
      { departmentId: { in: ["d1"] } },
      { authorId: "u1" },
      { assignedTo: { is: { departmentId: { in: ["d1"] } } } },
    ],
  })
  assert.deepEqual(requestWhereForScope(actor("CONTRACT_OFFICER", "u1", "dc"), lineOne), {
    OR: [{ assignedToId: "u1" }, { authorId: "u1" }, { status: "ON_APPROVAL" }, { departmentId: { in: ["dc"] } }],
  })
  assert.deepEqual(requestWhereForScope(actor("LEAD"), narrowed()), { id: { in: [] } })

  assert.equal(canSeeRequest(actor("DEPT_HEAD"), req({ departmentId: "d1" }), narrowed(["d1"])), true)
  assert.equal(canSeeRequest(actor("DEPT_HEAD"), req({ departmentId: "d2" }), narrowed(["d1"])), false)
  assert.equal(canSeeRequest(actor("DEPT_HEAD"), req({ assignedToId: "u1", departmentId: "d2" }), narrowed(["d1"])), true)
  assert.equal(canSeeRequest(actor("CONTRACT_OFFICER", "u1", "dc"), req({ departmentId: "dc" }), lineOne), true)
  assert.equal(canSeeRequest(actor("CONTRACT_OFFICER", "u1", "dc"), req({ departmentId: "d2" }), lineOne), false)
  assert.equal(canSeeRequest(actor("CONTRACT_OFFICER", "u1", "dc"), req({ authorId: "u1" }), lineOne), true)
  assert.equal(canSeeRequest(actor("CONTRACT_OFFICER", "u1", "dc"), { ...req({ departmentId: "d2" }), status: "ON_APPROVAL" }, lineOne), true)
  assert.equal(canSeeRequest(actor("EMPLOYEE"), req(), lineOne), true)
  assert.equal(canSeeRequest(actor("EMPLOYEE"), req(), narrowed()), false)
  assert.equal(canSeeRequest(actor("EMPLOYEE"), req({ departmentId: "d1" }), narrowed(["d1"])), true, "deputy sees the department")
  assert.equal(canSeeRequest(actor("TENANT"), req({ authorId: "u1", isPlanned: true }), narrowed()), false)
  assert.equal(canSeeRequest(actor("LEAD"), req(), lineOne), false)
})

test("assigning: ADMIN, head or deputy of the request department; Stage 1 employee until the flag", () => {
  assert.equal(canManageRequest(actor("ADMIN"), { departmentId: null }, narrowed()), true)
  assert.equal(canManageRequest(actor("DEPT_HEAD"), { departmentId: "d1" }, narrowed(["d1"])), true)
  assert.equal(canManageRequest(actor("DEPT_HEAD"), { departmentId: null }, narrowed(["d1"])), false)
  assert.equal(canManageRequest(actor("CONTRACT_OFFICER", "u1", "dc"), { departmentId: "dc" }, lineOne), false)
  assert.equal(canManageRequest(actor("CONTRACT_OFFICER", "u1", "dc"), { departmentId: "dc" }, narrowed(["dc"])), false, "even as head of the department")
  assert.equal(canManageRequest(actor("EMPLOYEE"), { departmentId: null }, lineOne), true)
  assert.equal(canManageRequest(actor("EMPLOYEE"), { departmentId: null }, narrowed()), false)
})

test("scope loads managed departments only for staff and reads the departments flag", async () => {
  let calls = 0
  const managed = async () => {
    calls += 1
    return ["d1"]
  }
  assert.deepEqual(await loadRequestScope(actor("ADMIN"), { managedDepartmentIds: managed, env: {} }), { ...lineOne, paidWorkQueue: false })
  assert.deepEqual(await loadRequestScope(actor("TENANT"), { managedDepartmentIds: managed, env: {} }), { ...lineOne, paidWorkQueue: false })
  assert.equal(calls, 0)
  assert.deepEqual(
    await loadRequestScope(actor("DEPT_HEAD"), { managedDepartmentIds: managed, env: { UKETRO_FEATURE_DEPARTMENTS: "true" } }),
    { ...narrowed(["d1"]), paidWorkQueue: false },
  )
  assert.equal((await loadRequestScope(actor("CONTRACT_OFFICER"), { managedDepartmentIds: managed, env: { UKETRO_FEATURE_PAID_WORKS: "true" } })).paidWorkQueue, true)
})

test("CONTRACT_OFFICER sees the whole paid works queue only while the module is on (ТЗ 3.4.2, контракт 1.5)", () => {
  const officer = actor("CONTRACT_OFFICER", "u1", "dc")
  const queue: RequestScope = { ...lineOne, paidWorkQueue: true }
  assert.deepEqual(requestWhereForScope(officer, queue), {
    OR: [
      { assignedToId: "u1" },
      { authorId: "u1" },
      { status: "ON_APPROVAL" },
      { paidWorkStatus: { in: ["PENDING", "AWAITING_PAYMENT", "APPROVED_BEFORE_PAYMENT"] } },
      { departmentId: { in: ["dc"] } },
    ],
  })
  for (const paidWorkStatus of ["PENDING", "AWAITING_PAYMENT", "APPROVED_BEFORE_PAYMENT"]) {
    const foreign = { ...req({ departmentId: "d2" }), status: "ACCEPTED", paidWorkStatus }
    assert.equal(canSeeRequest(officer, foreign, queue), true, paidWorkStatus)
    assert.equal(canSeeRequest(officer, foreign, lineOne), false, `${paidWorkStatus} with the module off`)
    assert.equal(canSeeRequest(actor("DEPT_HEAD", "u1", "dc"), foreign, { ...narrowed(["dc"]), paidWorkQueue: true }), false, "only the contract department")
  }
  for (const paidWorkStatus of ["NOT_REQUIRED", "APPROVED_PAID", "DECLINED"]) {
    assert.equal(canSeeRequest(officer, { ...req({ departmentId: "d2" }), status: "ACCEPTED", paidWorkStatus }, queue), false, paidWorkStatus)
  }
})

test("policy: invisible → 404, visible but not allowed → 403, unknown kind only for ADMIN", async () => {
  registerResource("test-thing", async (who, id, action) => {
    if (id !== "t1") return "not_found"
    if (who.role === "TENANT") return "not_found"
    return action === "view" ? "allow" : "forbidden"
  })
  assert.throws(() => registerResource("test-thing", async () => "allow"), /уже зарегистрирован/)
  const staff = { id: "u1", role: "EMPLOYEE" as const, departmentId: null }
  await assertCanAccess(staff, { kind: "test-thing", id: "t1", action: "view" })
  await assert.rejects(assertCanAccess(staff, { kind: "test-thing", id: "t1", action: "delete" }), (error: { status: number }) => error.status === 403)
  await assert.rejects(
    assertCanAccess({ ...staff, role: "TENANT" }, { kind: "test-thing", id: "t1", action: "view" }),
    (error: { status: number }) => error.status === 404,
  )
  await assert.rejects(assertCanAccess(staff, { kind: "test-thing", id: "t2", action: "view" }), (error: { status: number }) => error.status === 404)
  assert.equal(await canAccess(staff, { kind: "no-such-kind", id: "x", action: "view" }), false)
  assert.equal(await canAccess({ ...staff, role: "ADMIN" }, { kind: "no-such-kind", id: "x", action: "view" }), true)
  overrideResourceForTest("test-thing", null)
})

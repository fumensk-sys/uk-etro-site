import assert from "node:assert/strict"
import test from "node:test"
import { z } from "zod"
import { conflict } from "../lib/api/errors"
import { MAX_PAGE, pageResult, parsePagination } from "../lib/api/pagination"
import { enforceRateLimit } from "../lib/api/rate-limit"
import { parseJson, parseQuery } from "../lib/api/validation"
import { createWithAuth, createWithPublic, type Actor } from "../lib/api/with-auth"

const admin: Actor = {
  id: "u1",
  role: "ADMIN",
  email: "a@x",
  firstName: "А",
  lastName: "Б",
  departmentId: null,
  sessionId: "s1",
}
const ctx = { params: Promise.resolve({ id: "7" }) }
const noParams = { params: Promise.resolve({} as Record<string, never>) }
const req = (body?: unknown, url = "http://localhost/api/x") =>
  new Request(url, body === undefined ? {} : { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) })

test("withAuth: flag, session, role, params and no-store", async () => {
  const handler = async ({ actor, params }: { actor: Actor; params: { id: string } }) =>
    Response.json({ actor: actor.id, id: params.id })
  const off = createWithAuth({ env: {}, loadActor: async () => admin })(handler, { capability: "audit" })
  assert.equal((await off(req(), ctx)).status, 404)

  const anon = createWithAuth({ loadActor: async () => null })(handler)
  const anonRes = await anon(req(), ctx)
  assert.equal(anonRes.status, 401)
  assert.equal((await anonRes.json()).code, "UNAUTHORIZED")

  const employee = createWithAuth({ loadActor: async () => ({ ...admin, role: "EMPLOYEE" }) })(handler, { roles: ["ADMIN"] })
  assert.equal((await employee(req(), ctx)).status, 404)

  const ok = await createWithAuth({ loadActor: async () => admin })(handler, { roles: ["ADMIN"] })(req(), ctx)
  assert.equal(ok.status, 200)
  assert.deepEqual(await ok.json(), { actor: "u1", id: "7" })
  assert.equal(ok.headers.get("cache-control"), "no-store")
})

test("withAuth: ApiError keeps its status, unexpected error is 500 INTERNAL without details", async () => {
  const wrap = createWithAuth({ loadActor: async () => admin })
  const known = await wrap(async () => {
    throw conflict("Заявка уже изменена.", "STATE_CONFLICT")
  })(req(), noParams)
  assert.equal(known.status, 409)
  assert.deepEqual(await known.json(), { error: "Заявка уже изменена.", code: "STATE_CONFLICT" })

  const originalWrite = process.stdout.write.bind(process.stdout)
  const lines: string[] = []
  process.stdout.write = ((chunk: string) => {
    lines.push(String(chunk))
    return true
  }) as typeof process.stdout.write
  try {
    const crash = await wrap(async () => {
      throw new Error("db password=secret failed for ivan@example.test")
    })(req(), noParams)
    assert.equal(crash.status, 500)
    const body = await crash.json()
    assert.equal(body.code, "INTERNAL")
    assert.doesNotMatch(JSON.stringify(body), /secret|ivan/)
  } finally {
    process.stdout.write = originalWrite
  }
  assert.ok(lines.some((line) => line.includes("[email]")))
  assert.ok(!lines.some((line) => line.includes("ivan@example.test")))
})

test("withPublic: flag and rate limit by client address", async () => {
  const handler = async () => Response.json({ ok: true })
  assert.equal((await createWithPublic({ env: {} })(handler, { capability: "inquiries" })(req(), noParams)).status, 404)
  const limited = createWithPublic({
    env: {},
    consumeRateLimit: async () => ({ allowed: false, retryAfterSeconds: 9 }),
  })(handler, { rateLimit: { scope: "feedback-ip", limit: 5, windowSeconds: 900 } })
  const res = await limited(req(), noParams)
  assert.equal(res.status, 429)
  assert.equal(res.headers.get("retry-after"), "9")
})

test("parseJson and parseQuery answer 400 VALIDATION_ERROR with field list", async () => {
  const schema = z.object({ name: z.string().min(2) }).strict()
  assert.deepEqual(await parseJson(req({ name: "Ок" }), schema), { name: "Ок" })
  await assert.rejects(parseJson(req("not json"), schema), (error: { status: number; code: string }) =>
    error.status === 400 && error.code === "VALIDATION_ERROR")
  await assert.rejects(parseJson(req({ name: "x", extra: 1 }), schema), (error: { details: unknown[] }) =>
    Array.isArray(error.details) && error.details.length > 0)
  const query = z.object({ status: z.enum(["NEW", "DONE"]) })
  assert.deepEqual(parseQuery(req(undefined, "http://x/api?status=NEW"), query), { status: "NEW" })
  assert.throws(() => parseQuery(req(undefined, "http://x/api?status=X"), query), /Проверьте/)
})

test("pagination defaults to 20, caps at 100 and ignores garbage", () => {
  assert.deepEqual(parsePagination(req(undefined, "http://x/api")), { page: 1, pageSize: 20, skip: 0, take: 20 })
  assert.deepEqual(parsePagination(req(undefined, "http://x/api?page=3&pageSize=500")), { page: 3, pageSize: 100, skip: 200, take: 100 })
  assert.deepEqual(parsePagination(req(undefined, "http://x/api?page=-1&pageSize=abc")).page, 1)
  // page=1e19 давал skip вне int64 и 500 от Prisma: страница ограничена, skip остаётся в int32.
  for (const page of ["1e19", "9007199254740993", "1000001"]) {
    const huge = parsePagination(req(undefined, `http://x/api?page=${page}&pageSize=100`))
    assert.deepEqual(huge, { page: MAX_PAGE, pageSize: 100, skip: (MAX_PAGE - 1) * 100, take: 100 })
    assert.ok(Number.isSafeInteger(huge.skip) && huge.skip <= 2_147_483_647)
  }
  assert.equal(parsePagination(req(undefined, "http://x/api?page=1.5&pageSize=Infinity")).page, 1)
  assert.equal(parsePagination(req(undefined, "http://x/api?page=1.5&pageSize=Infinity")).pageSize, 20)
  assert.deepEqual(pageResult([1], 41, { page: 2, pageSize: 20, skip: 20, take: 20 }), { items: [1], total: 41, page: 2, pageSize: 20 })
})

test("enforceRateLimit throws 429 with Retry-After", async () => {
  await enforceRateLimit({ scope: "mutation", key: "k", limit: 1, windowSeconds: 60 }, async () => ({ allowed: true, retryAfterSeconds: 0 }))
  await assert.rejects(
    enforceRateLimit({ scope: "mutation", key: "k", limit: 1, windowSeconds: 60 }, async () => ({ allowed: false, retryAfterSeconds: 5 })),
    (error: { status: number; headers: Record<string, string> }) => error.status === 429 && error.headers["Retry-After"] === "5",
  )
})

import assert from "node:assert/strict"
import test from "node:test"
import { assertSeedAllowed } from "../prisma/seed"

const ok = { DATABASE_URL: "postgresql://u:p@127.0.0.1:5433/uk_etro_dev?schema=public", SEED_DEMO_PASSWORD: "local-demo-pass-12" }

test("dev seed runs only on _dev, _test, _ci, _e2e databases outside production", () => {
  for (const name of ["uk_etro_dev", "uk_etro_test", "uk_etro_ci", "uk_etro_e2e"]) {
    assert.equal(
      assertSeedAllowed({ ...ok, DATABASE_URL: `postgresql://u:p@localhost:5432/${name}` }).database,
      name,
    )
  }
  assert.throws(() => assertSeedAllowed({ ...ok, NODE_ENV: "production" }), /production/)
  assert.throws(() => assertSeedAllowed({ ...ok, DATABASE_URL: "postgresql://u:p@localhost/uk_etro" }), /_dev/)
  assert.throws(() => assertSeedAllowed({ ...ok, DATABASE_URL: "postgresql://u:p@localhost/uk_etro_dev_backup" }), /_dev/)
  assert.throws(() => assertSeedAllowed({ ...ok, DATABASE_URL: undefined }), /DATABASE_URL/)
  assert.throws(() => assertSeedAllowed({ ...ok, SEED_DEMO_PASSWORD: "short" }), /12/)
})

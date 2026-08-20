import assert from "node:assert/strict"
import { test } from "node:test"
import { readBootstrapAdminConfig } from "../lib/bootstrap-config"

test("bootstrap admin requires its password", () => {
  assert.throws(() => readBootstrapAdminConfig({ BOOTSTRAP_ADMIN_EMAIL: "admin@example.ru" }), /BOOTSTRAP_ADMIN_PASSWORD/)
})

test("bootstrap admin requires a first name", () => {
  assert.throws(
    () =>
      readBootstrapAdminConfig({
        BOOTSTRAP_ADMIN_EMAIL: "admin@example.ru",
        BOOTSTRAP_ADMIN_PASSWORD: "long-secret-password",
      }),
    /BOOTSTRAP_ADMIN_FIRST_NAME/,
  )
})

test("bootstrap admin requires a last name", () => {
  assert.throws(
    () =>
      readBootstrapAdminConfig({
        BOOTSTRAP_ADMIN_EMAIL: "admin@example.ru",
        BOOTSTRAP_ADMIN_PASSWORD: "long-secret-password",
        BOOTSTRAP_ADMIN_FIRST_NAME: "Елена",
      }),
    /BOOTSTRAP_ADMIN_LAST_NAME/,
  )
})

test("bootstrap admin requires a phone", () => {
  assert.throws(
    () =>
      readBootstrapAdminConfig({
        BOOTSTRAP_ADMIN_EMAIL: "admin@example.ru",
        BOOTSTRAP_ADMIN_PASSWORD: "long-secret-password",
        BOOTSTRAP_ADMIN_FIRST_NAME: "Елена",
        BOOTSTRAP_ADMIN_LAST_NAME: "Иванова",
      }),
    /BOOTSTRAP_ADMIN_PHONE/,
  )
})

test("bootstrap admin normalizes e-mail", () => {
  const config = readBootstrapAdminConfig({
    BOOTSTRAP_ADMIN_EMAIL: " Admin@Example.ru ",
    BOOTSTRAP_ADMIN_PASSWORD: "long-secret-password",
    BOOTSTRAP_ADMIN_FIRST_NAME: "Елена",
    BOOTSTRAP_ADMIN_LAST_NAME: "Иванова",
    BOOTSTRAP_ADMIN_PHONE: "+7 999 000-00-00",
  })
  assert.equal(config.email, "admin@example.ru")
})

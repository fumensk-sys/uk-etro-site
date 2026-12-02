import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import test from "node:test"
import { siteConfig } from "../lib/site-config"

test("public contacts expose both mailbox addresses", () => {
  assert.equal(siteConfig.email, "arenda@uketro.ru")
  assert.equal(siteConfig.emailHref, "mailto:arenda@uketro.ru")
  assert.equal(siteConfig.emailSecondary, "info@uketro.ru")
  const contacts = readFileSync(join(process.cwd(), "app/contacts/contacts-client.tsx"), "utf8")
  assert.match(contacts, /\/api\/feedback/)
  assert.match(contacts, /10000/)
  assert.match(contacts, /emailSecondary/)
})

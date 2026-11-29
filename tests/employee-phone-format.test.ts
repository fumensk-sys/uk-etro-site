import assert from "node:assert/strict"
import test from "node:test"
import { formatPhoneRu } from "../components/employee/task-parts"

test("russian numbers are shown as +7 (XXX) XXX-XX-XX", () => {
  assert.equal(formatPhoneRu("+7 900 000-00-03"), "+7 (900) 000-00-03")
  assert.equal(formatPhoneRu("+79000000003"), "+7 (900) 000-00-03")
  assert.equal(formatPhoneRu("8 (913) 555-12-34"), "+7 (913) 555-12-34")
  assert.equal(formatPhoneRu("89135551234"), "+7 (913) 555-12-34")
})

test("unrecognised formats are shown as is", () => {
  assert.equal(formatPhoneRu("+375 29 123-45-67"), "+375 29 123-45-67")
  assert.equal(formatPhoneRu("383 200-10-10"), "383 200-10-10")
  assert.equal(formatPhoneRu("  +7 900  "), "+7 900")
})

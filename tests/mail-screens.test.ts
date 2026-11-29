import assert from "node:assert/strict"
import test from "node:test"
import { attachmentUnavailable, groupThreads, reasonText, type MailListItem } from "../components/mail/mail-shared"
import { getStage1NavItems } from "../lib/role-policy"

const hrefs = (role: Parameters<typeof getStage1NavItems>[0], options: Parameters<typeof getStage1NavItems>[1]) =>
  getStage1NavItems(role, options).map((item) => item.href)

test("mail, counterparties and connector menu items follow flags and roles", () => {
  const all = { mail: true, counterparties: true, connector: true }
  const admin = hrefs("ADMIN", all)
  assert.ok(admin.indexOf("/admin/counterparties") === admin.indexOf("/admin/contracts") + 1)
  assert.ok(admin.includes("/admin/mail/queue") && admin.includes("/admin/connector"))

  const officer = hrefs("CONTRACT_OFFICER", all)
  assert.ok(officer.includes("/admin/counterparties") && officer.includes("/admin/mail/queue"))
  assert.equal(officer.includes("/admin/connector"), false)

  for (const role of ["DEPT_HEAD", "EMPLOYEE", "TENANT"] as const) {
    const list = hrefs(role, all)
    assert.equal(list.some((href) => href.startsWith("/admin/mail") || href === "/admin/counterparties" || href === "/admin/connector"), false, role)
  }
  assert.equal(hrefs("ADMIN", {}).some((href) => href === "/admin/mail/queue" || href === "/admin/connector"), false)
})

test("attachments are downloadable only when STORED and CLEAN; others get a clear reason", () => {
  assert.equal(attachmentUnavailable({ state: "STORED", scanStatus: "CLEAN", reason: null, downloadable: true }), null)
  assert.match(attachmentUnavailable({ state: "QUARANTINED", scanStatus: "INFECTED", reason: "INFECTED", downloadable: false }) ?? "", /карантин/)
  assert.match(attachmentUnavailable({ state: "AWAITING_UPLOAD", scanStatus: "NOT_SCANNED", reason: null, downloadable: false }) ?? "", /на проверке/)
  assert.match(attachmentUnavailable({ state: "REJECTED", scanStatus: "NOT_SCANNED", reason: "ARCHIVE", downloadable: false }) ?? "", /архивы не принимаются/)
  assert.match(attachmentUnavailable({ state: "STORED", scanStatus: "ERROR", reason: null, downloadable: false }) ?? "", /проверка не удалась/)
  assert.equal(reasonText("UNKNOWN_CODE"), "причина не указана")
})

test("list items with one subject collapse into a thread", () => {
  const item = (id: string, subject: string, attachmentsCount: number): MailListItem => ({
    id,
    subject,
    fromAddress: `${id}@example.test`,
    fromName: null,
    sentAt: null,
    receivedAt: "2026-11-20T00:00:00.000Z",
    direction: "INBOUND",
    triageStatus: "MATCHED",
    snippet: "",
    attachmentsCount,
    links: [],
  })
  const groups = groupThreads([item("a", "Акт сверки", 1), item("b", "акт сверки", 2), item("c", "Другая тема", 0)])
  assert.equal(groups.length, 2)
  assert.equal(groups[0].items.length, 2)
  assert.equal(groups[0].attachments, 3)
})

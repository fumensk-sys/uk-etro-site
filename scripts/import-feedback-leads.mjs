import { createReadStream } from "node:fs"
import { join } from "node:path"
import { createInterface } from "node:readline"
import { PrismaClient } from "@prisma/client"

const directory = process.env.FEEDBACK_DIR
if (!directory) {
  process.stdout.write("skip: FEEDBACK_DIR unset\n")
  process.exit(0)
}

const prisma = new PrismaClient()
const stream = createReadStream(join(directory, "feedback.jsonl"), { encoding: "utf8" })
const lines = createInterface({ input: stream, crlfDelay: Infinity })
let imported = 0
let skipped = 0
for await (const line of lines) {
  if (!line.trim()) continue
  let row
  try { row = JSON.parse(line) } catch { skipped += 1; continue }
  const importKey = String(row.receiptId ?? "").trim()
  if (!importKey) { skipped += 1; continue }
  const existing = await prisma.lead.findUnique({ where: { importKey }, select: { id: true } })
  if (existing) { skipped += 1; continue }
  const name = String(row.name ?? "").trim()
  const phone = String(row.phone ?? "").trim()
  if (!name || !phone) { skipped += 1; continue }
  await prisma.lead.create({
    data: {
      name,
      phone,
      email: String(row.email ?? "").trim() || null,
      comment: String(row.message ?? row.comment ?? "").trim() || null,
      consent: true,
      status: "NEW",
      importKey,
      createdAt: row.receivedAt ? new Date(row.receivedAt) : new Date(),
    },
  })
  imported += 1
}
process.stdout.write(`imported=${imported} skipped=${skipped}\n`)
await prisma.$disconnect()

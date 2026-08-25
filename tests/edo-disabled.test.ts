import assert from "node:assert/strict"
import { test } from "node:test"
import { NextRequest } from "next/server"
import { sendDocumentToSbis } from "../lib/edo-service"
import { POST as sbisWebhookPost } from "../app/api/webhooks/sbis/route"

async function withoutEnvironment<T>(
  name: string,
  run: () => Promise<T>,
): Promise<T> {
  const previous = process.env[name]
  delete process.env[name]

  try {
    return await run()
  } finally {
    if (previous === undefined) delete process.env[name]
    else process.env[name] = previous
  }
}

test("SBIS adapter cannot fabricate a document id", async () => {
  const result = await sendDocumentToSbis({
    documentFile: new Blob(["act"]),
    documentType: "ACT",
    counterpartyInn: "5401999727",
    counterpartyEmail: "test@example.ru",
  })

  assert.deepEqual(result, {
    success: false,
    error: "SBIS integration is not configured",
  })
})

test("SBIS webhook is unavailable when its secret is absent", async () => {
  const previousFeature = process.env.UKETRO_FEATURE_WEBHOOKS
  process.env.UKETRO_FEATURE_WEBHOOKS = "true"
  try {
  const response = await withoutEnvironment("SBIS_WEBHOOK_SECRET", () =>
    sbisWebhookPost(
      new NextRequest("http://localhost/api/webhooks/sbis", {
        method: "POST",
        body: JSON.stringify({ document_id: "document-1", status: "signed" }),
      }),
    ),
  )

  assert.equal(response.status, 503)
  assert.deepEqual(await response.json(), {
    error: "SBIS integration is not configured",
  })
  } finally {
    if (previousFeature === undefined) delete process.env.UKETRO_FEATURE_WEBHOOKS
    else process.env.UKETRO_FEATURE_WEBHOOKS = previousFeature
  }
})

test("SBIS webhook rejects an invalid signature when its secret is configured", async () => {
  const previous = process.env.SBIS_WEBHOOK_SECRET
  const previousFeature = process.env.UKETRO_FEATURE_WEBHOOKS
  process.env.SBIS_WEBHOOK_SECRET = "test-webhook-secret"
  process.env.UKETRO_FEATURE_WEBHOOKS = "true"

  try {
    const response = await sbisWebhookPost(
      new NextRequest("http://localhost/api/webhooks/sbis", {
        method: "POST",
        headers: { "X-Sbis-Signature": "invalid" },
        body: JSON.stringify({ document_id: "document-1", status: "signed" }),
      }),
    )

    assert.equal(response.status, 401)
    assert.deepEqual(await response.json(), { error: "Недействительная подпись." })
  } finally {
    if (previous === undefined) delete process.env.SBIS_WEBHOOK_SECRET
    else process.env.SBIS_WEBHOOK_SECRET = previous
    if (previousFeature === undefined) delete process.env.UKETRO_FEATURE_WEBHOOKS
    else process.env.UKETRO_FEATURE_WEBHOOKS = previousFeature
  }
})

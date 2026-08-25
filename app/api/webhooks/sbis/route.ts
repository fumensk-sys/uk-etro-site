import { NextRequest, NextResponse } from "next/server"
import {
  isSbisWebhookConfigured,
  SBIS_INTEGRATION_NOT_CONFIGURED,
  verifySbisWebhook,
} from "@/lib/edo-service"
import { requireCapability } from "@/lib/route-guards"

function unavailable() {
  return NextResponse.json(
    { error: SBIS_INTEGRATION_NOT_CONFIGURED },
    { status: 503 },
  )
}

/**
 * The endpoint stays intentionally unavailable until a real СБИС processor is
 * delivered. It still rejects unsigned traffic when a webhook secret is set.
 */
export async function POST(request: NextRequest) {
  const disabled = requireCapability("webhooks")
  if (disabled) return disabled

  if (!isSbisWebhookConfigured()) return unavailable()

  const body = await request.text()
  const signature = request.headers.get("X-Sbis-Signature") ?? ""

  if (!verifySbisWebhook(signature, body)) {
    return NextResponse.json(
      { error: "Недействительная подпись." },
      { status: 401 },
    )
  }

  return unavailable()
}

export async function GET() {
  const disabled = requireCapability("webhooks")
  if (disabled) return disabled

  return unavailable()
}

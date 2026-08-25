import { NextResponse } from "next/server"

export async function PATCH() {
  return NextResponse.json(
    { error: "FEATURE_DISABLED", feature: "leads" },
    { status: 404, headers: { "Cache-Control": "no-store" } },
  )
}

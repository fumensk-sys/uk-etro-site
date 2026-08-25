import { NextResponse } from "next/server"

export async function POST(_request?: Request) {
  return NextResponse.json(
    { error: "FEATURE_DISABLED", feature: "register" },
    { status: 404, headers: { "Cache-Control": "no-store" } },
  )
}

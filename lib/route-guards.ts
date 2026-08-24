import { NextResponse } from "next/server"
import { getCapability, type Capability } from "./capabilities"

export function requireCapability(
  name: Capability,
  env: NodeJS.ProcessEnv | Record<string, string | undefined> = process.env,
): NextResponse | null {
  if (getCapability(name, env).enabled) {
    return null
  }

  return NextResponse.json(
    { error: "FEATURE_DISABLED", feature: name },
    {
      status: 404,
      headers: {
        "Cache-Control": "no-store",
      },
    },
  )
}

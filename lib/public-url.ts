function getFirstHeaderValue(value: string | null | undefined) {
  if (!value) return null
  return value.split(",")[0]?.trim() || null
}

export function getPublicOrigin(request: Request) {
  const headers = request.headers
  const forwardedProto = getFirstHeaderValue(headers.get("x-forwarded-proto"))
  const forwardedHost = getFirstHeaderValue(headers.get("x-forwarded-host"))
  const host = forwardedHost || getFirstHeaderValue(headers.get("host"))

  if (!host) {
    return new URL(request.url).origin
  }

  const protocol =
    forwardedProto || (new URL(request.url).protocol === "https:" ? "https" : "http")

  return `${protocol}://${host}`
}


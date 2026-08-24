export function getConfiguredPublicOrigin(env: NodeJS.ProcessEnv = process.env): string {
  const raw = env.APP_BASE_URL?.trim()
  if (!raw) {
    throw new Error("APP_BASE_URL is not set")
  }

  return new URL(raw).origin
}

export function getPublicOrigin(_request?: Request, env: NodeJS.ProcessEnv = process.env): string {
  return getConfiguredPublicOrigin(env)
}

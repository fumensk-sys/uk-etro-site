export type RateLimitRepository = {
  increment(input: { scope: string; keyHash: string; windowStart: Date }): Promise<number>
}

export function createMemoryRateLimitRepository(): RateLimitRepository {
  const rows = new Map<string, number>()

  return {
    async increment({ scope, keyHash, windowStart }) {
      const key = `${scope}:${keyHash}:${windowStart.toISOString()}`
      const next = (rows.get(key) ?? 0) + 1
      rows.set(key, next)
      return next
    },
  }
}

function getPrisma() {
  return require("../prisma").prisma as {
    rateLimitBucket: {
      upsert(args: {
        where: { scope_keyHash_windowStart: { scope: string; keyHash: string; windowStart: Date } }
        create: { scope: string; keyHash: string; windowStart: Date; count: number }
        update: { count: { increment: number } }
      }): Promise<{ count: number }>
    }
  }
}

export function createPrismaRateLimitRepository(): RateLimitRepository {
  return {
    async increment({ scope, keyHash, windowStart }) {
      const row = await getPrisma().rateLimitBucket.upsert({
        where: { scope_keyHash_windowStart: { scope, keyHash, windowStart } },
        create: { scope, keyHash, windowStart, count: 1 },
        update: { count: { increment: 1 } },
      })
      return row.count
    },
  }
}

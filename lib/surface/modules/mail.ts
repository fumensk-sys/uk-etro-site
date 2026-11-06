import type { RouteRule } from "../types"

// Маршруты модуля «mail». Владелец: чат 6. Формат — контракт платформы, раздел 8.
// /api/ingest/* — машинная поверхность коннектора Exchange: вне matcher proxy, проверки в withMachine.
export const routes: RouteRule[] = [
  { path: "/api/ingest/v1/messages", methods: ["POST"], access: "machine", capability: "ingest" },
  { path: "/api/ingest/v1/messages/lookup", methods: ["GET"], access: "machine", capability: "ingest" },
  { path: "/api/ingest/v1/blobs/:sha256", methods: ["PUT"], access: "machine", capability: "ingest" },
  { path: "/api/ingest/v1/heartbeat", methods: ["POST"], access: "machine", capability: "ingest" },
  { path: "/api/ingest/v1/errors", methods: ["POST"], access: "machine", capability: "ingest" },
]

import type { RouteRule } from "../types"

// Маршруты модуля ЭДО СБИС (Saby API), закрыты fail-closed под флагом UKETRO_FEATURE_EDO_SBIS.
// Персонал (ADMIN, CONTRACT_OFFICER) управляет синхронизацией, привязками и черновиками;
// проверка подключения — только ADMIN; арендатор (TENANT) видит строго документы своего контрагента.
export const routes: RouteRule[] = [
  { path: "/api/edo/status", methods: ["GET"], access: ["ADMIN", "CONTRACT_OFFICER"], capability: "edoSbis" },
  { path: "/api/edo/test-connection", methods: ["POST"], access: ["ADMIN"], capability: "edoSbis" },
  { path: "/api/edo/sync", methods: ["POST"], access: ["ADMIN", "CONTRACT_OFFICER"], capability: "edoSbis" },
  { path: "/api/edo/documents", methods: ["GET"], access: ["ADMIN", "CONTRACT_OFFICER", "TENANT"], capability: "edoSbis" },
  { path: "/api/edo/documents/send-draft", methods: ["POST"], access: ["ADMIN", "CONTRACT_OFFICER"], capability: "edoSbis" },
  { path: "/api/edo/documents/:id", methods: ["GET"], access: ["ADMIN", "CONTRACT_OFFICER", "TENANT"], capability: "edoSbis" },
  { path: "/api/edo/documents/:id/link", methods: ["PATCH"], access: ["ADMIN", "CONTRACT_OFFICER"], capability: "edoSbis" },
  { path: "/api/edo/documents/:id/attachments/:attachmentId", methods: ["GET"], access: ["ADMIN", "CONTRACT_OFFICER", "TENANT"], capability: "edoSbis" },
  { path: "/admin/edo", methods: ["GET"], access: ["ADMIN", "CONTRACT_OFFICER"], capability: "edoSbis" },
]

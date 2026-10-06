import type { RouteRule } from "../types"

// Маршруты модуля «employee». Владелец: чат 3. Формат — контракт платформы, раздел 8.
// Кабинет сотрудника (ТЗ 3.2): мастер и руководитель подразделения. Права на задание проверяет страница.
export const routes: RouteRule[] = [
  { path: "/employee/*", methods: ["GET"], access: ["EMPLOYEE", "DEPT_HEAD"], capability: "employeeCabinet" },
]

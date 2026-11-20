import type { RouteRule } from "../types"

// Маршруты модуля «employee». Владелец: чат 3. Формат — контракт платформы, раздел 8.
// Права на объект проверяют страницы и обработчики; здесь грубый фильтр по ролям.
export const routes: RouteRule[] = [
  // Кабинет сотрудника (ТЗ 3.2): мастер и руководитель подразделения.
  { path: "/employee/*", methods: ["GET"], access: ["EMPLOYEE", "DEPT_HEAD"], capability: "employeeCabinet" },
  // Действия исполнителя над своим заданием (ТЗ 3.2.2–3.2.5).
  { path: "/api/employee/tasks/:id/actions", methods: ["POST"], access: ["EMPLOYEE", "DEPT_HEAD"], capability: "employeeCabinet" },
  // Фото «до» и «после» и подпись принимающего к своему заданию (ТЗ 3.2.4, 3.2.5).
  { path: "/api/employee/tasks/:id/photos", methods: ["POST"], access: ["EMPLOYEE", "DEPT_HEAD"], capability: "employeeCabinet" },
  { path: "/api/employee/tasks/:id/photos/:photoId", methods: ["DELETE"], access: ["EMPLOYEE", "DEPT_HEAD"], capability: "employeeCabinet" },
  // Назначение и переназначение руководителем подразделения или замещающим (ТЗ 3.2.3).
  { path: "/api/employee/team/tasks/:id/assign", methods: ["POST"], access: ["EMPLOYEE", "DEPT_HEAD"], capability: "employeeCabinet" },
  // Возврат выполненного задания на доработку руководителем или замещающим (ТЗ 3.2.2).
  { path: "/api/employee/team/tasks/:id/return", methods: ["POST"], access: ["EMPLOYEE", "DEPT_HEAD"], capability: "employeeCabinet" },
  // Справочник видов работ (ТЗ 3.2.4): читает персонал УК, ведёт администратор.
  { path: "/admin/work-types", methods: ["GET"], access: ["ADMIN"], capability: "employeeCabinet" },
  { path: "/api/work-types", methods: ["GET"], access: ["ADMIN", "DEPT_HEAD", "CONTRACT_OFFICER", "EMPLOYEE"], capability: "employeeCabinet" },
  { path: "/api/work-types", methods: ["POST"], access: ["ADMIN"], capability: "employeeCabinet" },
  { path: "/api/work-types/:id", methods: ["PATCH"], access: ["ADMIN"], capability: "employeeCabinet" },
]

import type { RouteRule } from "../types"

// Маршруты модуля «requests». Владелец: чат 2. Формат — контракт платформы, раздел 8.
// Маршруты заявок Этапа 1 (список, карточка, комментарии, вложения, статус, оценка) остаются в
// lib/stage1-surface.ts; здесь — новые маршруты Этапа 2.
export const routes: RouteRule[] = [
  // Отмена с причиной через машину состояний: права проверяет transition() (автор-арендатор, пока
  // заявка новая или назначена; руководитель или замещающий подразделения заявки, ADMIN).
  { path: "/api/requests/:id/cancel", methods: ["POST"], access: "authenticated", capability: "helpdesk" },
  // Исполнители для форм назначения: сотрудники и руководители подразделения, без полного списка пользователей.
  { path: "/api/helpdesk/assignees", methods: ["GET"], access: ["ADMIN", "DEPT_HEAD"], capability: "helpdesk" },
  // Полное удаление тестовой/ошибочной заявки — только ADMIN; остальным 404.
  { path: "/api/requests/:id", methods: ["DELETE"], access: ["ADMIN"], capability: "helpdesk" },
]

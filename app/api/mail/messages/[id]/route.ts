import { mailRoutes } from "@/lib/mail/read/routes"
import { createAdminDeleteHandler } from "@/lib/admin-delete/handler"
import { deleteMailMessage } from "@/lib/mail/delete"

export const GET = mailRoutes.get
export const PATCH = mailRoutes.triage
export const DELETE = createAdminDeleteHandler({ capability: "mail", remove: deleteMailMessage })

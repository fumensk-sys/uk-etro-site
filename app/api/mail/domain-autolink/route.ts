import { mailRoutes } from "@/lib/mail/read/routes"

export const runtime = "nodejs"
export const GET = mailRoutes.listDomainAutolink
export const POST = mailRoutes.createDomainAutolink
export const PATCH = mailRoutes.updateDomainAutolink
export const DELETE = mailRoutes.deleteDomainAutolink

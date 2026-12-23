import { mailRoutes } from "@/lib/mail/read/routes"

export const runtime = "nodejs"
export const GET = mailRoutes.previewDomainAutolinkBackfill
export const POST = mailRoutes.runDomainAutolinkBackfill

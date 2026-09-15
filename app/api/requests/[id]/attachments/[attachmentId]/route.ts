import { createRequestAttachmentHandlers } from "@/lib/request-attachments"

export const runtime = "nodejs"

const handlers = createRequestAttachmentHandlers()

export const GET = handlers.GET

import { inquiryHandlers, inquiryUpdateHandler } from "@/lib/inquiries/production"
import { createAdminDeleteHandler } from "@/lib/admin-delete/handler"
import { deleteInquiry } from "@/lib/inquiries/delete"

export const GET = inquiryHandlers.GET_ONE
export const PATCH = inquiryUpdateHandler
export const DELETE = createAdminDeleteHandler({ capability: "inquiries", remove: deleteInquiry })

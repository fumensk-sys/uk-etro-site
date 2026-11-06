import { inquiryHandlers } from "@/lib/inquiries/production"

// Токен формы одноразовый и привязан ко времени выдачи: ответ не кэшируется.
export const dynamic = "force-dynamic"

export const GET = inquiryHandlers.GET_FORM_TOKEN

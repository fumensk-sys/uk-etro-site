import { meterRoutes } from "@/lib/billing/meters-routes"

// ТЗ 3.5.1: приборы помещения с последним показанием; ввод — POST /api/meters/<id>/readings.
export const GET = meterRoutes.premiseMeters

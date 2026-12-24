/**
 * HTTP-обработчики API приборов учёта (флаг METERS, поверхность lib/surface/modules/meters.ts).
 * Тонкий слой: права по роли и флаг — withAuth, разбор запроса — zod, сценарии — meters-service.
 * В тестах фабрика получает хранилище в памяти и актора без сессии.
 */

import { ApiError } from "@/lib/api/errors"
import { pageResult, parsePagination } from "@/lib/api/pagination"
import { parseJson, parseQuery } from "@/lib/api/validation"
import { createWithAuth, type Actor, type AppRole, type AuthDeps } from "@/lib/api/with-auth"
import { FILE_POLICIES, fileUrl, saveFile } from "@/lib/files"
import { getClientAddress } from "@/lib/security/request-security"
import { BILLING_VIEW_ROLES, METER_MANAGER_ROLES, METER_VIEW_ROLES, READING_SUBMIT_ROLES } from "./access"
import {
  consumptionQuerySchema,
  meterCreateSchema,
  meterEventCancelSchema,
  meterEventCreateSchema,
  meterListQuerySchema,
  meterSharesSchema,
  meterUpdateSchema,
  readingListQuerySchema,
  readingQueueQuerySchema,
  readingReviewSchema,
  readingSubmitSchema,
} from "./meters-schemas"
import * as service from "./meters-service"
import type { MeterStore } from "./meters-store"
import { createPrismaMeterStore, METER_PHOTO_OWNER_KIND } from "./meters-store-prisma"
import { CUSTOMER_TIME_ZONE, todayIn } from "./period"

export type SavePhoto = (input: { file: File; uploadedById: string; idempotencyKey?: string }) => Promise<{
  id: string
  originalName: string
  size: number
}>

export type MeterRouteDeps = AuthDeps & {
  store?: MeterStore
  now?: () => Date
  savePhoto?: SavePhoto
}

const savePhotoToStorage: SavePhoto = (input) =>
  saveFile({
    data: input.file,
    originalName: input.file.name || "photo",
    ownerKind: METER_PHOTO_OWNER_KIND,
    ownerId: null,
    purpose: "meter-reading-photo",
    uploadedById: input.uploadedById,
    policy: FILE_POLICIES.images,
    idempotencyKey: input.idempotencyKey,
  })

type IdParams = { id: string }

export function createMeterRoutes(deps: MeterRouteDeps = {}) {
  const withAuth = createWithAuth(deps)
  const clock = deps.now ?? (() => new Date())
  let store = deps.store
  const options = (roles: readonly AppRole[]) => ({ roles, capability: "meters" as const })

  function context(request: Request, actor: Actor): service.MetersContext {
    store ??= createPrismaMeterStore()
    return {
      store,
      actor,
      today: todayIn(CUSTOMER_TIME_ZONE, clock()),
      now: clock,
      meta: { ip: getClientAddress(request), userAgent: request.headers.get("user-agent") },
    }
  }

  return {
    listMeters: withAuth(async ({ request, actor }) => {
      const query = parseQuery(request, meterListQuerySchema)
      const page = parsePagination(request)
      const { items, total } = await service.listMeters(context(request, actor), query, page)
      return Response.json(pageResult(items, total, page))
    }, options(METER_VIEW_ROLES)),

    createMeter: withAuth(async ({ request, actor }) => {
      const input = await parseJson(request, meterCreateSchema)
      const meter = await service.createMeter(context(request, actor), input)
      return Response.json({ meter }, { status: 201 })
    }, options(METER_MANAGER_ROLES)),

    getMeter: withAuth<IdParams>(async ({ request, actor, params }) => {
      return Response.json(await service.getMeterCard(context(request, actor), params.id))
    }, options(METER_VIEW_ROLES)),

    updateMeter: withAuth<IdParams>(async ({ request, actor, params }) => {
      const patch = await parseJson(request, meterUpdateSchema)
      return Response.json({ meter: await service.updateMeter(context(request, actor), params.id, patch) })
    }, options(METER_MANAGER_ROLES)),

    setShares: withAuth<IdParams>(async ({ request, actor, params }) => {
      const input = await parseJson(request, meterSharesSchema)
      return Response.json({ meter: await service.setMeterShares(context(request, actor), params.id, input) })
    }, options(METER_MANAGER_ROLES)),

    listReadings: withAuth<IdParams>(async ({ request, actor, params }) => {
      const query = parseQuery(request, readingListQuerySchema)
      return Response.json(await service.listMeterReadings(context(request, actor), params.id, query))
    }, options(METER_VIEW_ROLES)),

    submitReading: withAuth<IdParams>(async ({ request, actor, params }) => {
      const input = await parseJson(request, readingSubmitSchema)
      const reading = await service.submitReading(context(request, actor), params.id, input)
      return Response.json({ reading }, { status: 201 })
    }, options(READING_SUBMIT_ROLES)),

    reviewReading: withAuth<IdParams & { readingId: string }>(async ({ request, actor, params }) => {
      const input = await parseJson(request, readingReviewSchema)
      const reading = await service.reviewReading(context(request, actor), params.id, params.readingId, input)
      return Response.json({ reading }, { status: input.action === "CORRECT" ? 201 : 200 })
    }, options(READING_SUBMIT_ROLES)),

    readingQueue: withAuth(async ({ request, actor }) => {
      const query = parseQuery(request, readingQueueQuerySchema)
      const page = parsePagination(request)
      const { items, total } = await service.listReadingQueue(context(request, actor), query, page)
      return Response.json(pageResult(items, total, page))
    }, options(BILLING_VIEW_ROLES)),

    consumption: withAuth<IdParams>(async ({ request, actor, params }) => {
      const { period } = parseQuery(request, consumptionQuerySchema)
      return Response.json(await service.meterConsumption(context(request, actor), params.id, period))
    }, options(METER_VIEW_ROLES)),

    listEvents: withAuth<IdParams>(async ({ request, actor, params }) => {
      return Response.json(await service.listMeterEvents(context(request, actor), params.id))
    }, options(METER_VIEW_ROLES)),

    createEvent: withAuth<IdParams>(async ({ request, actor, params }) => {
      const input = await parseJson(request, meterEventCreateSchema)
      const result = await service.createMeterEvent(context(request, actor), params.id, input)
      return Response.json(result, { status: 201 })
    }, options(METER_MANAGER_ROLES)),

    cancelEvent: withAuth<IdParams & { eventId: string }>(async ({ request, actor, params }) => {
      const { reason } = await parseJson(request, meterEventCancelSchema)
      return Response.json(await service.cancelMeterEvent(context(request, actor), params.id, params.eventId, reason))
    }, options(METER_MANAGER_ROLES)),

    /** Фото показания: сначала загрузка, затем photoFileId в показании (повтор по idempotencyKey). */
    uploadPhoto: withAuth(async ({ request, actor }) => {
      const form = await request.formData().catch(() => null)
      const file = form?.get("file")
      if (!(file instanceof File)) throw new ApiError(400, "FILE_REQUIRED", "Приложите фото показания в поле файла.")
      const key = form?.get("idempotencyKey")
      const saved = await (deps.savePhoto ?? savePhotoToStorage)({
        file,
        uploadedById: actor.id,
        idempotencyKey: typeof key === "string" && key ? key.slice(0, 100) : undefined,
      })
      return Response.json(
        { file: { id: saved.id, url: fileUrl(saved.id), originalName: saved.originalName, size: saved.size } },
        { status: 201 },
      )
    }, options(READING_SUBMIT_ROLES)),

    premiseMeters: withAuth<IdParams>(async ({ request, actor, params }) => {
      return Response.json(await service.premiseMeters(context(request, actor), params.id))
    }, options(METER_VIEW_ROLES)),
  }
}

export const meterRoutes = createMeterRoutes()

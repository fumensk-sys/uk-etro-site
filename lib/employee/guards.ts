import { ApiError } from "@/lib/api/errors"
import { registerTransitionGuard, type TransitionGuardContext } from "@/lib/requests/state-machine"
import { completionBlockedMessage, completionIssues, missingForCompletion } from "./actions"
import { countSavedPhotos } from "./photos-store"

/**
 * Проверка перехода complete для кабинета сотрудника (ТЗ 3.2.4, 3.2.5; контракт платформы, раздел 7).
 * Подключается строкой импорта в lib/requests/transition-guards.ts, поэтому действует в любом маршруте,
 * который завершает заявку через transition().
 *
 * В транзакции перехода: обязательные по виду работ фото «до» и «после» сохранены (незавершённая загрузка
 * записи не имеет и не считается); если передана подпись (payload.signatureId), она загружена этим
 * исполнителем к этой заявке и ещё не использована — тогда она привязывается к завершению ключом
 * payload.completionKey. Требование подписи при приёмке ставит маршрут кабинета.
 */

export async function completionGuard({ requestId, actor, payload, tx }: TransitionGuardContext): Promise<void> {
  const request = await tx.request.findUnique({
    where: { id: requestId },
    select: { workType: { select: { photosBeforeRequired: true, photosAfterRequired: true } } },
  })
  const counts = await countSavedPhotos(requestId, tx)
  const signatureId = typeof payload.signatureId === "string" && payload.signatureId ? payload.signatureId : null
  const signature = signatureId
    ? await tx.requestPhoto.findFirst({
        where: { id: signatureId, requestId, stage: "SIGNATURE", uploadedById: actor.id, completionKey: null },
        select: { id: true, fileId: true },
      })
    : null
  const signatureReady = signature
    ? Boolean(await tx.storedFile.findFirst({ where: { id: signature.fileId, status: "READY" }, select: { id: true } }))
    : false

  const missing = missingForCompletion(request?.workType ?? null, { ...counts, uploading: 0 }, { signature: signatureId !== null && !signatureReady })
  if (missing.length > 0) {
    throw new ApiError(422, "COMPLETION_BLOCKED", completionBlockedMessage(missing), completionIssues(missing))
  }
  if (signature && signatureReady) {
    const completionKey = typeof payload.completionKey === "string" && payload.completionKey ? payload.completionKey : signature.id
    await tx.requestPhoto.update({ where: { id: signature.id }, data: { completionKey } })
  }
}

let registered = false

export function registerEmployeeGuards(): void {
  if (registered) return
  registered = true
  registerTransitionGuard("complete", completionGuard)
}

registerEmployeeGuards()

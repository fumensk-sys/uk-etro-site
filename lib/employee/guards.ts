import { ApiError } from "@/lib/api/errors"
import { registerTransitionGuard, type TransitionGuardContext } from "@/lib/requests/state-machine"
import { completionBlockedMessage, completionIssues, missingForCompletion } from "./actions"
import { sameSigner } from "./photos"
import { countSavedPhotos, lockRequestForPhotos } from "./photos-store"

/**
 * Проверка перехода complete для кабинета сотрудника (ТЗ 3.2.4, 3.2.5; контракт платформы, раздел 7).
 * Подключается строкой импорта в lib/requests/transition-guards.ts, поэтому действует в любом маршруте,
 * который завершает заявку через transition().
 *
 * В транзакции перехода: обязательные по виду работ фото «до» и «после» сохранены (незавершённая загрузка
 * записи не имеет и не считается); после возврата на доработку есть хотя бы одно фото «после», снятое
 * после возврата (решение PM 06.11); если передана подпись (payload.signatureId), она загружена этим
 * исполнителем к этой заявке, ещё не использована и поставлена за того, кто указан в acceptedByName, —
 * тогда она привязывается к завершению ключом payload.completionKey. Требование подписи при приёмке
 * ставит маршрут кабинета.
 *
 * Сначала берётся блокировка строки заявки, та же, что у загрузки и удаления фото: иначе фото, убранное
 * между подсчётом и сменой статуса, оставило бы DONE без обязательного фото. Если под блокировкой статус
 * или исполнитель уже не те, что прочитала transition(), заявку изменил параллельный запрос: ответ тот же,
 * что дала бы сама машина состояний (409 STATE_CONFLICT), а не «нужна подпись» от уже привязанной подписи.
 */

export async function completionGuard({ requestId, actor, request: read, payload, tx }: TransitionGuardContext): Promise<void> {
  const locked = await lockRequestForPhotos(tx, requestId)
  if (!locked || locked.status !== read.status || locked.assignedToId !== read.assignedToId) {
    throw new ApiError(409, "STATE_CONFLICT", "Заявку только что изменил кто-то другой. Обновите страницу.")
  }
  const request = await tx.request.findUnique({
    where: { id: requestId },
    select: { workType: { select: { photosBeforeRequired: true, photosAfterRequired: true } } },
  })
  const counts = await countSavedPhotos(requestId, tx)
  const signatureId = typeof payload.signatureId === "string" && payload.signatureId ? payload.signatureId : null
  const signature = signatureId
    ? await tx.requestPhoto.findFirst({
        where: { id: signatureId, requestId, stage: "SIGNATURE", uploadedById: actor.id, completionKey: null },
        select: { id: true, fileId: true, signerName: true },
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
    if (!sameSigner(signature.signerName, payload.acceptedByName)) {
      const message = signature.signerName
        ? `Подпись поставлена за «${signature.signerName}», а принимающий указан другой. Попросите принимающего расписаться заново.`
        : "Подпись поставлена без имени принимающего. Попросите принимающего расписаться заново."
      throw new ApiError(422, "SIGNATURE_MISMATCH", message, [{ path: "signature", message }])
    }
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

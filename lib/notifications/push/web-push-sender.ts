/** Отправка через пакет `web-push` (VAPID, шифрование aes128gcm). */
import webpush, { WebPushError } from "web-push"
import { PUSH_TTL_SECONDS, type VapidConfig } from "./config"
import { PushSendError, type PushSender } from "./sender"

export function createWebPushSender(config: VapidConfig): PushSender {
  return async (target, payload) => {
    try {
      await webpush.sendNotification(
        { endpoint: target.endpoint, keys: { p256dh: target.p256dh, auth: target.auth } },
        JSON.stringify(payload),
        {
          vapidDetails: { subject: config.subject, publicKey: config.publicKey, privateKey: config.privateKey },
          TTL: PUSH_TTL_SECONDS,
          urgency: "normal",
          timeout: 15_000,
        },
      )
    } catch (error) {
      if (error instanceof WebPushError) throw new PushSendError(error.statusCode, `PUSH_${error.statusCode}`)
      const code = error && typeof error === "object" && typeof (error as { code?: unknown }).code === "string"
        ? (error as { code: string }).code
        : "PUSH_SEND_FAILED"
      throw new PushSendError(null, code.slice(0, 60))
    }
  }
}

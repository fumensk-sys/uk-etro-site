#!/usr/bin/env node
import { setTimeout as sleep } from "node:timers/promises"
import { loadConfig, readSecret, type ConnectorConfig } from "./config.js"
import { Connector } from "./connector.js"
import { createEwsClient } from "./ews/client.js"
import { startMockEws } from "./ews/mock-server.js"
import { jsonLogger } from "./log.js"
import { createPlatformClient, parseHmacSecret } from "./platform/client.js"
import { Queue } from "./queue.js"
import { createNodemailerSender, RateLimiter, relayOnce, type SmtpSender } from "./relay.js"
import { commandScanner, notScanned } from "./scan.js"
import { assertTlsVerificationEnabled, normalizeFingerprint, pemSha256 } from "./tls.js"

// Команды службы (README, раздел «Эксплуатация»):
//   run           — основной цикл: синхронизация, отправка, relay писем, heartbeat
//   status        — состояние очереди, источников и relay
//   errors        — открытые ошибки
//   retry         — вернуть ошибочные элементы в обработку
//   check-config  — проверить конфигурацию, секреты и соответствие caFile закреплённому отпечатку
//   mock-ews      — мок EWS на 127.0.0.1 для отладки

function usage(): never {
  process.stderr.write("Использование: exchange-connector <run|status|errors|retry|check-config> --config <файл>\n       exchange-connector mock-ews [--port 8443]\n")
  process.exit(2)
}

function option(name: string): string | undefined {
  const index = process.argv.indexOf(name)
  return index >= 0 ? process.argv[index + 1] : undefined
}

function platformClient(config: ConnectorConfig) {
  return createPlatformClient({
    baseUrl: config.platform.baseUrl,
    token: readSecret(config.platform.tokenFile),
    timeoutMs: config.platform.timeoutMs,
    caFile: config.platform.caFile,
    tlsPinSha256: config.platform.tlsPinSha256,
    hmac: config.platform.hmacKeyFile
      ? { keyId: config.platform.hmacKeyId ?? config.connectorId, secret: parseHmacSecret(readSecret(config.platform.hmacKeyFile)) }
      : undefined,
  })
}

function build(config: ConnectorConfig) {
  const queue = new Queue(config.queue.path)
  const ews = createEwsClient({
    url: config.ews.url,
    authMode: config.ews.authMode,
    username: config.ews.username,
    domain: config.ews.domain,
    password: readSecret(config.ews.passwordFile),
    mailbox: config.ews.mailbox,
    folder: config.ews.folder,
    pageSize: config.ews.pageSize,
    timeoutMs: config.ews.timeoutMs,
    tls: { caFile: config.ews.caFile, pinSha256: config.ews.tlsPinSha256, servername: config.ews.servername },
  })
  const platform = platformClient(config)
  const scanner = config.scan.mode === "command" ? commandScanner(config.scan) : notScanned
  return { queue, platform, connector: new Connector({ config, queue, ews, platform, scanner, log: jsonLogger }) }
}

async function buildSenders(config: ConnectorConfig): Promise<SmtpSender[]> {
  const senders: SmtpSender[] = []
  for (const route of config.relay?.routes ?? []) {
    senders.push(await createNodemailerSender(route, route.auth.mode === "ntlm" ? readSecret(route.auth.passwordFile) : null))
  }
  return senders
}

async function run(config: ConnectorConfig): Promise<void> {
  const { queue, platform, connector } = build(config)
  const relay = config.relay?.enabled ? config.relay : null
  const senders = relay ? await buildSenders(config) : []
  const limiter = new RateLimiter(relay?.ratePerMinute ?? 30)
  const controller = new AbortController()
  for (const signal of ["SIGTERM", "SIGINT"] as const) process.once(signal, () => controller.abort())
  jsonLogger("info", "service.started", { connectorId: config.connectorId, scan: config.scan.mode, ewsAuth: config.ews.authMode, relay: Boolean(relay), hmac: Boolean(config.platform.hmacKeyFile) })
  if (config.scan.mode === "none") jsonLogger("warn", "scan.disabled", { note: "Вложения не проверяются и не передаются" })
  if (!config.platform.hmacKeyFile) jsonLogger("warn", "platform.hmac_disabled", { note: "Запросы не подписаны: в production платформа их не примет" })
  let lastReport = 0
  let lastMailSync = 0
  let relayBlocked = false
  while (!controller.signal.aborted) {
    try {
      if (Date.now() - lastMailSync >= config.pollSeconds * 1000) {
        await connector.syncOnce()
        await connector.processDue()
        lastMailSync = Date.now()
      }
      if (relay && !relayBlocked) {
        const result = await relayOnce({ platform, queue, senders, policy: relay, limiter, batchSize: relay.batchSize, log: jsonLogger })
        relayBlocked = result.blocked
        queue.pruneRelay()
      }
      if (Date.now() - lastReport >= config.heartbeatSeconds * 1000) {
        await connector.report()
        lastReport = Date.now()
      }
    } catch (error) {
      jsonLogger("error", "service.cycle_failed", { message: error instanceof Error ? error.message : "unknown" })
    }
    const pause = Math.min(config.pollSeconds, relay ? relay.pollSeconds : config.pollSeconds) * 1000
    await sleep(pause, undefined, { signal: controller.signal }).catch(() => undefined)
  }
  await connector.report(true).catch(() => undefined)
  for (const sender of senders) sender.close()
  queue.close()
  jsonLogger("info", "service.stopped")
}

function checkPins(label: string, caFile: string | undefined, pins: string[]): string {
  if (!caFile) return pins.length ? `${label}: закрепление ${pins.length} отпечатк(а), цепочка — системные корни` : `${label}: системные корни, без закрепления`
  const actual = pemSha256(caFile)
  if (pins.length && !pins.map(normalizeFingerprint).includes(actual)) {
    throw new Error(`${label}: сертификат в ${caFile} (SHA-256 ${actual}) не совпадает с закреплённым отпечатком`)
  }
  return `${label}: caFile SHA-256 ${actual}${pins.length ? " — совпадает с закреплением" : " (закрепление не задано)"}`
}

async function main(): Promise<void> {
  assertTlsVerificationEnabled()
  const command = process.argv[2]
  if (command === "mock-ews") {
    const mock = await startMockEws({ username: "connector", password: "mock-password", port: Number(option("--port") ?? 0) })
    process.stdout.write(`Мок EWS: ${mock.url} (учётная запись connector / mock-password; Basic или NTLM)\n`)
    return
  }
  const file = option("--config")
  if (!command || !file) usage()
  const config = loadConfig(file)
  switch (command) {
    case "check-config": {
      readSecret(config.platform.tokenFile)
      readSecret(config.ews.passwordFile)
      if (config.platform.hmacKeyFile) parseHmacSecret(readSecret(config.platform.hmacKeyFile))
      const lines = [
        checkPins("EWS", config.ews.caFile, config.ews.tlsPinSha256),
        checkPins("Платформа", config.platform.caFile, config.platform.tlsPinSha256),
      ]
      for (const route of config.relay?.routes ?? []) {
        if (route.auth.mode === "ntlm") readSecret(route.auth.passwordFile)
        if (route.starttls === "required") lines.push(checkPins(`SMTP ${route.name}`, route.caFile, route.tlsPinSha256))
        else lines.push(`SMTP ${route.name}: без TLS (только внутренняя сеть)`)
      }
      process.stdout.write(`Конфигурация ${config.connectorId} в порядке, секреты читаются.\n${lines.map((line) => `  ${line}`).join("\n")}\n`)
      return
    }
    case "status": {
      const queue = new Queue(config.queue.path)
      process.stdout.write(`${JSON.stringify({ queue: queue.counts(), sources: queue.sources(), relay: queue.relayCounts() }, null, 2)}\n`)
      queue.close()
      return
    }
    case "errors": {
      const queue = new Queue(config.queue.path)
      process.stdout.write(`${JSON.stringify(queue.openErrors(), null, 2)}\n`)
      queue.close()
      return
    }
    case "retry": {
      const queue = new Queue(config.queue.path)
      process.stdout.write(`Возвращено в обработку: ${queue.retryFailed()}\n`)
      queue.close()
      return
    }
    case "run":
      return run(config)
    default:
      usage()
  }
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`)
  process.exit(1)
})

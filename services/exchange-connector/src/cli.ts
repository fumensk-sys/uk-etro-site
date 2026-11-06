#!/usr/bin/env node
import { setTimeout as sleep } from "node:timers/promises"
import { loadConfig, readSecret, type ConnectorConfig } from "./config.js"
import { Connector } from "./connector.js"
import { createEwsClient } from "./ews/client.js"
import { startMockEws } from "./ews/mock-server.js"
import { jsonLogger } from "./log.js"
import { createPlatformClient } from "./platform/client.js"
import { Queue } from "./queue.js"
import { commandScanner, notScanned } from "./scan.js"

// Команды службы (README, раздел «Эксплуатация»):
//   run           — основной цикл: синхронизация, отправка, heartbeat
//   status        — состояние очереди и источников
//   errors        — открытые ошибки
//   retry         — вернуть ошибочные элементы в обработку
//   check-config  — проверить конфигурацию и наличие секретов
//   mock-ews      — мок EWS на 127.0.0.1 для отладки

function usage(): never {
  process.stderr.write("Использование: exchange-connector <run|status|errors|retry|check-config> --config <файл>\n       exchange-connector mock-ews [--port 8443]\n")
  process.exit(2)
}

function option(name: string): string | undefined {
  const index = process.argv.indexOf(name)
  return index >= 0 ? process.argv[index + 1] : undefined
}

function build(config: ConnectorConfig) {
  const queue = new Queue(config.queue.path)
  const ews = createEwsClient({ ...config.ews, password: readSecret(config.ews.passwordFile) })
  const platform = createPlatformClient({ ...config.platform, token: readSecret(config.platform.tokenFile) })
  const scanner = config.scan.mode === "command" ? commandScanner(config.scan) : notScanned
  return { queue, connector: new Connector({ config, queue, ews, platform, scanner, log: jsonLogger }) }
}

async function run(config: ConnectorConfig): Promise<void> {
  const { queue, connector } = build(config)
  const controller = new AbortController()
  for (const signal of ["SIGTERM", "SIGINT"] as const) process.once(signal, () => controller.abort())
  jsonLogger("info", "service.started", { connectorId: config.connectorId, scan: config.scan.mode })
  if (config.scan.mode === "none") jsonLogger("warn", "scan.disabled", { note: "вложения не проверяются и не передаются" })
  let lastReport = 0
  while (!controller.signal.aborted) {
    try {
      await connector.syncOnce()
      await connector.processDue()
      if (Date.now() - lastReport >= config.heartbeatSeconds * 1000) {
        await connector.report()
        lastReport = Date.now()
      }
    } catch (error) {
      jsonLogger("error", "service.cycle_failed", { message: error instanceof Error ? error.message : "unknown" })
    }
    await sleep(config.pollSeconds * 1000, undefined, { signal: controller.signal }).catch(() => undefined)
  }
  await connector.report(true).catch(() => undefined)
  queue.close()
  jsonLogger("info", "service.stopped")
}

async function main(): Promise<void> {
  const command = process.argv[2]
  if (command === "mock-ews") {
    const mock = await startMockEws({ username: "connector", password: "mock-password", port: Number(option("--port") ?? 0) })
    process.stdout.write(`Мок EWS: ${mock.url} (учётная запись connector / mock-password)\n`)
    return
  }
  const file = option("--config")
  if (!command || !file) usage()
  const config = loadConfig(file)
  switch (command) {
    case "check-config": {
      readSecret(config.platform.tokenFile)
      readSecret(config.ews.passwordFile)
      process.stdout.write(`Конфигурация ${config.connectorId} в порядке, секреты читаются.\n`)
      return
    }
    case "status": {
      const queue = new Queue(config.queue.path)
      process.stdout.write(`${JSON.stringify({ queue: queue.counts(), sources: queue.sources() }, null, 2)}\n`)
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

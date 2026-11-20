#!/usr/bin/env node
// Design Harness, экран 4: демо-уведомления (tenant1, master, admin) и записи EmailOutbox.
// Только для временной базы с именем на _test/_ci/_dev/_e2e. Идемпотентен, существующие данные не чистит.
//
//   $env:DATABASE_URL='postgresql://uketro:uketro_local_tmp@127.0.0.1:55432/uk_etro_design_test?schema=public'
//   node scripts/design/seed-notifications.mjs
import { PrismaClient } from "@prisma/client"

const database = (() => {
  try {
    return decodeURIComponent(new URL(process.env.DATABASE_URL ?? "").pathname.replace(/^\//, ""))
  } catch {
    return ""
  }
})()
if (process.env.NODE_ENV === "production" || !/_(test|ci|dev|e2e)$/.test(database)) {
  console.error(`Отказ: сид дизайна разрешён только для тестовой базы, получена «${database}».`)
  process.exit(1)
}

const prisma = new PrismaClient()
const MINUTE = 60_000
const HOUR = 3_600_000
const now = Date.now()
const ago = (ms) => new Date(now - ms)

try {
  const user = (email) => prisma.user.findUniqueOrThrow({ where: { email }, select: { id: true } })
  const [tenant, master, admin] = await Promise.all([
    user("tenant1@demo.uketro.test"),
    user("master@demo.uketro.test"),
    user("admin@demo.uketro.test"),
  ])

  const request = async (subject) => {
    const found = await prisma.request.findFirst({ where: { subject }, select: { id: true, subject: true } })
    return found ?? (await prisma.request.findFirst({ select: { id: true, subject: true } }))
  }
  const [mixer, lighting, leak, lamps, sealing] = await Promise.all([
    request("Заменить смеситель в санузле"),
    request("Проверить освещение в коридоре 2 этажа"),
    request("Устранить течь под раковиной"),
    request("Заменить лампы на складе"),
    request("Переделать герметизацию стыков"),
  ])
  const premise = await prisma.premise.findFirst({ select: { id: true, number: true } })

  // [пользователь, тип события, заголовок, текст, ссылка, возраст (мс), прочитано]
  const NOTIFICATIONS = [
    [tenant, "request.accepted", "Заявка принята в работу", `Исполнитель принял заявку «${mixer.subject}». Срок исполнения указан в карточке заявки.`, `/dashboard/requests/${mixer.id}`, 20 * MINUTE, false],
    [tenant, "request.deadlineApproaching", "Приближается срок выполнения заявки", `Заявка «${lighting.subject}» должна быть выполнена в ближайшие часы.`, `/dashboard/requests/${lighting.id}`, 3 * HOUR, false],
    [tenant, "meters.readingPeriodStarted", "Начался приём показаний счётчиков", "Открыт период передачи показаний за текущий месяц. Показания принимаются до 10 числа.", "/dashboard/meters", 27 * HOUR, false],
    [tenant, "request.completed", "Заявка выполнена", `Работы по заявке «${lamps.subject}» завершены, фотоотчёт приложен.`, `/dashboard/requests/${lamps.id}`, 74 * HOUR, true],

    [master, "request.assigned", "Вам назначена заявка", `Новое задание: «${mixer.subject}». Откройте задание и примите его в работу.`, `/employee/tasks/${mixer.id}`, 25 * MINUTE, false],
    [master, "request.deadlineApproaching", "Приближается срок выполнения заявки", `До срока исполнения по заданию «${leak.subject}» осталось меньше двух часов.`, `/employee/tasks/${leak.id}`, 2 * HOUR, false],
    [master, "request.returned", "Заявка возвращена на доработку", `Задание «${sealing.subject}» возвращено: нужно переделать герметизацию и приложить фото после работ.`, `/employee/tasks/${sealing.id}`, 26 * HOUR, true],
    [master, "request.reassigned", "Вам передана заявка", `Задание «${lighting.subject}» передано вам от другого исполнителя.`, `/employee/tasks/${lighting.id}`, 52 * HOUR, true],

    [admin, "request.overdue", "Заявка просрочена", `Срок исполнения заявки «${sealing.subject}» истёк. Требуется решение руководителя.`, `/admin/requests/${sealing.id}`, 35 * MINUTE, false],
    [admin, "lead.created", "Новое обращение с сайта", "Поступило обращение с сайта: ИП Демонстрационный просит показать свободное помещение на Планетной, 30, корп. 1.", "/admin/leads", 4 * HOUR, false],
    [admin, "premise.availabilityReminder", "Требуется решение по помещению", `Помещение ${premise?.number ?? "101"}: автоматическое открытие не выполнено, подтвердите доступность.`, premise ? `/admin/availability?premise=${premise.id}` : "/admin/availability", 30 * HOUR, false],
    [admin, "request.unaccepted", "Заявка не принята исполнителем", `Заявка «${mixer.subject}» не принята исполнителем в рабочее время.`, `/admin/requests/${mixer.id}`, 50 * HOUR, true],
    [admin, "connector.stalled", "Требуется внимание администратора", "Обмен с почтовым шлюзом остановлен: за последние сутки не получено ни одного письма.", "/admin/mail", 100 * HOUR, true],
  ]

  let notifications = 0
  for (const [recipient, eventType, title, body, link, age, read] of NOTIFICATIONS) {
    const createdAt = ago(age)
    const data = { eventType, link, isRead: read, readAt: read ? new Date(createdAt.getTime() + 15 * MINUTE) : null, createdAt }
    const existing = await prisma.notification.findFirst({ where: { userId: recipient.id, title, body }, select: { id: true } })
    if (existing) await prisma.notification.update({ where: { id: existing.id }, data })
    else await prisma.notification.create({ data: { userId: recipient.id, title, body, ...data } })
    notifications += 1
  }

  // Журнал почтовой очереди: строки для экрана журнала, когда серверное чтение будет готово.
  const OUTBOX = [
    ["design-seed-outbox-1", "tenant1@demo.uketro.test", "Заявка принята в работу", "SENT", 1, null, ago(26 * MINUTE)],
    ["design-seed-outbox-2", "admin@demo.uketro.test", "Заявка просрочена", "SENT", 1, null, ago(31 * MINUTE)],
    ["design-seed-outbox-3", "info@demo-retail.test", "Новый документ в личном кабинете", "FAILED", 8, "Почтовый сервер не отвечает: превышено время ожидания соединения на порту 587. Повторы исчерпаны.", null],
    ["design-seed-outbox-4", "ip.demonstrationny@demo.uketro.test", "Начался приём показаний счётчиков", "FAILED", 8, "Сервер получателя отклонил адрес: почтовый ящик не найден (код 550).", null],
    ["design-seed-outbox-5", "tenant2@demo.uketro.test", "Приближается срок выполнения заявки", "PENDING", 2, "Не удалось войти на почтовый сервер: неверные учётные данные. Повтор через 10 минут.", null],
    ["design-seed-outbox-6", "contracts@demo.uketro.test", "Новое обращение с сайта", "SKIPPED", 0, "Отправка почты не настроена на сервере, письмо пропущено.", null],
  ]
  let emails = 0
  let outboxAvailable = true
  try {
    for (const [dedupKey, to, subject, status, attempts, lastError, sentAt] of OUTBOX) {
      const data = {
        category: "notification",
        to,
        subject,
        text: `${subject}. Подробности доступны в личном кабинете УК «Этро».`,
        status,
        attempts,
        maxAttempts: 8,
        lastError,
        lastAttemptAt: attempts > 0 ? ago(40 * MINUTE) : null,
        nextAttemptAt: status === "PENDING" ? new Date(now + 10 * MINUTE) : ago(40 * MINUTE),
        sentAt,
      }
      await prisma.emailOutbox.upsert({ where: { dedupKey }, update: data, create: { dedupKey, ...data } })
      emails += 1
    }
  } catch (error) {
    outboxAvailable = false
    console.warn(`EmailOutbox пропущен: ${error instanceof Error ? error.message.split("\n").pop() : error}`)
  }

  console.log(`Дизайн-данные экрана 4 добавлены в «${database}»: уведомлений ${notifications}, писем очереди ${outboxAvailable ? emails : "нет таблицы"}.`)
} finally {
  await prisma.$disconnect()
}

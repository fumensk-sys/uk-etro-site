#!/usr/bin/env node
// Design Harness: дополнительные демо-данные для скриншотов (после prisma/seed.ts).
// Только для временной базы с именем на _test/_ci/_dev/_e2e. Идемпотентен.
//
//   DATABASE_URL=postgresql://…/uk_etro_design_test npm run design:seed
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
const HOUR = 3_600_000

const OFFERS = [
  { slug: "uborka-pomeshcheniy", category: "CLEANING", scope: "TERRITORY", title: "Уборка помещений и мест общего пользования", summary: "Ежедневная и разовая уборка офисов, складов, коридоров и санузлов.", territory: "Здания на территории УК ЭТРО", conditions: "Периодичность и график согласуются с арендатором.", priceKind: "FROM", priceAmount: "45.00", priceUnit: "кв. м в месяц" },
  { slug: "uborka-posle-remonta", category: "CLEANING", scope: "TERRITORY", title: "Генеральная уборка после ремонта", summary: "Вывоз строительного мусора и влажная уборка перед сдачей помещения.", territory: "Здания на территории УК ЭТРО", conditions: "Стоимость рассчитывается после осмотра.", priceKind: "ON_REQUEST", priceAmount: null, priceUnit: "" },
  { slug: "okhrana-territorii", category: "SECURITY", scope: "TERRITORY", title: "Охрана и контроль доступа", summary: "Круглосуточный пост, видеонаблюдение, пропускной режим.", territory: "Территория УК ЭТРО", conditions: "Договор на срок от 3 месяцев.", priceKind: "ON_REQUEST", priceAmount: null, priceUnit: "" },
  { slug: "internet-dlya-arendatorov", category: "INTERNET", scope: "TERRITORY", title: "Интернет для арендаторов", summary: "Выделенный канал и корпоративный Wi-Fi в помещении.", territory: "Здания на территории УК ЭТРО", conditions: "Подключение за 5 рабочих дней.", priceKind: "FIXED", priceAmount: "3500.00", priceUnit: "месяц" },
  { slug: "inzhenernoe-obsluzhivanie", category: "ENGINEERING", scope: "TERRITORY", title: "Инженерное обслуживание", summary: "Электрика, сантехника, вентиляция и отопление: плановые и аварийные работы.", territory: "Здания на территории УК ЭТРО", conditions: "Аварийный выезд в течение двух часов.", priceKind: "FROM", priceAmount: "1800.00", priceUnit: "час" },
  { slug: "vneshnyaya-uborka", category: "CLEANING", scope: "EXTERNAL", title: "Уборка на объекте заказчика", summary: "Выезд бригады на офис, магазин или склад за пределами нашей территории.", territory: "Новосибирск и область", conditions: "Минимальный заказ — 4 часа.", priceKind: "FROM", priceAmount: "400.00", priceUnit: "час на человека" },
  { slug: "vneshnyaya-okhrana", category: "SECURITY", scope: "EXTERNAL", title: "Охрана объекта заказчика", summary: "Пост охраны и мониторинг сигнализации на вашем объекте.", territory: "Новосибирск", conditions: "Условия согласуются после осмотра объекта.", priceKind: "ON_REQUEST", priceAmount: null, priceUnit: "" },
  { slug: "vneshnee-inzhenernoe", category: "ENGINEERING", scope: "EXTERNAL", title: "Инженерное обслуживание объекта", summary: "Обслуживание электрики, сантехники и вентиляции вне территории УК.", territory: "Новосибирск и область", conditions: "Выезд специалиста для оценки бесплатный.", priceKind: "FROM", priceAmount: "2200.00", priceUnit: "час" },
]

const WORK_TYPES = [
  { name: "Сантехнические работы", category: "PLUMBING", photosBeforeRequired: true, photosAfterRequired: true },
  { name: "Электромонтажные работы", category: "ELECTRICAL", photosBeforeRequired: false, photosAfterRequired: true },
  { name: "Уборка", category: "CLEANING", photosBeforeRequired: true, photosAfterRequired: true },
]

// [тема, статус, помещение|null (внешний объект), смещение срока (ч), приоритет, вид работ, описание]
const TASKS = [
  ["Заменить смеситель в санузле", "ASSIGNED", "101", -5, "HIGH", 0, "Смеситель на раковине в санузле пом. 101 подтекает у основания. Перекрыть воду на стояке, заменить смеситель на новый, проверить подводку."],
  ["Проверить освещение в коридоре 2 этажа", "ACCEPTED", "202", 3, "MEDIUM", 1, "В коридоре у пом. 202 не горят три светильника из шести. Проверить автомат и проводку, заменить неисправные драйверы."],
  ["Устранить течь под раковиной", "IN_PROGRESS", "101", 20, "HIGH", 0, "Под раковиной в пом. 101 течёт сифон. Заменить сифон и прокладки, насухо протереть шкаф и снять фото до и после работ."],
  ["Генеральная уборка после ремонта", "PAUSED", "301", 52, "LOW", 2, "Пом. 301 после ремонта: вывезти строительный мусор, вымыть полы и окна, убрать пыль с подоконников и радиаторов."],
  ["Заменить автомат в щитке", "ON_APPROVAL", "202", 30, "MEDIUM", 1, "В щитке пом. 202 автомат на 25 А срабатывает при включении обогревателя. Нужна замена на автомат на 32 А с кабелем."],
  ["Переделать герметизацию стыков", "RETURNED", "101", -2, "MEDIUM", 0, "Стыки ванны и стены в пом. 101 загерметизированы неровно. Удалить старый шов, обезжирить и нанести силикон заново."],
  ["Уборка торгового зала", "ASSIGNED", null, 6, "MEDIUM", 2, "Влажная уборка торгового зала магазина: полы, витрины, входная группа. Вход со двора, принимает управляющая магазином."],
  ["Заменить лампы на складе", "DONE", "202", -30, "LOW", 1, "Заменить перегоревшие лампы на складе пом. 202, всего 8 штук."],
]

try {
  for (const offer of OFFERS) {
    await prisma.serviceOffer.upsert({
      where: { slug: offer.slug },
      update: { isActive: true },
      create: { ...offer, isActive: true, sortOrder: OFFERS.indexOf(offer) },
    })
  }

  const workTypes = []
  for (const item of WORK_TYPES) {
    workTypes.push(await prisma.workType.upsert({ where: { name: item.name }, update: {}, create: item }))
  }

  const master = await prisma.user.findUniqueOrThrow({ where: { email: "master@demo.uketro.test" } })
  const tenant = await prisma.user.findUniqueOrThrow({ where: { email: "tenant1@demo.uketro.test" } })
  const premises = await prisma.premise.findMany({ select: { id: true, number: true } })
  const department = await prisma.department.findFirst({ select: { id: true } })
  const now = Date.now()

  for (const [subject, status, premiseNumber, hours, priority, workTypeIndex, description] of TASKS) {
    const premiseId = premiseNumber ? premises.find((premise) => premise.number === premiseNumber)?.id ?? null : null
    const exists = await prisma.request.findFirst({ where: { subject }, select: { id: true } })
    if (exists) {
      await prisma.request.update({ where: { id: exists.id }, data: { description } })
      continue
    }
    await prisma.request.create({
      data: {
        subject,
        description,
        type: workTypes[workTypeIndex].category.toLowerCase(),
        priority,
        status,
        premiseId,
        authorId: tenant.id,
        assignedToId: master.id,
        departmentId: department?.id ?? null,
        workTypeId: workTypes[workTypeIndex].id,
        slaDeadline: new Date(now + hours * HOUR),
        completedAt: status === "DONE" ? new Date(now - 26 * HOUR) : null,
        externalAddress: premiseNumber ? "" : "г. Новосибирск, ул. Фабричная, 12, магазин «Свет»",
        externalAddressNote: premiseNumber ? "" : "Вход со двора, звонить за 15 минут",
      },
    })
  }
  const phones = { "tenant1@demo.uketro.test": "+7 913 555-01-31", "tenant2@demo.uketro.test": "+7 913 555-01-32", "master@demo.uketro.test": "+7 913 555-01-21" }
  for (const [email, phone] of Object.entries(phones)) await prisma.user.updateMany({ where: { email }, data: { phone } })
  console.log(`Дизайн-данные добавлены в «${database}»: услуг ${OFFERS.length}, заданий мастера ${TASKS.length}.`)
} finally {
  await prisma.$disconnect()
}


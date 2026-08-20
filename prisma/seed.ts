import { PrismaClient, ContractStatus, DocumentType, MeterType, PremiseStatus, RequestPriority, RequestRecurrence, RequestStatus, SbisStatus, UserRole } from "@prisma/client"
import { hashPassword } from "../lib/auth"

const prisma = new PrismaClient()

// Фото: рендеры (property-1/*) + реальные фотографии корпусов заказчика (real/*),
// конвертируются скриптами scripts/optimize-images.mjs и scripts/import-real-photos.mjs
const renders = {
  exteriorDay: "/properties/property-1/1.webp",
  exteriorSunset: "/properties/property-1/2.webp",
  exteriorCorner: "/properties/property-1/3.webp",
  office: "/properties/property-1/4.webp",
}

const real = {
  hq1: "/properties/real/hq-1.webp", // административный корпус, день
  hq2: "/properties/real/hq-2.webp", // административный корпус, лето
  k41: "/properties/real/k41-1.webp", // производственный корпус 41
  saturn1: "/properties/real/saturn-1.webp", // торговый корпус, день
  saturn2: "/properties/real/saturn-2.webp", // торговый корпус, вечер
}

const officePhotos = [real.hq2, renders.office, real.hq1, renders.exteriorCorner, renders.exteriorDay]
const openspacePhotos = [renders.office, real.hq2, renders.exteriorDay, renders.exteriorCorner, real.hq1]
const industrialPhotos = [real.k41, renders.exteriorDay, renders.exteriorCorner, renders.exteriorSunset, real.hq1]
const retailPhotos = [real.saturn1, real.saturn2, real.k41, renders.exteriorDay, renders.exteriorCorner]

async function main() {
  if (process.env.NODE_ENV === "production") {
    throw new Error("Demo seed is disabled in production")
  }

  await prisma.requestComment.deleteMany()
  await prisma.requestAttachment.deleteMany()
  await prisma.meterReading.deleteMany()
  await prisma.notification.deleteMany()
  await prisma.document.deleteMany()
  await prisma.request.deleteMany()
  await prisma.requestTemplate.deleteMany()
  await prisma.contract.deleteMany()
  await prisma.premisePhoto.deleteMany()
  await prisma.premise.deleteMany()
  await prisma.building.deleteMany()
  await prisma.user.deleteMany()

  const adminPassword = await hashPassword("admin")
  const tenantPassword = await hashPassword("tenant")
  const landlordPassword = await hashPassword("owner")
  const employeePassword = await hashPassword("demo-employee-password")

  const admin = await prisma.user.create({
    data: {
      email: "admin@etro.local",
      password: adminPassword,
      firstName: "Администратор",
      lastName: "ETRO",
      phone: "+7 (900) 000-00-01",
      role: UserRole.ADMIN,
      isActive: true,
    },
  })

  const tenant = await prisma.user.create({
    data: {
      email: "tenant@etro.local",
      password: tenantPassword,
      firstName: "Иван",
      lastName: "Петров",
      phone: "+7 (900) 000-00-02",
      companyName: 'ООО «ТехноСервис»',
      inn: "5407123456",
      kpp: "540701001",
      legalAddress: "630015, г. Новосибирск, ул. Планетная, 30 к2, оф. 201",
      role: UserRole.TENANT,
      isActive: true,
    },
  })

  const tenantSaturn = await prisma.user.create({
    data: {
      email: "saturn@etro.local",
      password: tenantPassword,
      firstName: "Сатурн",
      lastName: "Строймаркет",
      phone: "+7 (800) 100-21-12",
      companyName: 'ООО «Сатурн»',
      inn: "5404998877",
      kpp: "540401001",
      role: UserRole.TENANT,
      isActive: true,
    },
  })

  const landlord = await prisma.user.create({
    data: {
      email: "landlord@etro.local",
      password: landlordPassword,
      firstName: "Ольга",
      lastName: "Соколова",
      phone: "+7 (900) 000-00-03",
      companyName: 'ООО «Инвест-Недвижимость»',
      inn: "5405112233",
      role: UserRole.LANDLORD,
      isActive: true,
    },
  })

  const employee = await prisma.user.create({
    data: {
      email: "employee@etro.local",
      password: employeePassword,
      firstName: "Сергей",
      lastName: "Мастеров",
      phone: "+7 (900) 000-00-04",
      role: UserRole.EMPLOYEE,
      isActive: true,
    },
  })

  // ----- Объекты: корпуса на Планетной, 30 -----

  const adminBuilding = await prisma.building.create({
    data: {
      name: "Административный корпус",
      address: "г. Новосибирск, ул. Планетная, 30 к2",
      landlordId: landlord.id,
      totalArea: 6500,
      floors: 8,
    },
  })

  const industrialBuilding = await prisma.building.create({
    data: {
      name: "Производственный корпус 41",
      address: "г. Новосибирск, ул. Планетная, 30 к41",
      landlordId: landlord.id,
      totalArea: 4200,
      floors: 2,
    },
  })

  const retailBuilding = await prisma.building.create({
    data: {
      name: "Торговый корпус",
      address: "г. Новосибирск, ул. Планетная, 30 к2г",
      landlordId: landlord.id,
      totalArea: 2400,
      floors: 2,
    },
  })

  async function createPremise(input: {
    building: { id: string }
    number: string
    title: string
    floor: number
    area: number
    rent: number
    status: PremiseStatus
    description: string
    photos: string[]
  }) {
    return prisma.premise.create({
      data: {
        buildingId: input.building.id,
        number: input.number,
        title: input.title,
        floor: input.floor,
        area: input.area,
        monthlyRent: input.rent,
        status: input.status,
        description: input.description,
        photos: {
          create: input.photos.map((url, index) => ({ url, sortOrder: index })),
        },
      },
    })
  }

  await createPremise({
    building: adminBuilding,
    number: "412",
    title: "Офис с видом на Планетную",
    floor: 4,
    area: 48,
    rent: 38400,
    status: PremiseStatus.FREE,
    description:
      "Светлый офис на четвёртом этаже административного корпуса. Свежий ремонт, два окна, оптоволокно. Охрана и пропускная система на входе, парковка во дворе.",
    photos: officePhotos,
  })

  const office305 = await createPremise({
    building: adminBuilding,
    number: "305",
    title: "Офисный блок на этаже",
    floor: 3,
    area: 150,
    rent: 120000,
    status: PremiseStatus.FREE,
    description:
      "Блок из четырёх кабинетов с общей приёмной. Подходит под отдел продаж или бэк-офис. Возможна перепланировка под open space. Грузовой и пассажирский лифты.",
    photos: officePhotos,
  })

  const openspace201 = await createPremise({
    building: adminBuilding,
    number: "201",
    title: "Опенспейс на втором этаже",
    floor: 2,
    area: 200,
    rent: 150000,
    status: PremiseStatus.OCCUPIED,
    description:
      "Открытое пространство с высокими потолками и панорамным остеклением во двор. Сдано действующему арендатору, договор до 2027 года.",
    photos: openspacePhotos,
  })

  await createPremise({
    building: adminBuilding,
    number: "510",
    title: "Компактный офис",
    floor: 5,
    area: 35,
    rent: 31500,
    status: PremiseStatus.FREE,
    description:
      "Кабинет для небольшой команды или представительства: 35 м², окно во двор, кондиционер. Мебель по договорённости.",
    photos: officePhotos,
  })

  await createPremise({
    building: adminBuilding,
    number: "612",
    title: "Кабинет под склад документов или мини-офис",
    floor: 6,
    area: 18,
    rent: 16200,
    status: PremiseStatus.FREE,
    description:
      "Самое доступное помещение корпуса. Сухо, тепло, круглосуточный доступ по пропуску.",
    photos: officePhotos,
  })

  const warehouse1c = await createPremise({
    building: industrialBuilding,
    number: "1С",
    title: "Склад с пандусом",
    floor: 1,
    area: 500,
    rent: 175000,
    status: PremiseStatus.FREE,
    description:
      "Отапливаемый склад с отдельным въездом и пандусом под фуру. Высота потолков 6 м, ворота 4×4 м, площадка для манёвра. Возможно зонирование под офисный блок.",
    photos: industrialPhotos,
  })

  await createPremise({
    building: industrialBuilding,
    number: "41Б",
    title: "Производственный цех",
    floor: 1,
    area: 1000,
    rent: 280000,
    status: PremiseStatus.MAINTENANCE,
    description:
      "Цех с подведённой мощностью 500 кВт, кран-балкой и ж/д веткой рядом. Сейчас идёт плановое обслуживание — показ возможен по согласованию.",
    photos: industrialPhotos,
  })

  await createPremise({
    building: industrialBuilding,
    number: "14",
    title: "Тёплый бокс",
    floor: 1,
    area: 120,
    rent: 54000,
    status: PremiseStatus.FREE,
    description:
      "Бокс под мелкое производство, сервис или хранение. Ворота 3×3 м, 380 В, бетонный пол.",
    photos: industrialPhotos,
  })

  const saturnHall = await createPremise({
    building: retailBuilding,
    number: "1",
    title: "Торговый зал — якорный арендатор",
    floor: 1,
    area: 1800,
    rent: 990000,
    status: PremiseStatus.OCCUPIED,
    description:
      "Зал первого этажа торгового корпуса. Занят якорным арендатором — строительным супермаркетом. Витринная линия вдоль улицы, собственная парковка.",
    photos: retailPhotos,
  })

  await createPremise({
    building: retailBuilding,
    number: "2",
    title: "Павильон у входа",
    floor: 1,
    area: 90,
    rent: 81000,
    status: PremiseStatus.FREE,
    description:
      "Помещение у главного входа торгового корпуса: высокий трафик покупателей якорного арендатора. Подходит под кофейню, пункт выдачи или услуги.",
    photos: retailPhotos,
  })

  // ----- Договоры и документы -----

  const contract = await prisma.contract.create({
    data: {
      contractNumber: "АР-2026-001",
      premiseId: openspace201.id,
      tenantId: tenant.id,
      startDate: new Date("2026-01-15T00:00:00.000Z"),
      endDate: new Date("2027-01-14T00:00:00.000Z"),
      monthlyRent: 150000,
      status: ContractStatus.ACTIVE,
    },
  })

  await prisma.contract.create({
    data: {
      contractNumber: "АР-2024-017",
      premiseId: saturnHall.id,
      tenantId: tenantSaturn.id,
      startDate: new Date("2024-07-01T00:00:00.000Z"),
      endDate: new Date("2029-06-30T00:00:00.000Z"),
      monthlyRent: 990000,
      status: ContractStatus.ACTIVE,
    },
  })

  await prisma.document.createMany({
    data: [
      {
        contractId: contract.id,
        type: DocumentType.CONTRACT,
        title: "Договор аренды АР-2026-001",
        fileUrl: "/documents/lease-ar-2026-001.pdf",
        sbisStatus: SbisStatus.SIGNED,
      },
      {
        contractId: contract.id,
        type: DocumentType.ACT,
        title: "Акт приёма-передачи помещения 201",
        fileUrl: "/documents/act-ar-2026-001.pdf",
        sbisStatus: SbisStatus.SIGNED,
      },
      {
        contractId: contract.id,
        type: DocumentType.INVOICE,
        title: "Счёт за июнь 2026",
        fileUrl: "/documents/invoice-2026-06.pdf",
        sbisStatus: SbisStatus.SENT,
      },
    ],
  })

  // ----- Шаблоны заявок (ТЗ 4.3: редактор шаблонов) -----

  await prisma.requestTemplate.createMany({
    data: [
      {
        name: "Электрика",
        category: "ELECTRICAL",
        fields: JSON.stringify([
          { key: "location", label: "Где находится проблема", type: "text", required: true },
          { key: "details", label: "Что случилось", type: "textarea", required: true },
        ]),
      },
      {
        name: "Сантехника",
        category: "PLUMBING",
        fields: JSON.stringify([
          { key: "location", label: "Где находится проблема", type: "text", required: true },
          {
            key: "active_leak",
            label: "Есть ли активная течь",
            type: "select",
            options: ["Да, вода течёт сейчас", "Нет, проявляется периодически"],
            required: true,
          },
          { key: "details", label: "Описание", type: "textarea", required: true },
        ]),
      },
      {
        name: "Клининг",
        category: "CLEANING",
        fields: JSON.stringify([
          { key: "zone", label: "Зона уборки", type: "text", required: true },
          { key: "preferred_date", label: "Желаемая дата", type: "text", required: false },
          { key: "details", label: "Комментарий", type: "textarea", required: false },
        ]),
      },
      {
        name: "Прочее",
        category: "GENERAL",
        fields: JSON.stringify([
          { key: "details", label: "Опишите вопрос", type: "textarea", required: true },
        ]),
      },
    ],
  })

  // ----- Заявки Helpdesk -----

  const repairRequest = await prisma.request.create({
    data: {
      premiseId: openspace201.id,
      authorId: tenant.id,
      assignedToId: employee.id,
      type: "PLUMBING",
      priority: RequestPriority.HIGH,
      subject: "Течь под раковиной в санузле",
      description:
        "Где находится проблема: санузел на 2 этаже\nЕсть ли активная течь: Да, вода течёт сейчас\nОписание: Вода подтекает из соединения под раковиной, на полу лужа.",
      status: RequestStatus.IN_PROGRESS,
      slaDeadline: new Date("2026-06-12T12:00:00.000Z"),
    },
  })

  const cleaningRequest = await prisma.request.create({
    data: {
      premiseId: warehouse1c.id,
      authorId: tenant.id,
      type: "CLEANING",
      priority: RequestPriority.MEDIUM,
      subject: "Уборка после разгрузки",
      description:
        "Зона уборки: зона разгрузки у пандуса\nЖелаемая дата: до конца недели\nКомментарий: После приёмки осталась упаковка и стружка.",
      status: RequestStatus.NEW,
      slaDeadline: new Date("2026-06-10T15:00:00.000Z"),
    },
  })

  await prisma.requestComment.createMany({
    data: [
      {
        requestId: repairRequest.id,
        userId: tenant.id,
        comment: "Проблема появилась утром и усиливается.",
      },
      {
        requestId: repairRequest.id,
        userId: employee.id,
        comment: "Инженер выехал, осмотрит течь в течение 30 минут.",
      },
      {
        requestId: cleaningRequest.id,
        userId: tenant.id,
        comment: "Удобно в четверг после 14:00.",
      },
    ],
  })

  await prisma.notification.createMany({
    data: [
      {
        userId: tenant.id,
        title: "Статус заявки обновлён",
        body: "Заявка «Течь под раковиной в санузле» переведена в статус «В работе».",
        isRead: false,
      },
      {
        userId: tenant.id,
        title: "Новый документ",
        body: "Счёт за июнь 2026 доступен в разделе «Документы».",
        isRead: false,
      },
      {
        userId: admin.id,
        title: "Демо-данные загружены",
        body: "Записи Prisma для демонстрации созданы успешно.",
        isRead: true,
      },
    ],
  })

  // Плановая повторяющаяся задача (обход объектов) — создаёт администратор
  await prisma.request.create({
    data: {
      premiseId: office305.id,
      authorId: admin.id,
      assignedToId: employee.id,
      type: "INSPECTION",
      priority: RequestPriority.MEDIUM,
      subject: "Еженедельный обход административного корпуса",
      description:
        "Проверить инженерные системы, освещение мест общего пользования, состояние санузлов и пожарных выходов. Зафиксировать замечания комментарием.",
      status: RequestStatus.NEW,
      slaDeadline: new Date("2026-06-19T17:00:00.000Z"),
      isPlanned: true,
      recurrence: RequestRecurrence.WEEKLY,
    },
  })

  // Журнал показаний счётчиков для помещения арендатора (openspace 201)
  const meterData: { type: MeterType; base: number; step: number }[] = [
    { type: MeterType.COLD_WATER, base: 412, step: 9 },
    { type: MeterType.HOT_WATER, base: 188, step: 5 },
    { type: MeterType.ELECTRICITY, base: 14250, step: 640 },
  ]
  const meterMonths = [
    new Date("2026-04-01T09:00:00.000Z"),
    new Date("2026-05-01T09:00:00.000Z"),
    new Date("2026-06-01T09:00:00.000Z"),
  ]
  await prisma.meterReading.createMany({
    data: meterData.flatMap((meter) =>
      meterMonths.map((date, index) => ({
        premiseId: openspace201.id,
        type: meter.type,
        value: meter.base + meter.step * index,
        readingDate: date,
        recordedById: employee.id,
        note: "",
      })),
    ),
  })

  console.log("Seed complete:", {
    users: 5,
    buildings: 3,
    premises: 10,
    templates: 4,
    requests: 3,
    meterReadings: 9,
  })
}

main()
  .catch((error) => {
    console.error("Seed failed", error)
    process.exit(1)
  })
  .finally(async () => {
    await prisma.$disconnect()
  })

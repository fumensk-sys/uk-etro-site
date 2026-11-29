/**
 * Контрольные данные e2e (владелец: чат 7 QA). Идентификаторы фиксированы, чтобы тесты
 * прав обращались к «чужим» объектам напрямую. Почтовый домен .test зарезервирован
 * (RFC 2606) и никуда не доставляется; пароль годится только для одноразовой базы e2e.
 */

export const E2E_PASSWORD = process.env.E2E_PASSWORD || "E2e-Local-Only-2026"

export type AccountKey =
  | "admin"
  | "employee"
  | "deptHead"
  | "contractOfficer"
  | "tenantA"
  | "tenantB"
  | "tenantBlocked"
  | "landlord"
  | "lead"

export type Account = {
  id: string
  email: string
  firstName: string
  lastName: string
  phone: string
  role: "ADMIN" | "DEPT_HEAD" | "CONTRACT_OFFICER" | "EMPLOYEE" | "TENANT" | "LANDLORD" | "LEAD"
  /** Подразделение персонала (ТЗ 2.3, PR #3): IDS.departmentA или IDS.departmentB. */
  departmentId?: string
  companyName?: string
  inn?: string
  isActive: boolean
  /** Может ли роль войти на текущей поверхности (lib/auth/session-service.ts). */
  canLogin: boolean
}

export const ACCOUNTS: Record<AccountKey, Account> = {
  admin: {
    id: "e2e-user-admin",
    email: "e2e.admin@uketro.test",
    firstName: "Анна",
    lastName: "Админова",
    phone: "+7 900 000-00-01",
    role: "ADMIN",
    isActive: true,
    canLogin: true,
  },
  // Мастер эксплуатации «Альфа»: его видит руководитель подразделения в «Команде», и ему система
  // назначает следующую итерацию плановой задачи подразделения (решение PM 06.11). Заявки
  // подразделения это мастеру не открывает: он видит только назначенные ему (lib/access/requests.ts).
  employee: {
    id: "e2e-user-employee",
    email: "e2e.master@uketro.test",
    firstName: "Михаил",
    lastName: "Мастеров",
    phone: "+7 900 000-00-02",
    role: "EMPLOYEE",
    departmentId: "e2e-dep-alfa",
    isActive: true,
    canLogin: true,
  },
  // Роли Этапа 2 (ТЗ 2.3): руководитель эксплуатации «Альфа» и договорной отдел «Бета».
  deptHead: {
    id: "e2e-user-dept-head",
    email: "e2e.dept.head@uketro.test",
    firstName: "Дмитрий",
    lastName: "Начальников",
    phone: "+7 900 000-00-08",
    role: "DEPT_HEAD",
    departmentId: "e2e-dep-alfa",
    isActive: true,
    canLogin: true,
  },
  contractOfficer: {
    id: "e2e-user-contract-officer",
    email: "e2e.contracts@uketro.test",
    firstName: "Ксения",
    lastName: "Договорова",
    phone: "+7 900 000-00-09",
    role: "CONTRACT_OFFICER",
    departmentId: "e2e-dep-beta",
    isActive: true,
    canLogin: true,
  },
  tenantA: {
    id: "e2e-user-tenant-a",
    email: "e2e.tenant.a@uketro.test",
    firstName: "Татьяна",
    lastName: "Альфина",
    phone: "+7 900 000-00-03",
    role: "TENANT",
    companyName: "ООО «Альфа-Тест»",
    inn: "5400000001",
    isActive: true,
    canLogin: true,
  },
  tenantB: {
    id: "e2e-user-tenant-b",
    email: "e2e.tenant.b@uketro.test",
    firstName: "Борис",
    lastName: "Бетин",
    phone: "+7 900 000-00-04",
    role: "TENANT",
    companyName: "ООО «Бета-Тест»",
    inn: "5400000002",
    isActive: true,
    canLogin: true,
  },
  tenantBlocked: {
    id: "e2e-user-tenant-blocked",
    email: "e2e.tenant.blocked@uketro.test",
    firstName: "Глеб",
    lastName: "Блокин",
    phone: "+7 900 000-00-05",
    role: "TENANT",
    companyName: "ООО «Гамма-Тест»",
    isActive: false,
    canLogin: false,
  },
  landlord: {
    id: "e2e-user-landlord",
    email: "e2e.landlord@uketro.test",
    firstName: "Лев",
    lastName: "Собственников",
    phone: "+7 900 000-00-06",
    role: "LANDLORD",
    isActive: true,
    canLogin: false,
  },
  lead: {
    id: "e2e-user-lead",
    email: "e2e.lead@uketro.test",
    firstName: "Лидия",
    lastName: "Заявкина",
    phone: "+7 900 000-00-07",
    role: "LEAD",
    isActive: true,
    canLogin: false,
  },
}

/** Учётные записи, для которых сетап сохраняет сессию в .e2e/auth/<key>.json. */
export const SESSION_ACCOUNTS = ["admin", "employee", "deptHead", "contractOfficer", "tenantA", "tenantB"] as const
export type SessionAccount = (typeof SESSION_ACCOUNTS)[number]

export const IDS = {
  departmentA: "e2e-dep-alfa",
  departmentB: "e2e-dep-beta",
  buildingA: "e2e-bld-alfa",
  buildingB: "e2e-bld-beta",
  premiseFree: "e2e-prm-a101",
  premiseTenantA: "e2e-prm-a102",
  premiseTenantB: "e2e-prm-a201",
  premiseMaintenance: "e2e-prm-b001",
  premiseArchived: "e2e-prm-a301",
  contractA: "e2e-ctr-alfa",
  contractB: "e2e-ctr-beta",
  requestA: "e2e-req-alfa-new",
  requestADone: "e2e-req-alfa-done",
  requestB: "e2e-req-beta-progress",
  requestPlanned: "e2e-req-planned",
  attachmentA: "e2e-att-alfa",
  attachmentB: "e2e-att-beta",
  tenantDocA: "e2e-tdoc-alfa",
  tenantDocB: "e2e-tdoc-beta",
  template: "e2e-tpl-plumbing",
  lead: "e2e-lead-1",
  // Этап 2: витрина и обращения (ТЗ 3.1, сценарий 1), виды работ (ТЗ 3.2.4, сценарий 3).
  serviceExternal: "e2e-svc-external",
  routingExternal: "e2e-route-external",
  workTypePhotos: "e2e-wt-photos",
} as const

export const TEXT = {
  departmentA: "E2E Эксплуатация «Альфа»",
  departmentB: "E2E Договорной отдел «Бета»",
  buildingA: "БЦ «Альфа-Тест»",
  buildingB: "Склад «Бета-Тест»",
  addressA: "Новосибирск, ул. Тестовая, 1",
  addressB: "Новосибирск, ул. Складская, 7",
  premiseFreeTitle: "Офис 101 с окнами во двор",
  premiseArchivedTitle: "Архивный офис 301",
  requestA: "E2E: течёт кран в санузле",
  requestADone: "E2E: заменить лампу у входа",
  requestB: "E2E: не работает свет в коридоре",
  requestPlanned: "E2E: плановый обход кровли",
  tenantDocA: "E2E Акт сверки Альфа",
  tenantDocB: "E2E Акт сверки Бета",
  lead: "Иван Лидов",
  serviceExternal: "E2E Уборка на объекте заказчика",
  serviceExternalSlug: "e2e-uborka-na-obekte",
  serviceExternalTerritory: "Новосибирск и Новосибирская область",
  workTypePhotos: "E2E Замена смесителя",
} as const

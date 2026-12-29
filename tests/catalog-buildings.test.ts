import assert from "node:assert/strict"
import test from "node:test"
import {
  ESTABLISHING_CAMERA,
  MASTERPLAN_CAMPUS_BUILDINGS,
  MASTERPLAN_CONTEXT_BUILDINGS,
  MASTERPLAN_LANDMARKS,
  MASTERPLAN_ROADS,
  MASTERPLAN_VIEWBOX,
  getCampusBuildingGeometry,
  normalizeCampusSiteKey,
} from "../lib/campus-masterplan-geometry"
import {
  extractEngineeringSpecs,
  filterCleanStorefrontPhotos,
  formatAvailabilityHuman,
  formatShortPremiseAddress,
  groupMasterplanBuildings,
  isCabinetOnlyAddress,
  resolveCampusSiteKey,
  sortCatalogProperties,
  summarizeCatalogBuildings,
} from "../lib/catalog-engineering"
import type { Property } from "../lib/types"

function sampleProperty(overrides: Partial<Property> = {}): Property {
  return {
    id: "prem-1",
    title: "Офис 204 в корпусе 2",
    address: "ул. Планетная, 30, корп. 2 — помещение 204",
    area: 125.5,
    floor: 2,
    price: 95000,
    status: "free",
    availableFrom: null,
    description: "Светлый офис с отдельным входом.",
    images: [],
    features: [],
    buildingId: "b-2",
    buildingName: "Корпус 2",
    buildingAddress: "ул. Планетная, 30, корп. 2",
    premiseNumber: "204",
    buildingFloors: 4,
    ...overrides,
  }
}

test("summarizeCatalogBuildings группирует только корпуса с помещениями из публичной выдачи", () => {
  const properties: Property[] = [
    sampleProperty({ id: "p1", buildingId: "b-10", buildingName: "Корпус 10", area: 150.4, status: "free" }),
    sampleProperty({ id: "p2", buildingId: "b-2", buildingName: "Корпус 2", area: 80.2, status: "free" }),
    sampleProperty({ id: "p3", buildingId: "b-2", buildingName: "Корпус 2", area: 40.3, status: "soon", availableFrom: "2027-01-15" }),
    sampleProperty({ id: "p4", buildingId: "b-2", buildingName: "Корпус 2", area: 200, status: "occupied" }),
  ]

  const summary = summarizeCatalogBuildings(properties)
  assert.equal(summary.length, 2, "только корпуса с помещениями в выдаче")
  // Естественная сортировка: «Корпус 2» до «Корпус 10»
  assert.equal(summary[0].id, "b-2")
  assert.equal(summary[0].totalCount, 3)
  assert.equal(summary[0].freeCount, 1)
  assert.equal(summary[0].soonCount, 1)
  assert.equal(summary[0].availableCount, 2)
  assert.equal(summary[0].freeArea, 120.5)
  assert.equal(summary[0].totalArea, 320.5)

  assert.equal(summary[1].id, "b-10")
  assert.equal(summary[1].availableCount, 1)
  assert.equal(summary[1].freeArea, 150.4)
})

test("formatShortPremiseAddress убирает регион, город и висячий хвост «— помещение»", () => {
  assert.equal(
    formatShortPremiseAddress("Новосибирская обл., Новосибирск, пр-т Дзержинского, 1/4 — помещение Ц-1", "Ц-1"),
    "пр-т Дзержинского, 1/4 · пом. Ц-1",
  )
  assert.equal(
    formatShortPremiseAddress("Новосибирская обл., Новосибирск, Планетная ул., 30к2Б — помещение ", ""),
    "ул. Планетная, 30к2Б",
  )
  assert.equal(
    formatShortPremiseAddress("Новосибирская обл., Новосибирск, Планетная ул., 30 — помещение "),
    "ул. Планетная, 30",
  )
  assert.equal(
    formatShortPremiseAddress("Новосибирская обл., Новосибирск, ул. Планетная, 30, корп. 1Б — помещение "),
    "ул. Планетная, зд. 30, корп. 1Б (ул. Красина, 69)",
  )
  assert.equal(
    formatShortPremiseAddress("Новосибирская обл., Новосибирск, ул. Красина, 69 — помещение "),
    "ул. Планетная, зд. 30, корп. 1Б (ул. Красина, 69)",
    "адрес с внешних карт приводится к официальному двойному адресу корпуса 1Б",
  )
  assert.equal(
    formatShortPremiseAddress("Новосибирская обл., Новосибирск, ул. Планетная, зд. 30, корп. 1Б (ул. Красина, 69) — помещение "),
    "ул. Планетная, зд. 30, корп. 1Б (ул. Красина, 69)",
  )
  assert.equal(
    formatShortPremiseAddress("Новосибирская обл., Новосибирск, ул. Островского, 220 — помещение "),
    "ул. Планетная, зд. 30, корп. 7Б (ул. Островского, 220)",
  )
})

test("resolveCampusSiteKey сопоставляет основные и двойные адреса корпусов OSM", () => {
  assert.equal(
    resolveCampusSiteKey({ address: "Новосибирская обл., Новосибирск, Планетная ул., 30", buildingAddress: "Новосибирская обл., Новосибирск, Планетная ул., 30", buildingName: "Бизнес-центр на Планетной" }),
    "planetnaya-30",
  )
  assert.equal(
    resolveCampusSiteKey({ address: "Новосибирская обл., Новосибирск, Планетная ул., 30к2Б", buildingAddress: "Новосибирская обл., Новосибирск, Планетная ул., 30к2Б", buildingName: "Офисное здание" }),
    "planetnaya-30k2b",
  )
  assert.equal(
    resolveCampusSiteKey({ address: "пр-т Дзержинского, 1/2", buildingAddress: "пр-т Дзержинского, 1/2", buildingName: "Офис" }),
    "planetnaya-30k2b",
  )
  assert.equal(
    resolveCampusSiteKey({ address: "Новосибирская обл., Новосибирск, ул. Планетная, 30, корп. 1Б", buildingAddress: "Новосибирская обл., Новосибирск, ул. Планетная, 30, корп. 1Б", buildingName: "Торгово-выставочный комплекс" }),
    "planetnaya-30k1b",
  )
  assert.equal(
    resolveCampusSiteKey({ address: "Новосибирская обл., Новосибирск, ул. Красина, 69", buildingAddress: "Новосибирская обл., Новосибирск, ул. Красина, 69", buildingName: "Торгово-выставочный комплекс" }),
    "planetnaya-30k1b",
  )
  assert.equal(
    resolveCampusSiteKey({ address: "ул. Планетная, 30/1", buildingAddress: "ул. Планетная, 30/1", buildingName: "ТВК" }),
    "planetnaya-30k1b",
  )
  assert.equal(
    resolveCampusSiteKey({ address: "Новосибирская обл., Новосибирск, пр-т Дзержинского, 1/4", buildingAddress: "Новосибирская обл., Новосибирск, пр-т Дзержинского, 1/4", buildingName: "ТЦ «Практика»" }),
    "dzerzhinskogo-1-4",
  )
  assert.equal(
    resolveCampusSiteKey({ address: "ул. Планетная, 30, корп. 2", buildingAddress: "ул. Планетная, 30, корп. 2", buildingName: "Корпус 2" }),
    null,
    "другие литеры вроде корп. 2 не склеиваются с Планетной, 30",
  )
})

test("groupMasterplanBuildings объединяет три записи по пр-ту Дзержинского, 1/4 в один физический пин", () => {
  const liveCatalog: Property[] = [
    sampleProperty({
      id: "1",
      buildingId: "b-tvk",
      buildingName: "Торгово-выставочный комплекс",
      buildingAddress: "Новосибирская обл., Новосибирск, ул. Планетная, 30, корп. 1Б",
      address: "Новосибирская обл., Новосибирск, ул. Планетная, 30, корп. 1Б",
      area: 3961.7,
      status: "free",
    }),
    sampleProperty({
      id: "2",
      buildingId: "b-bc",
      buildingName: "Бизнес-центр на Планетной",
      buildingAddress: "Новосибирская обл., Новосибирск, Планетная ул., 30",
      address: "Новосибирская обл., Новосибирск, Планетная ул., 30",
      area: 800,
      status: "free",
    }),
    sampleProperty({
      id: "3",
      buildingId: "b-2b",
      buildingName: "Офисное здание на Планетной",
      buildingAddress: "Новосибирская обл., Новосибирск, Планетная ул., 30к2Б",
      address: "Новосибирская обл., Новосибирск, Планетная ул., 30к2Б",
      area: 84,
      status: "free",
    }),
    sampleProperty({
      id: "4",
      buildingId: "b-pr-uyut",
      buildingName: "ТЦ «Практика Уюта»",
      buildingAddress: "Новосибирская обл., Новосибирск, пр-т Дзержинского, 1/4",
      address: "Новосибирская обл., Новосибирск, пр-т Дзержинского, 1/4",
      area: 648,
      status: "occupied",
    }),
    sampleProperty({
      id: "5",
      buildingId: "b-pr-1",
      buildingName: "ТЦ «Практика»",
      buildingAddress: "Новосибирская обл., Новосибирск, пр-т Дзержинского, 1/4",
      address: "Новосибирская обл., Новосибирск, пр-т Дзержинского, 1/4 — помещение ТЦ-3",
      area: 660,
      status: "occupied",
    }),
    sampleProperty({
      id: "6",
      buildingId: "b-pr-2",
      buildingName: "ТЦ «Практика»",
      buildingAddress: "Новосибирская обл., Новосибирск, пр-т Дзержинского, 1/4",
      address: "Новосибирская обл., Новосибирск, пр-т Дзержинского, 1/4 — помещение Ц-1",
      area: 213,
      status: "occupied",
    }),
  ]

  const groups = groupMasterplanBuildings(liveCatalog)
  assert.equal(groups.length, 4, "ровно 4 физических корпуса на генплане без дублей")
  assert.deepEqual(
    groups.map((g) => g.siteKey),
    ["planetnaya-30k1b", "planetnaya-30", "dzerzhinskogo-1-4", "planetnaya-30k2b"],
  )

  const praktika = groups.find((g) => g.siteKey === "dzerzhinskogo-1-4")!
  assert.equal(praktika.name, "ТЦ «Практика Уюта»")
  assert.equal(praktika.shortAddress, "пр-т Дзержинского, 1/4")
  assert.equal(praktika.totalCount, 3)
  assert.equal(praktika.totalArea, 1521)
  assert.deepEqual(praktika.buildingIds, ["b-pr-uyut", "b-pr-1", "b-pr-2"])
})

test("все 13 корпусов схемы ООО «УК ЭТРО» получают последовательные пины 1..N, старые slug совместимы, а 30 к6 и чужие корпуса скрыты", () => {
  assert.equal(resolveCampusSiteKey("ул. Планетная, зд. 30, корп. 1"), "planetnaya-30k1")
  assert.equal(resolveCampusSiteKey("ул. Планетная, 30 к1"), "planetnaya-30k1")
  assert.equal(resolveCampusSiteKey("ул. Планетная, зд. 30, корп. 1Б (ул. Красина, 69)"), "planetnaya-30k1b")
  assert.equal(resolveCampusSiteKey("ул. Планетная, зд. 30, корп. 1а"), "uk-office")
  assert.equal(resolveCampusSiteKey("ул. Планетная, 30 к1А"), "uk-office")
  assert.equal(resolveCampusSiteKey("ул. Планетная, 30 к2Г"), "planetnaya-30")
  assert.equal(resolveCampusSiteKey("ул. Планетная, 30 к2А"), "planetnaya-30k2a")
  assert.equal(resolveCampusSiteKey("ул. Планетная, 30 к5"), "planetnaya-30k5")
  assert.equal(resolveCampusSiteKey("ул. Планетная, 30 к12"), "planetnaya-30k12")
  assert.equal(resolveCampusSiteKey("ул. Планетная, зд. 30, корп. 7Б (ул. Островского, 220)"), "planetnaya-30k7b")
  assert.equal(resolveCampusSiteKey("ул. Островского, 220"), "planetnaya-30k7b")
  assert.equal(resolveCampusSiteKey("ул. Планетная, зд. 30, корп. 16"), "planetnaya-30k16")
  assert.equal(resolveCampusSiteKey("ул. Планетная, 30 к13"), "planetnaya-30k16")
  assert.equal(resolveCampusSiteKey("ул. Планетная, зд. 30, корп. 10"), "planetnaya-30k10")
  assert.equal(resolveCampusSiteKey("пр-т Дзержинского, 1/4 к3"), "planetnaya-30k10")
  assert.equal(resolveCampusSiteKey("ул. Планетная, зд. 30, корп. 17"), "planetnaya-30k17")
  assert.equal(resolveCampusSiteKey("ул. Планетная, 30 к17"), "planetnaya-30k17")

  // Обратная совместимость старых slug/URL-параметров
  assert.equal(normalizeCampusSiteKey("krasina-69"), "planetnaya-30k1b")
  assert.equal(normalizeCampusSiteKey("dzerzhinskogo-1-4k3"), "planetnaya-30k10")
  assert.equal(normalizeCampusSiteKey("planetnaya-30k1a"), "uk-office")
  assert.equal(normalizeCampusSiteKey("planetnaya-30k13"), "planetnaya-30k16")
  assert.equal(normalizeCampusSiteKey("ostrovskogo-220"), "planetnaya-30k7b")
  assert.equal(getCampusBuildingGeometry("dzerzhinskogo-1-4k3")?.siteKey, "planetnaya-30k10")

  // Служебный корпус 30 к6 жёстко скрыт с витрины и генплана
  assert.equal(isCabinetOnlyAddress("ул. Планетная, 30 к6"), true)
  assert.equal(isCabinetOnlyAddress("ул. Планетная, зд. 30, корп. 6"), true)
  assert.equal(resolveCampusSiteKey("ул. Планетная, 30 к6"), null)

  // Чужие и снесённые корпуса не попадают на интерактивную карту ООО «УК ЭТРО»
  assert.equal(resolveCampusSiteKey("ул. Планетная, 30 к3"), null)
  assert.equal(resolveCampusSiteKey("ул. Планетная, 30 к41"), null)
  assert.equal(resolveCampusSiteKey("ул. Планетная, 30 к8"), null)
  assert.equal(resolveCampusSiteKey("ул. Планетная, 30 к8/1"), null)
  assert.equal(resolveCampusSiteKey("ул. Планетная, 30 к7"), null)

  const expanded = [
    sampleProperty({
      id: "p-bc",
      buildingId: "b-bc",
      buildingAddress: "ул. Планетная, 30",
      address: "ул. Планетная, 30",
    }),
    sampleProperty({
      id: "p-k12",
      buildingId: "b-k12",
      buildingAddress: "ул. Планетная, 30 к12",
      address: "ул. Планетная, 30 к12",
    }),
  ]
  const groups = groupMasterplanBuildings(expanded)
  assert.deepEqual(
    groups.map((g) => ({ siteKey: g.siteKey, pin: g.pinNumber })),
    [
      { siteKey: "planetnaya-30", pin: 1 },
      { siteKey: "planetnaya-30k12", pin: 2 },
    ],
  )
})

test("extractEngineeringSpecs возвращает 6 полей без выдуманных нулей и с русским форматированием", () => {
  const specs = extractEngineeringSpecs(
    sampleProperty({
      area: 3961.7,
      floor: 0,
      title: "Складской бокс 1",
      description: "Тёплый склад с воротами. Выделенная мощность 50 кВт, высота потолков 6,5 м.",
      status: "soon",
      availableFrom: "2027-01-15",
    }),
  )

  assert.equal(specs.area, "3\u00A0961,7\u00A0м²")
  assert.equal(specs.floor, "Цокольный")
  assert.equal(specs.power, "50\u00A0кВт")
  assert.equal(specs.ceilingHeight, "6,5\u00A0м")
  assert.equal(specs.purpose, "Складское")
  assert.equal(specs.availability, "Освобождается с 15 января")
})

test("extractEngineeringSpecs честно ставит «По запросу», когда мощность и потолки не указаны (никогда «0 кВт»)", () => {
  const specs = extractEngineeringSpecs(
    sampleProperty({
      floor: -1,
      title: "Помещение 12",
      description: "Мощность 0 кВт не указана, 30 м от входа.",
      status: "free",
    }),
  )

  assert.equal(specs.floor, "Подвал")
  assert.equal(specs.power, "По запросу")
  assert.equal(specs.ceilingHeight, "По запросу")
  assert.equal(specs.purpose, "Коммерческое")
  assert.equal(specs.availability, "Свободно")
})

test("formatAvailabilityHuman корректно форматирует все статусы помещения", () => {
  assert.equal(formatAvailabilityHuman({ status: "free", availableFrom: null }), "Свободно")
  assert.equal(formatAvailabilityHuman({ status: "soon", availableFrom: "2026-12-01" }), "Освобождается с 1 декабря")
  assert.equal(formatAvailabilityHuman({ status: "soon", availableFrom: null }), "Скоро освободится")
  assert.equal(formatAvailabilityHuman({ status: "occupied", availableFrom: null }), "Занято")
  assert.equal(formatAvailabilityHuman({ status: "maintenance", availableFrom: null }), "На ремонте")
})

test("sortCatalogProperties по умолчанию (available-first) ставит свободные выше занятых независимо от цены", () => {
  const items = [
    sampleProperty({ id: "occ-cheap", title: "Цоколь", status: "occupied", price: 106500 }),
    sampleProperty({ id: "free-mid", title: "Офис", status: "free", price: 920000 }),
    sampleProperty({ id: "soon-1", title: "Скоро", status: "soon", price: 200000 }),
    sampleProperty({ id: "free-cheap", title: "Лофт", status: "free", price: 110000 }),
    sampleProperty({ id: "maint", title: "Ремонт", status: "maintenance", price: 90000 }),
  ]
  const sorted = sortCatalogProperties(items, "available-first")
  assert.deepEqual(
    sorted.map((x) => x.id),
    ["free-cheap", "free-mid", "soon-1", "occ-cheap", "maint"],
  )
})

test("filterCleanStorefrontPhotos отсекает дублированные стоки, 2ГИС, чужие бренды и жёлтый овал", () => {
  const mixed = [
    "/properties/property-1/1.webp",
    "/properties/property-5/4.webp",
    "/properties/real/hq-1.webp",
    "/properties/real/k41-1.webp",
    "/properties/real/saturn-1.webp",
    "/properties/real/saturn-2.webp",
    "/images/uk-etro-planetnaya-30-1a.png",
    "/api/public/catalog-photos/abcdef0123456789",
    "/properties/object-1/clean-interior.webp",
  ]
  assert.deepEqual(filterCleanStorefrontPhotos(mixed), [
    "/api/public/catalog-photos/abcdef0123456789",
    "/properties/object-1/clean-interior.webp",
  ])
})

test("геометрия 13 корпусов ООО «УК ЭТРО» содержит валидные параметры камер (s ∈ [1.6; 2.6]), замкнутые 2.5D-стены и без чужих/снесённых зданий", () => {
  assert.equal(MASTERPLAN_CAMPUS_BUILDINGS.length, 13)
  assert.ok(ESTABLISHING_CAMERA.desktop.s >= 1.1 && ESTABLISHING_CAMERA.mobile.s >= 1.1)

  // Проверяем ключевые привязки зелёных ромбиков:
  // - Пин 2 planetnaya-30 → way/53275155 (угловой блок 30 / 30 к2Г, 4 эт.);
  // - planetnaya-30k2a → way/526343197 (4 эт.);
  // - planetnaya-30k5 → rel/21210484;
  // - planetnaya-30k12 → rel/21210486 (с закрытой кровлей).
  const b30 = MASTERPLAN_CAMPUS_BUILDINGS.find((b) => b.siteKey === "planetnaya-30")!
  assert.equal(b30.osmWayId, 53275155)
  assert.equal(b30.floors, 4)
  const b30k2a = MASTERPLAN_CAMPUS_BUILDINGS.find((b) => b.siteKey === "planetnaya-30k2a")!
  assert.equal(b30k2a.osmWayId, 526343197)
  const b30k5 = MASTERPLAN_CAMPUS_BUILDINGS.find((b) => b.siteKey === "planetnaya-30k5")!
  assert.equal(b30k5.osmWayId, 21210484)
  const b30k12 = MASTERPLAN_CAMPUS_BUILDINGS.find((b) => b.siteKey === "planetnaya-30k12")!
  assert.equal(b30k12.osmWayId, 21210486)

  // Чужие, служебные (30 к6) и снесённые здания отсутствуют в активных масках
  const activeWays = new Set(MASTERPLAN_CAMPUS_BUILDINGS.map((b) => b.osmWayId))
  for (const excludedWay of [53275132, 53275163, 53275162, 53275213, 147134316, 53275152, 53275150, 53275151]) {
    assert.equal(activeWays.has(excludedWay), false, `чужое/служебное/снесённое здание way/${excludedWay} не должно быть в активных масках`)
  }
  assert.equal(MASTERPLAN_ROADS.major.length, 1, "пр-т Дзержинского — единая сглаженная осевая без двойных штрихов")

  const dzLandmark = MASTERPLAN_LANDMARKS.find((lm) => lm.id === "dzerzhinskogo")!
  assert.ok(dzLandmark.xPercent < 72, `подпись пр-т Дзержинского слишком близко к правому краю: ${dzLandmark.xPercent}%`)

  // Замкнутость 2.5D-экструзии: каждая вершина кровли стыкуется с верхним ребром соответствующей стены
  const parsePathPts = (d: string) =>
    d
      .replace(/[MZ]/g, "")
      .trim()
      .split(/\s*L\s*/)
      .map((pair) => pair.trim().split(/\s+/).map(Number))

  for (const b of MASTERPLAN_CAMPUS_BUILDINGS) {
    assert.ok(b.camera.cx > 0 && b.camera.cx < 1, `${b.siteKey} camera.cx`)
    assert.ok(b.camera.cy > 0 && b.camera.cy < 1, `${b.siteKey} camera.cy`)
    assert.ok(b.camera.s >= 1.6 && b.camera.s <= 2.6, `${b.siteKey} camera.s=${b.camera.s}`)
    assert.ok(b.floorPlateD.startsWith("M") && b.floorPlateD.endsWith("Z"), `${b.siteKey} floorPlateD`)

    const roofPts = parsePathPts(b.roofD)
    const roofKeys = new Set(roofPts.map(([x, y]) => `${x},${y}`))
    assert.equal(b.walls.length, roofPts.length, `${b.siteKey}: число стен равно числу рёбер кровли (без ложного отсечения)`)
    for (const w of b.walls) {
      const quad = parsePathPts(w.d)
      assert.equal(quad.length, 4, `${b.siteKey}: стена — строго четырёхугольник`)
      assert.ok(roofKeys.has(`${quad[2][0]},${quad[2][1]}`), `${b.siteKey}: верхняя вершина стены стыкуется с кровлей`)
      assert.ok(roofKeys.has(`${quad[3][0]},${quad[3][1]}`), `${b.siteKey}: верхняя вершина стены стыкуется с кровлей`)
    }
    if (b.routeD) {
      assert.ok((b.routeLengthM ?? 0) > 0, `${b.siteKey} routeLengthM`)
    }
  }

  // Снесённые постройки из старого OSM не попадают в контекст (включая 30 к8 и 30 к9 южный)
  const ctxIds = new Set(MASTERPLAN_CONTEXT_BUILDINGS.map((c) => c.id))
  for (const demolishedId of [53275123, 147134319, 53275158, 145016463, 1469128467, 147134316, 53275152, 53275150, 53275151]) {
    assert.equal(ctxIds.has(demolishedId), false, `снесённое здание way/${demolishedId} удалено`)
  }
  assert.ok(MASTERPLAN_VIEWBOX.width > 0 && MASTERPLAN_CONTEXT_BUILDINGS.length >= 60)
})

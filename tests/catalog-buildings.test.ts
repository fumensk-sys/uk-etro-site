import assert from "node:assert/strict"
import test from "node:test"
import {
  extractEngineeringSpecs,
  formatAvailabilityHuman,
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

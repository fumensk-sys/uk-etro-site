import test from "node:test"
import assert from "node:assert/strict"
import { getUserInitials } from "../lib/user-initials"

test("берёт первые буквы имени и фамилии", () => {
  assert.equal(getUserInitials("Анна Администратор"), "АА")
  assert.equal(getUserInitials("иван петров"), "ИП")
  assert.equal(getUserInitials("Сергей Николаевич Кузнецов"), "СН")
})

test("игнорирует служебные префиксы в квадратных и круглых скобках", () => {
  assert.equal(getUserInitials("[QA-TEST] Мария Иванова"), "МИ")
  assert.equal(getUserInitials("[E2E-123] [DEMO] Дмитрий Смирнов"), "ДС")
  assert.equal(getUserInitials("Ольга Волкова (архив)"), "ОВ")
  assert.equal(getUserInitials("[ТЕСТ] [Аренда]  Елена  Договорная "), "ЕД")
})

test("игнорирует спецсимволы и одиночные знаки препинания", () => {
  assert.equal(getUserInitials("— Анна — Смирнова"), "АС")
  assert.equal(getUserInitials("@admin"), "AD")
  assert.equal(getUserInitials("***Павел*** ***Руководитель***"), "ПР")
})

test("корректно обрабатывает одно слово и пустые значения", () => {
  assert.equal(getUserInitials("Ольга"), "ОЛ")
  assert.equal(getUserInitials("Я"), "Я")
  assert.equal(getUserInitials("[QA-TEST]"), "П")
  assert.equal(getUserInitials("   ---   "), "П")
  assert.equal(getUserInitials(""), "П")
  assert.equal(getUserInitials(null), "П")
  assert.equal(getUserInitials(undefined, "А"), "А")
})

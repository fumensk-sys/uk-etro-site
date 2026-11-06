import assert from "node:assert/strict"
import test from "node:test"
import { describeError } from "../lib/employee/client-errors"
import { activeReturn, activeReturnReason, buildHistory, type HistoryEvent } from "../lib/employee/history"
import { pickContact, pickCustomer } from "../lib/employee/queries"

// Карточка задания (ТЗ 3.2.1, 3.2.2) и тексты ошибок экранов сотрудника: чистые функции, без БД.

const at = (minute: number) => new Date(Date.UTC(2026, 10, 6, 3, minute))
const event = (id: string, action: string, minute: number, payload: Record<string, unknown> = {}): HistoryEvent => ({
  id,
  actorId: "head",
  action,
  toStatus: null,
  payload,
  idempotencyKey: null,
  createdAt: at(minute),
  actorName: "Руководитель",
})

const inquiry = { name: "Ольга Заказчикова", phone: "+7 900 000-00-01", organization: "ООО «Внешний объект»" }
const author = { firstName: "Анна", lastName: "Арендаторова", phone: "+7 900 000-00-02", role: "TENANT" }
const tenant = { firstName: "Иван", lastName: "Помещенский", companyName: "ИП Помещенский", phone: "+7 900 000-00-03" }

test("the contact on site comes from the inquiry, then the tenant author, then the premise tenant", () => {
  assert.deepEqual(pickContact({ inquiry, author, tenant }), { name: "Ольга Заказчикова", phone: "+7 900 000-00-01", source: "inquiry" })
  assert.deepEqual(pickContact({ inquiry: null, author, tenant }), { name: "Анна Арендаторова", phone: "+7 900 000-00-02", source: "author" })
  // Заявку завёл сотрудник УК: его телефон контактом не становится, берём арендатора помещения.
  const staff = { ...author, role: "EMPLOYEE" }
  assert.deepEqual(pickContact({ inquiry: null, author: staff, tenant }), { name: "Иван Помещенский, ИП Помещенский", phone: "+7 900 000-00-03", source: "tenant" })
  assert.deepEqual(pickContact({ inquiry: null, author: staff, tenant: { ...tenant, companyName: null } }), {
    name: "Иван Помещенский",
    phone: "+7 900 000-00-03",
    source: "tenant",
  })
  assert.equal(pickContact({ inquiry: null, author: staff, tenant: null }), null)
})

test("the customer is the premise tenant or, for an external object, the inquiry organisation", () => {
  assert.deepEqual(pickCustomer({ tenant, inquiry }), { label: "Арендатор", name: "ИП Помещенский" })
  assert.deepEqual(pickCustomer({ tenant: { ...tenant, companyName: null }, inquiry: null }), { label: "Арендатор", name: "Иван Помещенский" })
  assert.deepEqual(pickCustomer({ tenant: null, inquiry }), { label: "Заказчик", name: "ООО «Внешний объект»" })
  assert.deepEqual(pickCustomer({ tenant: null, inquiry: { ...inquiry, organization: null } }), { label: "Заказчик", name: "Ольга Заказчикова" })
  assert.equal(pickCustomer({ tenant: null, inquiry: null }), null)
})

test("the return reason stays on the card through the rework until the next completion", () => {
  const returned = [event("e1", "complete", 1), event("e2", "return_for_rework", 2, { reason: "Переделать герметизацию" })]
  assert.equal(activeReturnReason(returned, "RETURNED"), "Переделать герметизацию")
  // С этого времени фото «после» считаются новыми (решение PM 06.11).
  assert.deepEqual(activeReturn(returned, "RETURNED"), { reason: "Переделать герметизацию", at: at(2) })
  // После «Начать работу» и у нового исполнителя причина по-прежнему видна (ревью чата 7).
  const started = [...returned, event("e3", "start", 3), event("e4", "assign", 4, { assigneeId: "other" })]
  assert.equal(activeReturnReason(started, "IN_PROGRESS"), "Переделать герметизацию")
  assert.equal(activeReturnReason(started, "ASSIGNED"), "Переделать герметизацию")
  // Снова завершено — причина ушла в историю.
  const completed = [...started, event("e5", "complete", 5)]
  assert.equal(activeReturnReason(completed, "IN_PROGRESS"), null)
  assert.equal(activeReturn(completed, "IN_PROGRESS"), null)
  assert.equal(activeReturnReason(returned, "DONE"), null)
  assert.equal(activeReturnReason([event("e1", "complete", 1)], "IN_PROGRESS"), null)
})

test("history rows carry the event action for the e2e checks", () => {
  const items = buildHistory({
    createdAt: at(0),
    events: [event("e1", "assign", 1, { assigneeId: "emp" }), event("e2", "view", 2), event("e3", "accept", 3)],
    comments: [{ id: "c1", author: "Вы", text: "Ключ у охраны", at: at(4) }],
    selfId: "emp",
  })
  assert.deepEqual(
    items.map((item) => item.action),
    ["created", "assign", "view", "accept", "comment"],
  )
})

test("error texts: proxy codes in words, details are not repeated, the fallback covers the rest", () => {
  const fallback = "Не удалось выполнить действие."
  assert.equal(describeError(429, { error: "RATE_LIMITED" }, fallback), "Слишком много действий подряд. Подождите минуту и повторите.")
  assert.equal(describeError(429, null, fallback), "Слишком много действий подряд. Подождите минуту и повторите.")
  assert.equal(describeError(401, { error: "UNAUTHORIZED" }, fallback), "Вы вышли из кабинета. Войдите снова и повторите.")
  assert.equal(describeError(404, { error: "FEATURE_DISABLED", feature: "employeeCabinet" }, fallback), "Раздел сейчас недоступен. Обновите страницу.")
  assert.equal(describeError(403, { error: "ORIGIN_DENIED" }, fallback), "Запрос отклонён. Обновите страницу и повторите.")
  assert.equal(describeError(400, { error: "SOMETHING_NEW" }, fallback), fallback)
  assert.equal(describeError(413, null, "Не удалось загрузить фото."), "Файл слишком большой.")
  assert.equal(describeError(502, null, fallback), fallback)
  // 422 «Чтобы завершить…»: детали повторяют сообщение — второй раз их не пишем (проба 2а).
  assert.equal(
    describeError(422, { error: "Чтобы завершить, нужно: подпись принимающего.", code: "COMPLETION_BLOCKED", details: [{ path: "signature", message: "подпись принимающего" }] }, fallback),
    "Чтобы завершить, нужно: подпись принимающего.",
  )
  // Проверка полей: общее сообщение и что именно поправить.
  assert.equal(
    describeError(400, { error: "Проверьте поля формы.", code: "VALIDATION_ERROR", details: [{ path: "reason", message: "Опишите, что нужно доделать" }] }, fallback),
    "Проверьте поля формы. Опишите, что нужно доделать",
  )
  // Сообщение маршрута с кодом показываем как есть, даже если оно похоже на код.
  assert.equal(describeError(404, { error: "Задание не найдено.", code: "NOT_FOUND" }, fallback), "Задание не найдено.")
})

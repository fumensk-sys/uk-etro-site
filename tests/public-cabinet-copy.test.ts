import assert from "node:assert/strict"
import test from "node:test"
import {
  documentsText,
  feedbackText,
  getCabinetFeatures,
  moveInStepText,
  speedText,
  transparencyText,
  type CabinetFeatures,
} from "../lib/public-cabinet-copy"

// Главная и «О компании» обещают кабинет только при включённых модулях заявок и документов.

const OFF: CabinetFeatures = { requests: false, documents: false }
const ALL: CabinetFeatures = { requests: true, documents: true }
const COMBINATIONS: CabinetFeatures[] = [OFF, { requests: true, documents: false }, { requests: false, documents: true }, ALL]

function texts(cabinet: CabinetFeatures) {
  return [
    moveInStepText(cabinet),
    feedbackText(cabinet, "home"),
    feedbackText(cabinet, "about"),
    documentsText(cabinet),
    transparencyText(cabinet),
    speedText(cabinet),
  ]
}

test("модули выключены: тексты Этапа 1 без изменений", () => {
  assert.deepEqual(texts(OFF), [
    "Подписываем договор и передаём ключи. Дальнейший сервис — по телефону и на следующем этапе в кабинете.",
    "Вопросы по аренде принимаем по телефону и через форму на сайте.",
    "Вопросы по аренде принимаем по телефону и через форму на сайте. Это не сервис заявок арендатора.",
    "Документы оформляются при заключении договора. Электронный архив запланирован на следующий этап.",
    "Условия аренды и контакты публикуются открыто. Заявки через сайт и документы кабинета появятся позже.",
    "На звонок и письмо отвечаем в рабочее время. Сроки сервисных заявок появятся на следующем этапе.",
  ])
})

test("модули включены: ни одного обещания «на следующем этапе» и «позже»", () => {
  for (const text of texts(ALL)) {
    assert.doesNotMatch(text, /следующ(ем|ий) этап|позже|запланирован/i, text)
  }
  assert.match(moveInStepText(ALL), /заявки на обслуживание и документы — в личном кабинете/)
  assert.match(speedText(ALL), /срок выполнения/)
})

test("тексты проходят те же запреты, что и tests/public-site-content-contract.test.ts", () => {
  const rendered = COMBINATIONS.flatMap(texts).join("\n")
  for (const forbidden of [/документы онлайн/i, /Helpdesk/i, /\bSLA\b/, /отчётность собственнику/i, /аналитик/i, /рейтинг/i, /интеграц/i]) {
    assert.doesNotMatch(rendered, forbidden)
  }
})

test("каждый модуль упоминается только когда включён", () => {
  for (const cabinet of COMBINATIONS) {
    const promised = [moveInStepText(cabinet), feedbackText(cabinet, "about"), transparencyText(cabinet), speedText(cabinet), documentsText(cabinet)]
      .filter((text) => /кабинет/i.test(text) && !/следующ|позже/i.test(text))
      .join(" ")
    if (!cabinet.requests) assert.doesNotMatch(promised, /заявк/i, JSON.stringify(cabinet))
    if (!cabinet.documents) assert.doesNotMatch(promised, /документ/i, JSON.stringify(cabinet))
  }
})

test("флаги модулей: helpdesk — заявки, documents — документы", () => {
  const saved = { helpdesk: process.env.UKETRO_FEATURE_HELPDESK, documents: process.env.UKETRO_FEATURE_DOCUMENTS }
  try {
    process.env.UKETRO_FEATURE_HELPDESK = "true"
    process.env.UKETRO_FEATURE_DOCUMENTS = "false"
    assert.deepEqual(getCabinetFeatures(), { requests: true, documents: false })
    process.env.UKETRO_FEATURE_HELPDESK = "false"
    process.env.UKETRO_FEATURE_DOCUMENTS = "true"
    assert.deepEqual(getCabinetFeatures(), { requests: false, documents: true })
  } finally {
    for (const [name, value] of [["UKETRO_FEATURE_HELPDESK", saved.helpdesk], ["UKETRO_FEATURE_DOCUMENTS", saved.documents]] as const) {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
  }
})

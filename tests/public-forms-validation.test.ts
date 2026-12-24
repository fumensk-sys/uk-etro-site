import assert from "node:assert/strict"
import test from "node:test"
import { publicInquirySchema } from "../lib/inquiries/validation"
import { createLeadHandlers } from "../lib/leads-route"
import {
  PUBLIC_ANTISPAM_ERROR,
  PUBLIC_FORM_MIN_FILL_MS,
  checkPublicAntispam,
  validateMeaningfulText,
  validatePublicEmail,
  validateRussianPhone,
} from "../lib/public-form-validation"

test("validateRussianPhone принимает реальные российские номера и отклоняет мусор", () => {
  for (const valid of [
    "+7 (913) 482-19-35",
    "8 383 278 72 51",
    "9134821935",
    "+78005553535",
    "74957381240",
  ]) {
    const res = validateRussianPhone(valid)
    assert.equal(res.ok, true, `должен пройти: ${valid}`)
  }

  for (const invalid of [
    "",
    "123",
    "1111111111",
    "0000000000",
    "+7 (000) 000-00-00",
    "+7 (999) 999-99-99",
    "+7 (900) 000-00-00",
    "+7 (913) 111-11-11",
    "+7 (913) 234-56-78",
    "1234567890",
    "+7 (913) 123-45-678",
    "9090909090",
    "+1 (913) 234-56-78",
    "abc9132345678",
  ]) {
    const res = validateRussianPhone(invalid)
    assert.equal(res.ok, false, `должен отклониться: ${invalid}`)
  }
})

test("validatePublicEmail требует корректный домен с точкой и зоной", () => {
  for (const valid of ["ivan@company.ru", "guest@uketro.test", "sales.dept@sub.domain.org"]) {
    assert.equal(validatePublicEmail(valid).ok, true, valid)
  }
  for (const invalid of ["", "ivan@localhost", "a@b", "bad..mail@company.ru", "no-at-sign.ru", "user@.ru"]) {
    assert.equal(validatePublicEmail(invalid).ok, false, invalid)
  }
})

test("validateMeaningfulText отсекает пустые, короткие и бессмысленные строки", () => {
  assert.equal(
    validateMeaningfulText("Нужен офис 60 м² на 2 этаже", { minLength: 10, tooShortMessage: "short" }).ok,
    true,
  )
  for (const bad of ["", "ок", "123456789012", "............", "аааааааааааа"]) {
    assert.equal(validateMeaningfulText(bad, { minLength: 10, tooShortMessage: "short" }).ok, false, bad)
  }
})

test("checkPublicAntispam отлавливает honeypot и мгновенную отправку", () => {
  const now = 1_700_000_000_000
  assert.equal(checkPublicAntispam({ website: "", formStartedAt: now - 5_000, nowMs: now }).ok, true)
  assert.deepEqual(checkPublicAntispam({ website: "https://spam.invalid", nowMs: now }), {
    ok: false,
    reason: "honeypot",
  })
  assert.deepEqual(checkPublicAntispam({ formStartedAt: now - 200, nowMs: now, minFillMs: PUBLIC_FORM_MIN_FILL_MS }), {
    ok: false,
    reason: "too-fast",
  })
  assert.deepEqual(checkPublicAntispam({ formStartedAt: now + 120_000, nowMs: now }), {
    ok: false,
    reason: "invalid-timestamp",
  })
})

test("publicInquirySchema требует выбор услуги и осмысленное описание задачи", () => {
  const missingService = publicInquirySchema.safeParse({
    name: "Иван Петров",
    phone: "+7 (913) 482-19-35",
    comment: "Нужна уборка офисного помещения после ремонта",
    consent: true,
  })
  assert.equal(missingService.success, false)

  const shortComment = publicInquirySchema.safeParse({
    category: "CLEANING",
    name: "Иван Петров",
    phone: "+7 (913) 482-19-35",
    comment: "ок",
    consent: true,
  })
  assert.equal(shortComment.success, false)

  const valid = publicInquirySchema.safeParse({
    category: "CLEANING",
    name: "Иван Петров",
    phone: "+7 (913) 482-19-35",
    email: "ivan@company.ru",
    comment: "Требуется генеральная уборка офиса 120 м²",
    consent: true,
  })
  assert.equal(valid.success, true)
})

test("POST /api/leads отклоняет пустой комментарий, мусорный телефон, плохой email, honeypot и быструю отправку с русскими ошибками без раскрытия антиспама", async () => {
  let created = 0
  const api = createLeadHandlers({
    env: { UKETRO_FEATURE_LEADS: "true" },
    requireSameOrigin: () => {},
    consumeRateLimit: async () => ({ allowed: true, retryAfterSeconds: 0 }),
    createLead: async () => {
      created += 1
      return { id: `l-${created}` }
    },
    appendJournal: async () => {},
    sendMail: async () => {},
    smtpConfigured: false,
    listLeads: async () => [],
    markProcessed: async () => null,
    requireUser: async () => ({ id: "a", role: "ADMIN" }),
    writeAudit: async () => {},
  })

  const post = (body: Record<string, unknown>) =>
    api.POST(
      new Request("https://uketro.ru/api/leads", {
        method: "POST",
        headers: { "content-type": "application/json", origin: "https://uketro.ru" },
        body: JSON.stringify(body),
      }),
    )

  const validPayload = {
    name: "Иван Петров",
    phone: "+7 (913) 482-19-35",
    email: "ivan@company.ru",
    comment: "Интересует аренда офиса 90 м² на Планетной, 30",
    consent: true,
    formStartedAt: Date.now() - 5_000,
  }

  for (const bad of [
    { ...validPayload, phone: "1111111111" },
    { ...validPayload, phone: "0000000000" },
    { ...validPayload, email: "ivan@local" },
    { ...validPayload, comment: "ок" },
    { ...validPayload, comment: ".........." },
    { ...validPayload, website: "http://bot.example" },
    { ...validPayload, formStartedAt: Date.now() - 100 },
  ]) {
    const res = await post(bad)
    assert.equal(res.status, 400)
    const json = (await res.json()) as { error: string }
    assert.match(json.error, /[А-Яа-яЁё]/, "сообщение должно быть на русском")
    assert.doesNotMatch(json.error, /honeypot|спам|бот|быстро|секунд/i, "не раскрывать механику антиспама")
  }

  const honeypotRes = await post({ ...validPayload, website: "bot" })
  assert.equal(((await honeypotRes.json()) as { error: string }).error, PUBLIC_ANTISPAM_ERROR)
  assert.equal(created, 0)

  const okRes = await post(validPayload)
  assert.equal(okRes.status, 201)
  assert.equal(created, 1)
})

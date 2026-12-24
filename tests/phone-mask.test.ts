import assert from "node:assert/strict"
import test from "node:test"
import { caretAfterDigits, digitsBeforeCaret, formatRuPhone, normalizeRuPhone, parseRuPhoneDigits, removeDigitAt } from "../lib/phone"
import { publicInquirySchema } from "../lib/inquiries/validation"

test("маска: любая запись номера приводится к +7 (913) 999-99-99", () => {
  for (const input of ["89139999999", "+79139999999", "79139999999", "9139999999", "+7 913 999-99-99", "+7 (913) 999-99-99"]) {
    assert.equal(formatRuPhone(input), "+7 (913) 999-99-99", input)
    assert.equal(normalizeRuPhone(input), "+7 (913) 999-99-99", input)
  }
})

test("маска: префикс +7 появляется с первой цифры и не дублируется", () => {
  assert.equal(formatRuPhone(""), "")
  assert.equal(formatRuPhone("9"), "+7 (9")
  assert.equal(formatRuPhone("913"), "+7 (913")
  assert.equal(formatRuPhone("9139"), "+7 (913) 9")
  assert.equal(parseRuPhoneDigits("8"), "7")
  assert.equal(parseRuPhoneDigits("7"), "7")
  assert.equal(parseRuPhoneDigits("+7 (913) 999-99-99 доб. 12"), "79139999999")
})

test("маска: Backspace по скобке и дефису удаляет цифру, курсор не застревает", () => {
  const formatted = "+7 (913) 999-99-99"
  // Курсор после «)» — предыдущая цифра 3 (индекс 3 в цифрах «79139999999»).
  assert.equal(removeDigitAt("79139999999", 3), "7919999999")
  // Позиция курсора сохраняется по числу цифр, а не по символам.
  assert.equal(digitsBeforeCaret("+7 (913) 9", 9), 4)
  assert.equal(caretAfterDigits("+7 (913) 9", 4), 7)
})

test("серверная проверка принимает корректный формат +7 (913) 482-19-35 и отсекает мусорные номера", () => {
  const result = publicInquirySchema.safeParse({
    category: "CLEANING",
    phone: "+7 (913) 482-19-35",
    name: "Пётр",
    comment: "Требуется регулярная уборка офисных помещений",
    consent: "true",
    scope: "EXTERNAL",
  })
  assert.equal(result.success, true, result.success ? "" : JSON.stringify(result.error.issues))

  for (const garbage of ["1111111111", "0000000000", "+7 (999) 999-99-99", "+7 (900) 000-00-00", "1234567890"]) {
    const bad = publicInquirySchema.safeParse({
      category: "CLEANING",
      phone: garbage,
      name: "Пётр",
      comment: "Требуется регулярная уборка офисных помещений",
      consent: "true",
      scope: "TERRITORY",
    })
    assert.equal(bad.success, false, `номер-мусор должен отклоняться: ${garbage}`)
  }
})

/**
 * Служебные поля публичной формы обращения, общие для формы в браузере и
 * обработчика. Модуль без серверных зависимостей: его импортирует клиентский код.
 */

/** Одноразовый токен из GET /api/inquiries/form-token. */
export const INQUIRY_TOKEN_FIELD = "formToken"

/**
 * Заголовок с тем же токеном для multipart/form-data: по нему сервер проверяет антиспам
 * до чтения тела (п. 5.9 handoff, защита от подделки запроса с большим телом).
 */
export const INQUIRY_TOKEN_HEADER = "X-Inquiry-Form-Token"

/** Скрытое поле-ловушка: человек его не видит и не заполняет. */
export const INQUIRY_HONEYPOT_FIELD = "website"

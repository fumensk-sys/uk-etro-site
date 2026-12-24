// Русские тексты для служебных кодов ошибок API: на экране сотрудника и арендатора английских
// слов быть не должно. Сервер по-прежнему отдаёт код (его проверяют тесты и клиенты), показ — здесь.
export const UK_PHONE = "+7 (383) 278-72-51"

export const API_ERROR_TEXT: Record<string, string> = {
  FEATURE_DISABLED: "Этот раздел недоступен для вашей роли.",
  FORBIDDEN: "Недостаточно прав для этого действия.",
  UNAUTHORIZED: "Войдите в систему, чтобы продолжить.",
  NOT_FOUND: "Не найдено.",
  ORIGIN_DENIED: "Запрос отклонён. Обновите страницу и повторите.",
  RATE_LIMITED: "Слишком много попыток. Подождите немного и повторите.",
  INVALID: "Проверьте введённые данные.",
  EMPTY: "Нет данных для сохранения.",
  UNAVAILABLE: "Действие сейчас недоступно.",
  UNKNOWN_FIELD: "Проверьте введённые данные.",
  FORBIDDEN_FIELD: "Это поле изменить нельзя.",
  INVALID_IS_ACTIVE: "Проверьте введённые данные.",
  INVALID_NAME: "Проверьте имя и фамилию.",
  INVALID_EMAIL: "Проверьте адрес электронной почты.",
  INVALID_PASSWORD: "Пароль не подходит: он должен быть не короче 12 символов.",
  INVALID_ROLE: "Выберите роль из списка.",
  INVALID_CONTRACT: "Проверьте данные договора.",
  INVALID_PREMISE: "Проверьте выбранное помещение.",
  INVALID_DEPARTMENT: "Выберите действующее подразделение.",
  INVALID_DOCUMENT: "Проверьте документ.",
  INVALID_PROPERTY: "Проверьте данные объекта.",
  BINDING_TENANT_ONLY: "Помещение и договор указывают только для арендатора.",
  BINDING_UNAVAILABLE: "Привязка помещения сейчас недоступна.",
  CONTRACT_NEEDS_PREMISE: "Для договора выберите помещение.",
  DEPARTMENT_NOT_FOUND: "Подразделение не найдено.",
  DEPARTMENT_ONLY_FOR_STAFF: "Подразделение указывают только для сотрудников УК.",
  PREMISE_ONLY_FOR_TENANT: "Помещение указывают только для арендатора.",
  PREMISE_NOT_FOUND: "Помещение не найдено.",
  PREMISE_REQUIRED: "Выберите помещение.",
  TENANT_NOT_FOUND: "Арендатор не найден.",
  ROLE_CHANGE_FORBIDDEN: "Роль этого пользователя изменить нельзя.",
  SELF_ROLE_CHANGE: "Свою роль изменить нельзя.",
  EMAIL_TAKEN: "Этот адрес электронной почты уже занят.",
  ASSIGNEE_INVALID: "Исполнитель не найден среди сотрудников.",
  CONSENT_REQUIRED: "Заполните имя и телефон и подтвердите согласие на обработку данных.",
  IMAGE_REQUIRED: "Приложите изображение.",
  PDF_REQUIRED: "Приложите файл в формате PDF.",
  RESET_INVALID: "Ссылка для смены пароля недействительна или устарела.",
  SMTP_NOT_CONFIGURED: "Отправка писем сейчас не настроена.",
  DELIVERY_FAILED: "Не удалось отправить письмо. Повторите попытку позже.",
  USER_INACTIVE: "Нельзя отправить приглашение отключённому пользователю.",
  INVALID_SEND_INVITE: "Проверьте параметры отправки приглашения.",
  INVALID_TRANSITION: "Это действие сейчас недоступно для заявки.",
  VALIDATION_ERROR: "Проверьте введённые данные.",
  CONFLICT: "Данные уже изменили. Обновите страницу.",
}

const HAS_CYRILLIC = /[\u0400-\u04FF]/

/** Русский текст для ответа API: готовое русское сообщение остаётся, служебный код заменяется. */
export function apiErrorText(error: unknown, fallback = "Не удалось выполнить действие. Повторите позже."): string {
  if (typeof error !== "string" || !error.trim()) return fallback
  const text = error.trim()
  if (HAS_CYRILLIC.test(text)) return text
  return API_ERROR_TEXT[text] ?? fallback
}

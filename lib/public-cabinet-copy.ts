import { getCapability } from "@/lib/capabilities"

/**
 * Тексты главной и «О компании» о кабинете арендатора. Сайт обещает только то, что уже
 * включено: заявки — модуль `helpdesk`, документы — модуль `documents`. Пока модуль
 * выключен, остаются тексты Этапа 1 (tests/public-site-content-contract.test.ts).
 */
export type CabinetFeatures = { requests: boolean; documents: boolean }

export function getCabinetFeatures(): CabinetFeatures {
  return { requests: getCapability("helpdesk").enabled, documents: getCapability("documents").enabled }
}

/** Главная, «Три шага», шаг 03 «Договор и заезд». */
export function moveInStepText({ requests, documents }: CabinetFeatures): string {
  const start = "Подписываем договор и передаём ключи."
  if (requests && documents) return `${start} Дальше заявки на обслуживание и документы — в личном кабинете арендатора.`
  if (requests) return `${start} Дальше заявки на обслуживание — в личном кабинете арендатора.`
  if (documents) return `${start} Документы по аренде — в личном кабинете, сервис — по телефону.`
  return `${start} Дальнейший сервис — по телефону и на следующем этапе в кабинете.`
}

/** Главная и «О компании», карточка «Обратная связь». */
export function feedbackText({ requests }: CabinetFeatures, page: "home" | "about"): string {
  const start = "Вопросы по аренде принимаем по телефону и через форму на сайте."
  if (requests) return `${start} Заявки на обслуживание арендаторы оставляют в личном кабинете.`
  return page === "about" ? `${start} Это не сервис заявок арендатора.` : start
}

/** Главная «Договор при заезде» и «О компании» «Договоры и документы». */
export function documentsText({ documents }: CabinetFeatures): string {
  return documents
    ? "Документы оформляются при заключении договора и хранятся в личном кабинете арендатора."
    : "Документы оформляются при заключении договора. Электронный архив запланирован на следующий этап."
}

/** «О компании», принцип 01 «Прозрачность». */
export function transparencyText({ requests, documents }: CabinetFeatures): string {
  const start = "Условия аренды и контакты публикуются открыто."
  if (requests && documents) return `${start} Заявки, их статусы и документы арендатор видит в личном кабинете.`
  if (requests) return `${start} Заявки и их статусы арендатор видит в личном кабинете.`
  if (documents) return `${start} Документы арендатор видит в личном кабинете.`
  return `${start} Заявки через сайт и документы кабинета появятся позже.`
}

/** «О компании», принцип 02 «Скорость». */
export function speedText({ requests }: CabinetFeatures): string {
  const start = "На звонок и письмо отвечаем в рабочее время."
  return requests
    ? `${start} У каждой заявки на обслуживание есть срок выполнения, он виден в кабинете.`
    : `${start} Сроки сервисных заявок появятся на следующем этапе.`
}

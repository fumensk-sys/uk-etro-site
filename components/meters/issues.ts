/**
 * Причины, по которым строка расчёта не посчитана (коды lib/billing/calc.ts), по-русски и с понятным следующим шагом.
 * Нулевое начисление при нехватке данных не подставляется - экран объясняет, что внести или проверить.
 */

import { formatDateRu } from "@/lib/billing/period"
import { dateFromMessage } from "./format"

export type IssueAction =
  | { kind: "reading"; boundaryDate: string | null; label: string }
  | { kind: "link"; href: string; label: string }

export type IssueInfo = { title: string; hint: string; action: "reading" | "queue" | "meter" | "tariffs" | null }

const ISSUES: Record<string, IssueInfo> = {
  NO_BOUNDARY_READING: {
    title: "Нет показаний на дату смены тарифа",
    hint: "Тариф изменился внутри расчётного периода. Внесите показание прибора на эту дату - расход разделится на два участка.",
    action: "reading",
  },
  NO_READING: {
    title: "Нет показания за период",
    hint: "Показание за этот расчётный период не внесено. Внесите его и подтвердите.",
    action: "reading",
  },
  NO_PREVIOUS_READING: {
    title: "Нет подтверждённого показания за предыдущий период",
    hint: "По правилу расчёта нужно показание за прошлый период. Внесите пропущенное показание и подтвердите его.",
    action: "reading",
  },
  READING_NOT_CONFIRMED: {
    title: "Показание ожидает проверки",
    hint: "Показание за период внесено, но не подтверждено. Подтвердите его на вкладке «Показания» и пересчитайте расчёт.",
    action: "queue",
  },
  READING_RETURNED: {
    title: "Показание возвращено на исправление",
    hint: "Исполнитель или арендатор должен исправить показание. После исправления подтвердите его и пересчитайте расчёт.",
    action: "meter",
  },
  DUPLICATE_READING: {
    title: "За период несколько действующих показаний",
    hint: "Оставьте одно показание за период в карточке прибора.",
    action: "meter",
  },
  INVALID_ORDER: {
    title: "Даты показаний противоречат порядку периодов",
    hint: "Проверьте даты снятия показаний в карточке прибора.",
    action: "meter",
  },
  NEGATIVE_CONSUMPTION: {
    title: "Показание меньше предыдущего",
    hint: "Если прибор заменён или обнулён, оформите замену в карточке прибора; иначе исправьте показание.",
    action: "meter",
  },
  METER_NOT_INSTALLED: {
    title: "Прибор установлен после окончания периода",
    hint: "Прибор не участвует в расчёте за этот период.",
    action: "meter",
  },
  NO_TARIFF: {
    title: "Нет действующего тарифа",
    hint: "На часть периода тариф не задан. Добавьте тариф на разделе «Тарифы» и пересчитайте расчёт.",
    action: "tariffs",
  },
  TARIFF_OVERLAP: {
    title: "Сроки тарифов пересекаются",
    hint: "Закройте прежний тариф днём раньше начала нового на разделе «Тарифы».",
    action: "tariffs",
  },
  TARIFF_UNIT_MISMATCH: {
    title: "Единица тарифа не совпадает с единицей прибора",
    hint: "Исправьте тариф на разделе «Тарифы» или данные прибора.",
    action: "tariffs",
  },
  METER_NOT_ASSIGNED: {
    title: "Прибор не привязан к помещению",
    hint: "Привяжите прибор к помещению или сделайте его общим с долями.",
    action: "meter",
  },
  SHARES_MISSING: {
    title: "Не заданы доли помещений",
    hint: "Задайте доли общего прибора в его карточке: сумма должна быть 100%.",
    action: "meter",
  },
  SHARES_INVALID: {
    title: "Доли помещений заданы неверно",
    hint: "Исправьте доли общего прибора в его карточке: сумма должна быть 100%.",
    action: "meter",
  },
  INVALID_INPUT: {
    title: "Некорректные исходные данные",
    hint: "Проверьте данные прибора, показаний и тарифа.",
    action: "meter",
  },
}

const FALLBACK: IssueInfo = { title: "Расчёт невозможен", hint: "Проверьте данные прибора, показаний и тарифа.", action: "meter" }

export function issueInfo(code: string | null | undefined): IssueInfo {
  return (code && ISSUES[code]) || FALLBACK
}

/** Заголовок с датой границы: «Нет показаний на 01.10 - внесите показание на границе периода». */
export function issueTitle(code: string | null | undefined, message: string | null | undefined) {
  const boundary = code === "NO_BOUNDARY_READING" ? dateFromMessage(message) : null
  if (boundary) return `Нет показаний на ${formatDateRu(boundary).slice(0, 5)} - внесите показание на границе периода`
  return issueInfo(code).title
}

export function issueAction(
  line: { issueCode: string | null; issueMessage: string | null; meter: { id: string } },
  canSubmit: boolean,
): IssueAction | null {
  const info = issueInfo(line.issueCode)
  const meterHref = `/admin/meters/${encodeURIComponent(line.meter.id)}`
  switch (info.action) {
    case "reading":
      return canSubmit
        ? {
            kind: "reading",
            boundaryDate: line.issueCode === "NO_BOUNDARY_READING" ? dateFromMessage(line.issueMessage) : null,
            label: "Внести показание",
          }
        : { kind: "link", href: meterHref, label: "Открыть прибор" }
    case "queue":
      return { kind: "link", href: "/admin/meters?tab=queue", label: "К проверке показаний" }
    case "tariffs":
      return { kind: "link", href: "/admin/tariffs", label: "Открыть тарифы" }
    case "meter":
      return { kind: "link", href: meterHref, label: "Открыть прибор" }
    default:
      return null
  }
}

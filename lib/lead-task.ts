export const LEASE_LEAD_TEMPLATE = "Обработка заявки на аренду"

export function buildLeadTaskDescription(lead: {
  name: string
  phone: string
  email?: string | null
  comment?: string | null
}) {
  const lines = [`Имя: ${lead.name}`, `Телефон: ${lead.phone}`]
  if (lead.email) lines.push(`Email: ${lead.email}`)
  if (lead.comment) lines.push(`Комментарий: ${lead.comment}`)
  return lines.join("\n")
}

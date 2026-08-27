export interface TemplateField {
  key: string
  label: string
  type: "text" | "textarea" | "select" | "number" | "date"
  options?: string[]
  required?: boolean
}

export function parseTemplateFields(raw: string): TemplateField[] {
  try {
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter(
      (field): field is TemplateField =>
        field && typeof field.key === "string" && typeof field.label === "string",
    )
  } catch {
    return []
  }
}

export function serializeTemplate(template: {
  id: string
  name: string
  category: string
  fields: string
  isActive: boolean
}) {
  return {
    id: template.id,
    name: template.name,
    category: template.category,
    fields: parseTemplateFields(template.fields),
    isActive: template.isActive,
  }
}

export type SerializedTemplate = ReturnType<typeof serializeTemplate>

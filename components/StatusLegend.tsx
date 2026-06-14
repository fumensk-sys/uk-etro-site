const legendItems = [
  { label: "Новые", color: "bg-info" },
  { label: "В работе", color: "bg-warning" },
  { label: "Уточнение", color: "bg-brass" },
  { label: "Завершенные", color: "bg-success" },
  { label: "Отклоненные", color: "bg-muted-foreground/60" },
]

export function StatusLegend() {
  return (
    <div className="mb-6 flex flex-wrap items-center gap-4 rounded-xl border bg-muted/20 px-4 py-3 text-sm text-muted-foreground">
      {legendItems.map((item) => (
        <div key={item.label} className="flex items-center gap-2">
          <span className={`h-2.5 w-2.5 rounded-full ${item.color}`} />
          <span>{item.label}</span>
        </div>
      ))}
    </div>
  )
}

const legendItems = [
  { label: "Срочно", color: "bg-red-500" },
  { label: "Высокий", color: "bg-orange-500" },
  { label: "Средний", color: "bg-yellow-500" },
  { label: "В работе", color: "bg-blue-500" },
  { label: "Завершена", color: "bg-emerald-500" },
  { label: "Открыта", color: "bg-slate-400" },
]

export function StatusLegend() {
  return (
    <div className="flex flex-wrap items-center gap-4 rounded-xl border bg-muted/20 px-4 py-3 text-sm text-muted-foreground">
      {legendItems.map((item) => (
        <div key={item.label} className="flex items-center gap-2">
          <span className={`h-2.5 w-2.5 rounded-full ${item.color}`} />
          <span>{item.label}</span>
        </div>
      ))}
    </div>
  )
}

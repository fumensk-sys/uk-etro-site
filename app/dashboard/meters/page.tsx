import { Gauge } from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { EmptyState } from "@/components/EmptyState"
import { getCurrentUserFromCookies } from "@/lib/auth-server"
import { prisma } from "@/lib/prisma"
import { getMeterTypeLabel, getMeterUnit } from "@/lib/labels"

type ReadingRow = {
  id: string
  type: string
  value: number
  consumption: number | null
  readingDate: Date
}

function withConsumption(readings: { id: string; type: string; value: number; readingDate: Date }[]) {
  const last = new Map<string, number>()
  const rows: ReadingRow[] = readings.map((reading) => {
    const prev = last.get(reading.type)
    const consumption = prev !== undefined ? Math.max(0, reading.value - prev) : null
    last.set(reading.type, reading.value)
    return { ...reading, consumption }
  })
  return rows.reverse() // свежие сверху
}

function latestByType(readings: { type: string; value: number }[]) {
  const map = new Map<string, number>()
  for (const reading of readings) map.set(reading.type, reading.value)
  return [...map.entries()]
}

export default async function TenantMetersPage() {
  const user = await getCurrentUserFromCookies()

  const premises = user
    ? await prisma.premise.findMany({
        where: { contracts: { some: { tenantId: user.id } } },
        orderBy: { number: "asc" },
        include: {
          building: { select: { name: true, address: true } },
          meterReadings: {
            orderBy: { readingDate: "asc" },
            select: { id: true, type: true, value: true, readingDate: true },
          },
        },
      })
    : []

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-3xl tracking-tight">Показания счётчиков</h1>
        <p className="mt-1 text-muted-foreground">
          Учёт ресурсов по вашим помещениям — для прозрачности расчётов с управляющей компанией.
        </p>
      </div>

      {premises.length === 0 ? (
        <EmptyState
          icon={Gauge}
          title="Помещений пока нет"
          description="Когда за вами закрепят помещение по договору, здесь появятся показания счётчиков."
        />
      ) : (
        <div className="space-y-6">
          {premises.map((premise) => {
            const rows = withConsumption(premise.meterReadings)
            const latest = latestByType(premise.meterReadings)

            return (
              <Card key={premise.id}>
                <CardHeader>
                  <CardTitle className="text-lg">
                    {premise.title || `${premise.building.name}, помещение ${premise.number}`}
                  </CardTitle>
                  <p className="text-sm text-muted-foreground">{premise.building.address}</p>
                </CardHeader>
                <CardContent>
                  {latest.length > 0 && (
                    <div className="mb-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                      {latest.map(([type, value]) => (
                        <div key={type} className="rounded-xl border bg-muted/30 p-4">
                          <p className="text-sm text-muted-foreground">{getMeterTypeLabel(type)}</p>
                          <p className="mt-1 font-display text-2xl tabular-nums">
                            {value.toLocaleString("ru-RU")}{" "}
                            <span className="font-sans text-sm text-muted-foreground">
                              {getMeterUnit(type)}
                            </span>
                          </p>
                          <p className="mt-0.5 text-xs text-muted-foreground">последнее показание</p>
                        </div>
                      ))}
                    </div>
                  )}

                  {rows.length === 0 ? (
                    <p className="py-6 text-center text-sm text-muted-foreground">
                      Показания ещё не вносились.
                    </p>
                  ) : (
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Дата</TableHead>
                          <TableHead>Счётчик</TableHead>
                          <TableHead className="text-right">Показание</TableHead>
                          <TableHead className="text-right">Расход за период</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {rows.map((row) => (
                          <TableRow key={row.id}>
                            <TableCell>
                              {new Date(row.readingDate).toLocaleDateString("ru-RU")}
                            </TableCell>
                            <TableCell>{getMeterTypeLabel(row.type)}</TableCell>
                            <TableCell className="text-right tabular-nums">
                              {row.value.toLocaleString("ru-RU")} {getMeterUnit(row.type)}
                            </TableCell>
                            <TableCell className="text-right tabular-nums text-muted-foreground">
                              {row.consumption !== null
                                ? `+${row.consumption.toLocaleString("ru-RU")} ${getMeterUnit(row.type)}`
                                : "—"}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  )}
                </CardContent>
              </Card>
            )
          })}
        </div>
      )}
    </div>
  )
}

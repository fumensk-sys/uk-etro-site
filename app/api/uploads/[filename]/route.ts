import { NextResponse } from "next/server"

export const runtime = "nodejs"

// Маршрут Этапа 1 выведен из эксплуатации: файлы выдаются только через /api/files/<id> с проверкой прав
// по объекту-владельцу. Раньше обработчик отдавал любой файл UPLOAD_DIR по имени без сессии, и защищал его
// только proxy (аудит 3.7). Ответ — тот же 404, что и при выключенном флаге.
export async function GET(_request: Request, _context: { params: Promise<{ filename: string }> }) {
  return NextResponse.json({ error: "FEATURE_DISABLED", feature: "documents" }, { status: 404, headers: { "Cache-Control": "no-store" } })
}

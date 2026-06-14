/**
 * Импорт реальных фотографий корпусов заказчика из D:\Work\ETRO\UK\
 * в public/properties/real/*.webp (1600px, q80). Запуск: node scripts/import-real-photos.mjs
 */
import { promises as fs } from "fs"
import path from "path"
import sharp from "sharp"

const sourceDir = path.resolve(process.cwd(), "..")
const targetDir = path.join(process.cwd(), "public", "properties", "real")

// исходник заказчика → имя в public
const mapping = [
  ["140737523252027_348a.jpg", "hq-1.webp"],
  ["30258560143272414_d825.jpg", "hq-2.webp"],
  ["30258560061033963_2b20.jpg", "k41-1.webp"],
  ["dfb4c954-456b-4ac8-bcc7-1f18d4adf360.png", "saturn-1.webp"],
  ["66819dd4-c9f4-4fec-8201-11593c0bb4ff.jpg", "saturn-2.webp"],
]

await fs.mkdir(targetDir, { recursive: true })

for (const [source, target] of mapping) {
  const sourcePath = path.join(sourceDir, source)
  const targetPath = path.join(targetDir, target)

  try {
    await sharp(sourcePath)
      .resize({ width: 1600, withoutEnlargement: true })
      .webp({ quality: 80 })
      .toFile(targetPath)

    const size = (await fs.stat(targetPath)).size
    console.log(`${source} → real/${target} (${(size / 1024).toFixed(0)} КБ)`)
  } catch (error) {
    console.warn(`Пропуск ${source}: ${error.message}`)
  }
}

console.log("Импорт реальных фото завершён.")

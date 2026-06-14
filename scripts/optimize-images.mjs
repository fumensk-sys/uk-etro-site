/**
 * Разовая оптимизация фотографий каталога:
 *   public/properties/*\/N.png (2.4–2.6 МБ) → N.webp (~100–200 КБ, 1600px)
 * плюс пережатие apple-icon.png до 180×180.
 *
 * Запуск: node scripts/optimize-images.mjs  (нужен dev-пакет sharp)
 * После конвертации пути в lib/mock-data.ts и компонентах должны указывать на .webp.
 */
import { promises as fs } from "fs"
import path from "path"
import sharp from "sharp"

const root = process.cwd()
const propertiesDir = path.join(root, "public", "properties")

async function convertDir(dir) {
  const entries = await fs.readdir(dir, { withFileTypes: true })

  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name)

    if (entry.isDirectory()) {
      await convertDir(fullPath)
      continue
    }

    if (!entry.name.toLowerCase().endsWith(".png")) continue

    const target = fullPath.replace(/\.png$/i, ".webp")
    const source = sharp(fullPath)
    const meta = await source.metadata()

    await source
      .resize({ width: Math.min(meta.width ?? 1600, 1600), withoutEnlargement: true })
      .webp({ quality: 80 })
      .toFile(target)

    const before = (await fs.stat(fullPath)).size
    const after = (await fs.stat(target)).size
    console.log(
      `${path.relative(root, fullPath)} → .webp  ${(before / 1024 / 1024).toFixed(2)} МБ → ${(after / 1024).toFixed(0)} КБ`,
    )

    await fs.unlink(fullPath)
  }
}

async function shrinkAppleIcon() {
  const iconPath = path.join(root, "public", "apple-icon.png")

  try {
    const buffer = await sharp(iconPath).resize(180, 180).png({ compressionLevel: 9 }).toBuffer()
    await fs.writeFile(iconPath, buffer)
    console.log(`apple-icon.png → 180×180, ${(buffer.length / 1024).toFixed(0)} КБ`)
  } catch (error) {
    console.warn("apple-icon.png пропущен:", error.message)
  }
}

await convertDir(propertiesDir)
await shrinkAppleIcon()
console.log("Готово.")

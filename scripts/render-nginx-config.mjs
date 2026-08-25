import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const ALLOWED_PORTS = new Set([3001, 3002])

export function renderNginxConfig(input) {
  const port = Number(input.port)
  if (!ALLOWED_PORTS.has(port)) throw new Error("PORT")
  const stagingDir = resolve(input.stagingDir)
  const destination = resolve(input.destination || join(stagingDir, `uketro-${input.releaseId || "rel"}.conf`))
  if (!destination.startsWith(stagingDir)) throw new Error("DESTINATION")
  const templatePath = join(dirname(fileURLToPath(import.meta.url)), "..", "deploy", "nginx", "uketro-site.conf.template")
  let text = readFileSync(templatePath, "utf8")
  const replacements = {
    __LOOPBACK_PORT__: String(port),
    __CERTIFICATE__: input.certificate || "/etc/ssl/uketro/fullchain.pem",
    __CERTIFICATE_KEY__: input.certificateKey || "/etc/ssl/uketro/privkey.pem",
    __CATALOG_ASSET_DIR__: input.catalogAssetDir || "/var/lib/uketro/catalog-assets/20260824",
    __RELEASE_ID__: input.releaseId || "rel",
  }
  for (const [marker, value] of Object.entries(replacements)) {
    text = text.split(marker).join(value)
  }
  if (text.includes("__")) throw new Error("UNRESOLVED_MARKERS")
  mkdirSync(dirname(destination), { recursive: true })
  writeFileSync(destination, text)
  return destination
}

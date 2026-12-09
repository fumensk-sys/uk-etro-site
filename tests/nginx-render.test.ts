import assert from "node:assert/strict"
import { mkdtempSync, readFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import { renderNginxConfig } from "../scripts/render-nginx-config.mjs"

test("nginx renderer accepts only an inventoried loopback port and fills every marker", () => {
  const staging = mkdtempSync(join(tmpdir(), "uketro-nginx-"))
  const dest = renderNginxConfig({
    port: 3001,
    certificate: "/etc/ssl/uketro/fullchain.pem",
    certificateKey: "/etc/ssl/uketro/privkey.pem",
    catalogAssetDir: "/var/lib/uketro/catalog-assets/20260824",
    stagingDir: staging,
    releaseId: "rel-1",
  })
  const text = readFileSync(dest, "utf8")
  assert.match(text, /127\.0\.0\.1:3001/)
  assert.match(text, /return 301 https:\/\/uketro\.ru/)
  assert.match(text, /location \/catalog-assets\//)
  assert.match(text, /alias \/var\/lib\/uketro\/catalog-assets\/20260824\//)
  assert.match(text, /location \/properties\/ \{[\s\S]*root \/var\/lib\/uketro\/catalog-assets\/20260824;[\s\S]*try_files \$uri @uketro_app;/)
  assert.match(text, /location @uketro_app \{[\s\S]*proxy_pass http:\/\/127\.0\.0\.1:3001;/)
  assert.doesNotMatch(text, /location \/properties\/ \{[\s\S]*alias \/var\/lib\/uketro\/catalog-assets\/20260824\/properties\//)
  assert.match(text, /max-age=31536000, immutable/)
  assert.match(text, /server_name uketro\.ru;[\s\S]*\n  client_max_body_size 32m;/)
  assert.match(text, /location \/api\/ingest\/ \{[\s\S]*client_max_body_size 64m;[\s\S]*proxy_pass http:\/\/127\.0\.0\.1:3001;/)
  assert.match(text, /location \/api\/connector\/ \{[\s\S]*client_max_body_size 1m;[\s\S]*proxy_pass http:\/\/127\.0\.0\.1:3001;/)
  assert.doesNotMatch(text, /\blimit_req\b/, "nginx не должен резать авторизованный коннектор окном limit_req")
  assert.doesNotMatch(text, /__/)
  assert.ok(dest.startsWith(staging))
})

test("nginx renderer rejects a foreign destination and unknown port", () => {
  const staging = mkdtempSync(join(tmpdir(), "uketro-nginx-"))
  assert.throws(() => renderNginxConfig({ port: 80, stagingDir: staging, releaseId: "r" }), /PORT/)
  assert.throws(
    () =>
      renderNginxConfig({
        port: 3001,
        stagingDir: staging,
        destination: join(tmpdir(), "outside.conf"),
        releaseId: "r",
      }),
    /DESTINATION/,
  )
})

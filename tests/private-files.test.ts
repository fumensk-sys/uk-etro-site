import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import test from "node:test"
import { fileURLToPath } from "node:url"
import { NextRequest } from "next/server"
import { GET as getUpload } from "../app/api/uploads/[filename]/route"
import { GET as downloadDocument } from "../app/api/documents/[id]/download/route"
import { getUploadsDirectory, resolveUploadPath } from "../lib/file-storage"

const root = join(dirname(fileURLToPath(import.meta.url)), "..")

test("guessed upload names never return file bytes", async () => {
  const response = await getUpload(
    new NextRequest("https://uketro.ru/api/uploads/guessed-secret.pdf"),
    { params: Promise.resolve({ filename: "guessed-secret.pdf" }) },
  )
  assert.equal(response.status, 404)
  assert.deepEqual(await response.json(), {
    error: "FEATURE_DISABLED",
    feature: "documents",
  })
  assert.notEqual(response.headers.get("content-type")?.includes("application/pdf"), true)
  assert.notEqual(response.headers.get("cache-control")?.includes("public"), true)
})

test("disabled document download returns 404 and does not redirect to /uploads", async () => {
  const response = await downloadDocument(
    new NextRequest("https://uketro.ru/api/documents/doc-1/download"),
    { params: Promise.resolve({ id: "doc-1" }) },
  )
  assert.equal(response.status, 404)
  assert.deepEqual(await response.json(), {
    error: "FEATURE_DISABLED",
    feature: "documents",
  })
  assert.equal(response.headers.get("location"), null)
})

test("UPLOAD_DIR must be absolute in production", () => {
  const env = process.env as { NODE_ENV?: string; UPLOAD_DIR?: string }
  const previousEnv = env.NODE_ENV
  const previousDir = env.UPLOAD_DIR
  env.NODE_ENV = "production"
  delete env.UPLOAD_DIR
  try {
    assert.throws(() => getUploadsDirectory(), /UPLOAD_DIR/)
    env.UPLOAD_DIR = "relative/uploads"
    assert.throws(() => getUploadsDirectory(), /UPLOAD_DIR/)
  } finally {
    env.NODE_ENV = previousEnv
    if (previousDir === undefined) delete env.UPLOAD_DIR
    else env.UPLOAD_DIR = previousDir
  }
})

test("resolved upload paths stay inside the configured directory", () => {
  const previous = process.env.UPLOAD_DIR
  process.env.UPLOAD_DIR = "/var/lib/uk-etro/uploads"
  try {
    const resolved = resolveUploadPath("../etc/passwd")
    assert.equal(resolved.includes("etc"), false)
    assert.match(resolved.replaceAll("\\", "/"), /\/passwd$|\/passwd$/)
    assert.match(resolved.replaceAll("\\", "/"), /uk-etro\/uploads/)
  } finally {
    if (previous === undefined) delete process.env.UPLOAD_DIR
    else process.env.UPLOAD_DIR = previous
  }
})

test("next.config no longer rewrites /uploads", () => {
  const source = readFileSync(join(root, "next.config.mjs"), "utf8")
  assert.doesNotMatch(source, /source:\s*\"\/uploads/)
  assert.doesNotMatch(source, /rewrites\s*\(/)
})

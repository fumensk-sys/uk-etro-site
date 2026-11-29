import assert from "node:assert/strict"
import test from "node:test"
import { fileResponseHeaders, isInlineSafe } from "../lib/files/serve"

const headers = (mime: string, requested?: "inline" | "attachment") => fileResponseHeaders({ mime, size: 10, originalName: "файл с пробелом" }, requested)

test("предпросмотр в браузере — только JPEG, PNG, WebP, GIF и PDF", () => {
  for (const mime of ["image/jpeg", "image/png", "image/webp", "image/gif", "application/pdf"]) {
    const h = headers(mime)
    assert.match(h["Content-Disposition"]!, /^inline;/, mime)
    assert.equal(h["Content-Type"], mime)
  }
  assert.match(headers("application/pdf", "attachment")["Content-Disposition"]!, /^attachment;/, "явное скачивание сохраняется")
})

test("SVG никогда не открывается в браузере: attachment, нейтральный тип, nosniff — даже при запросе inline", () => {
  for (const mime of ["image/svg+xml", "IMAGE/SVG+XML; charset=utf-8", "text/html", "application/xhtml+xml", "text/xml", "application/javascript", "text/plain"]) {
    const h = headers(mime, "inline")
    assert.match(h["Content-Disposition"]!, /^attachment;/, mime)
    assert.equal(h["Content-Type"], "application/octet-stream", mime)
    assert.equal(isInlineSafe(mime), false)
  }
  // Офисные документы скачиваются со своим типом: Office открывает их корректно, активного содержимого браузер не исполняет.
  const docx = headers("application/vnd.openxmlformats-officedocument.wordprocessingml.document", "inline")
  assert.match(docx["Content-Disposition"]!, /^attachment;/)
  assert.equal(docx["Content-Type"], "application/vnd.openxmlformats-officedocument.wordprocessingml.document")
})

test("общие заголовки: без кэша, без угадывания типа, песочница CSP", () => {
  const h = headers("image/png")
  assert.equal(h["Cache-Control"], "private, no-store")
  assert.equal(h["X-Content-Type-Options"], "nosniff")
  assert.match(h["Content-Security-Policy"]!, /sandbox/)
  assert.match(h["Content-Security-Policy"]!, /default-src 'none'/)
  assert.match(h["Content-Disposition"]!, /filename\*=UTF-8''/, "имя по RFC 5987")
})

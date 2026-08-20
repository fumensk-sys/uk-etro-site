import assert from "node:assert/strict"
import { test } from "node:test"

test("UPLOAD_DIR overrides the release directory", async () => {
  const previous = process.env.UPLOAD_DIR
  process.env.UPLOAD_DIR = "/var/lib/uk-etro/uploads"
  try {
    const fileStorage = await import("../lib/file-storage")
    assert.equal(fileStorage.getUploadsDirectory(), "/var/lib/uk-etro/uploads")
  } finally {
    if (previous === undefined) delete process.env.UPLOAD_DIR
    else process.env.UPLOAD_DIR = previous
  }
})

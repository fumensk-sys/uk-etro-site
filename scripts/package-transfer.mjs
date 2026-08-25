import { execFileSync } from "node:child_process"
import { existsSync } from "node:fs"
import { join } from "node:path"

const EXCLUDE = [
  /^\.env$/,
  /^\.env\.(?!example$)/,
  /^prisma\/seed\.ts$/,
  /^TEST_USERS_LOCAL\.txt$/,
  /^uploads\//,
]

const GIT = process.env.GIT_EXE || "C:\\\\Program Files\\\\Git\\\\cmd\\\\git.EXE"

export function listTransferEntries(cwd = process.cwd()) {
  let entries = []
  try {
    const gitBin = existsSync(GIT) ? GIT : "git"
    const raw = execFileSync(
      gitBin,
      ["-c", `safe.directory=${cwd}`, "-c", "safe.directory=D:/Терре/САЙТ УК ЭТРО/work/github-main", "-C", cwd, "ls-files"],
      { encoding: "utf8" },
    )
    entries = raw.split(/\r?\n/).filter(Boolean)
  } catch {
    entries = []
  }
  if (existsSync(join(cwd, ".env.example")) && !entries.includes(".env.example")) {
    entries.push(".env.example")
  }
  return entries.filter((entry) => !EXCLUDE.some((rule) => rule.test(entry.replaceAll("\\\\", "/"))))
}

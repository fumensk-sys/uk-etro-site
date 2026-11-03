// Контрольные письма для тестов: вымышленные адреса и содержимое.

export const PDF = Buffer.from("%PDF-1.4\n% connector fixture\n%%EOF\n")
export const EICAR = Buffer.from("X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*")

export function mail(options: {
  id: number
  from?: string
  to?: string
  cc?: string
  subject?: string
  attachments?: Array<{ name: string; type: string; content: Buffer }>
}): Buffer {
  const boundary = `b-${options.id}`
  const subject = options.subject ?? `Счёт № ${options.id}`
  const encodedSubject = `=?UTF-8?B?${Buffer.from(subject, "utf8").toString("base64")}?=`
  const lines = [
    `From: =?UTF-8?B?${Buffer.from("Бухгалтерия", "utf8").toString("base64")}?= <${options.from ?? "buh@tenant.example.ru"}>`,
    `To: ${options.to ?? "arenda@uk.example.ru"}`,
    ...(options.cc ? [`Cc: ${options.cc}`] : []),
    `Subject: ${encodedSubject}`,
    `Date: Tue, 06 Oct 2026 10:15:0${options.id % 10} +0700`,
    `Message-ID: <fixture-${options.id}@mail.example.ru>`,
    "MIME-Version: 1.0",
    `Content-Type: multipart/mixed; boundary="${boundary}"`,
    "",
    `--${boundary}`,
    "Content-Type: text/plain; charset=koi8-r",
    "Content-Transfer-Encoding: base64",
    "",
    koi8("Добрый день! Документы во вложении.").toString("base64"),
    `--${boundary}`,
    "Content-Type: text/html; charset=utf-8",
    "",
    "<p>Добрый день!</p>",
  ]
  for (const attachment of options.attachments ?? []) {
    lines.push(
      `--${boundary}`,
      `Content-Type: ${attachment.type}; name="=?UTF-8?B?${Buffer.from(attachment.name).toString("base64")}?="`,
      "Content-Transfer-Encoding: base64",
      `Content-Disposition: attachment; filename="=?UTF-8?B?${Buffer.from(attachment.name).toString("base64")}?="`,
      "",
      attachment.content.toString("base64"),
    )
  }
  lines.push(`--${boundary}--`, "")
  return Buffer.from(lines.join("\r\n"), "utf8")
}

// Кириллица в KOI8-R: старые почтовые клиенты всё ещё так пишут.
const KOI8 = "юабцдефгхийклмнопярстужвьызшэщчъЮАБЦДЕФГХИЙКЛМНОПЯРСТУЖВЬЫЗШЭЩЧЪ"
function koi8(text: string): Buffer {
  return Buffer.from([...text].map((char) => {
    const index = KOI8.indexOf(char)
    if (index >= 0) return 0xc0 + index
    return char.charCodeAt(0) < 128 ? char.charCodeAt(0) : 0x3f
  }))
}

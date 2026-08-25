import { NextResponse } from "next/server"
import { DocumentType, SbisStatus } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { requireCurrentUser } from "@/lib/auth-server"
import { serializeDocument } from "@/lib/contract-serializers"
import { saveUploadFile, validateUploadFile } from "@/lib/file-storage"
import { sendMailSafe } from "@/lib/mailer"
import { requireCapability } from "@/lib/route-guards"

export const runtime = "nodejs"

function unauthorized() {
  return NextResponse.json({ error: "Требуется авторизация." }, { status: 401 })
}

function forbidden() {
  return NextResponse.json({ error: "Доступ запрещен." }, { status: 403 })
}

function mapDocumentType(type?: string) {
  if (type === "act") return DocumentType.ACT
  if (type === "invoice") return DocumentType.INVOICE
  if (type === "addendum") return DocumentType.ADD_AGREEMENT
  return DocumentType.CONTRACT
}

export async function POST(request: Request) {
  const disabled = requireCapability("documents")
  if (disabled) return disabled

  const user = await requireCurrentUser(request)

  if (!user) return unauthorized()
  if (user.role !== "ADMIN" && user.role !== "EMPLOYEE") return forbidden()

  const formData = await request.formData()
  const contractId = formData.get("contractId")
  const title = formData.get("title")
  const type = formData.get("type")
  const file = formData.get("file")

  if (
    typeof contractId !== "string" ||
    !(file instanceof File)
  ) {
      return NextResponse.json(
      { error: "Требуются contractId и файл." },
      { status: 400 }
    )
  }

  const contract = await prisma.contract.findUnique({
    where: { id: contractId },
    select: {
      id: true,
      contractNumber: true,
      tenant: { select: { email: true, firstName: true } },
    },
  })

  if (!contract) {
    return NextResponse.json({ error: "Договор не найден." }, { status: 404 })
  }

  const validationError = validateUploadFile(file)

  if (validationError) {
    return NextResponse.json({ error: validationError }, { status: 400 })
  }

  const storedFile = await saveUploadFile(file)

  const document = await prisma.document.create({
    data: {
      contractId,
      title: typeof title === "string" && title.trim() ? title.trim() : file.name,
      type: mapDocumentType(typeof type === "string" ? type : undefined),
      fileUrl: storedFile.fileUrl,
      sbisStatus: SbisStatus.PENDING,
    },
  })

  // ТЗ 5.3: e-mail арендатору при появлении нового документа
  if (contract.tenant?.email) {
    void sendMailSafe({
      to: contract.tenant.email,
      subject: `Новый документ по договору ${contract.contractNumber}`,
      text:
        `В вашем личном кабинете появился новый документ: «${document.title}».\n` +
        `Откройте раздел «Договоры и документы», чтобы ознакомиться и скачать PDF.`,
    })
  }

  return NextResponse.json(
    {
      document: serializeDocument(document),
    },
    { status: 201 }
  )
}

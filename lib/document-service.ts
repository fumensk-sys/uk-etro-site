import { SbisStatus } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { serializeDocument } from "@/lib/contract-serializers"

export async function sendDocumentToSbis(documentId: string) {
  const existingDocument = await prisma.document.findUnique({
    where: { id: documentId },
  })

  if (!existingDocument) {
    return null
  }

  const updatedDocument = await prisma.document.update({
    where: { id: documentId },
    data: {
      sbisStatus: SbisStatus.SENT,
    },
  })

  return serializeDocument(updatedDocument)
}

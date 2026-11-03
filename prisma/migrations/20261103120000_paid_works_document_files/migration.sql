-- Документ платных работ ссылается на файл общего хранилища (контракт платформы, раздел 6).
-- До этой миграции документы не создавались, поэтому существующих строк нет.

-- AlterEnum
ALTER TYPE "PaidWorkEventType" ADD VALUE 'INCLUDED';

-- CreateIndex
CREATE UNIQUE INDEX "PaidWorkDocument_fileId_key" ON "PaidWorkDocument"("fileId");

-- AddForeignKey
ALTER TABLE "PaidWorkDocument" ADD CONSTRAINT "PaidWorkDocument_fileId_fkey" FOREIGN KEY ("fileId") REFERENCES "StoredFile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

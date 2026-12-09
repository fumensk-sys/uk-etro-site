-- AlterTable
ALTER TABLE "MailLink" ADD COLUMN "staffUserId" TEXT,
ADD COLUMN "departmentId" TEXT;

-- CreateIndex
CREATE INDEX "MailLink_staffUserId_idx" ON "MailLink"("staffUserId");

-- CreateIndex
CREATE INDEX "MailLink_departmentId_idx" ON "MailLink"("departmentId");

-- CreateIndex
CREATE UNIQUE INDEX "MailLink_messageId_staffUserId_key" ON "MailLink"("messageId", "staffUserId");

-- CreateIndex
CREATE UNIQUE INDEX "MailLink_messageId_departmentId_key" ON "MailLink"("messageId", "departmentId");

-- AddForeignKey
ALTER TABLE "MailLink" ADD CONSTRAINT "MailLink_staffUserId_fkey" FOREIGN KEY ("staffUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MailLink" ADD CONSTRAINT "MailLink_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "Department"("id") ON DELETE CASCADE ON UPDATE CASCADE;

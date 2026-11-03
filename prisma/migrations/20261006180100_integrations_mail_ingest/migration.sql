-- CreateEnum
CREATE TYPE "MailSourceKind" AS ENUM ('EXCHANGE_MAILBOX', 'JOURNAL_DIRECTORY', 'ARCHIVE_IMPORT');

-- CreateEnum
CREATE TYPE "MailDirection" AS ENUM ('INBOUND', 'OUTBOUND', 'INTERNAL', 'UNKNOWN');

-- CreateEnum
CREATE TYPE "MailMessageState" AS ENUM ('RECEIVING', 'COMPLETE');

-- CreateEnum
CREATE TYPE "MailParticipantRole" AS ENUM ('FROM', 'TO', 'CC', 'REPLY_TO');

-- CreateEnum
CREATE TYPE "MailScanStatus" AS ENUM ('CLEAN', 'INFECTED', 'ERROR', 'NOT_SCANNED');

-- CreateEnum
CREATE TYPE "MailAttachmentState" AS ENUM ('AWAITING_UPLOAD', 'STORED', 'QUARANTINED', 'REJECTED');

-- CreateEnum
CREATE TYPE "ConnectorStatus" AS ENUM ('OK', 'DEGRADED', 'STOPPING');

-- CreateEnum
CREATE TYPE "ConnectorErrorStage" AS ENUM ('FETCH', 'PARSE', 'SCAN', 'SEND', 'FILE', 'CONFIG');

-- CreateTable
CREATE TABLE "MailSource" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "kind" "MailSourceKind" NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MailSource_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MailMessage" (
    "id" TEXT NOT NULL,
    "dedupKey" TEXT NOT NULL,
    "messageId" TEXT,
    "inReplyTo" TEXT,
    "references" TEXT[],
    "sentAt" TIMESTAMP(3),
    "subject" TEXT NOT NULL,
    "fromAddress" TEXT NOT NULL,
    "fromName" TEXT,
    "direction" "MailDirection" NOT NULL,
    "text" TEXT NOT NULL,
    "htmlSanitized" TEXT,
    "externalImagesBlocked" BOOLEAN NOT NULL DEFAULT false,
    "messageIdConflict" BOOLEAN NOT NULL DEFAULT false,
    "state" "MailMessageState" NOT NULL DEFAULT 'RECEIVING',
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "MailMessage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MailParticipant" (
    "id" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "role" "MailParticipantRole" NOT NULL,
    "address" TEXT NOT NULL,
    "name" TEXT,
    "position" INTEGER NOT NULL,

    CONSTRAINT "MailParticipant_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MailMessageOrigin" (
    "id" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "sourceId" TEXT NOT NULL,
    "itemKey" TEXT NOT NULL,
    "folder" TEXT,
    "itemReceivedAt" TIMESTAMP(3),
    "rawSha256" TEXT NOT NULL,
    "rawSize" INTEGER NOT NULL,
    "connectorId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MailMessageOrigin_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MailAttachment" (
    "id" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "partKey" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "declaredType" TEXT NOT NULL,
    "detectedType" TEXT,
    "size" INTEGER NOT NULL,
    "sha256" TEXT NOT NULL,
    "contentId" TEXT,
    "inline" BOOLEAN NOT NULL DEFAULT false,
    "scanStatus" "MailScanStatus" NOT NULL,
    "scanEngine" TEXT,
    "scanSignature" TEXT,
    "scannedAt" TIMESTAMP(3),
    "state" "MailAttachmentState" NOT NULL,
    "reason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MailAttachment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MailBlob" (
    "sha256" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "detectedType" TEXT NOT NULL,
    "storageKey" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MailBlob_pkey" PRIMARY KEY ("sha256")
);

-- CreateTable
CREATE TABLE "ConnectorHeartbeat" (
    "connectorId" TEXT NOT NULL,
    "version" TEXT NOT NULL,
    "status" "ConnectorStatus" NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL,
    "sentAt" TIMESTAMP(3) NOT NULL,
    "lastSuccessAt" TIMESTAMP(3),
    "queuePending" INTEGER NOT NULL,
    "queueUncertain" INTEGER NOT NULL,
    "queueFailed" INTEGER NOT NULL,
    "queueQuarantined" INTEGER NOT NULL,
    "sources" JSONB NOT NULL,
    "receivedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ConnectorHeartbeat_pkey" PRIMARY KEY ("connectorId")
);

-- CreateTable
CREATE TABLE "ConnectorError" (
    "id" TEXT NOT NULL,
    "connectorId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "stage" "ConnectorErrorStage" NOT NULL,
    "code" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "sourceKey" TEXT,
    "itemKey" TEXT,
    "attempts" INTEGER NOT NULL,
    "occurredAt" TIMESTAMP(3) NOT NULL,
    "resolvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ConnectorError_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "MailSource_key_key" ON "MailSource"("key");

-- CreateIndex
CREATE UNIQUE INDEX "MailMessage_dedupKey_key" ON "MailMessage"("dedupKey");

-- CreateIndex
CREATE INDEX "MailMessage_messageId_idx" ON "MailMessage"("messageId");

-- CreateIndex
CREATE INDEX "MailMessage_sentAt_idx" ON "MailMessage"("sentAt");

-- CreateIndex
CREATE INDEX "MailParticipant_address_idx" ON "MailParticipant"("address");

-- CreateIndex
CREATE INDEX "MailParticipant_messageId_idx" ON "MailParticipant"("messageId");

-- CreateIndex
CREATE INDEX "MailMessageOrigin_messageId_idx" ON "MailMessageOrigin"("messageId");

-- CreateIndex
CREATE UNIQUE INDEX "MailMessageOrigin_sourceId_itemKey_key" ON "MailMessageOrigin"("sourceId", "itemKey");

-- CreateIndex
CREATE INDEX "MailAttachment_sha256_state_idx" ON "MailAttachment"("sha256", "state");

-- CreateIndex
CREATE UNIQUE INDEX "MailAttachment_messageId_partKey_key" ON "MailAttachment"("messageId", "partKey");

-- CreateIndex
CREATE UNIQUE INDEX "MailBlob_storageKey_key" ON "MailBlob"("storageKey");

-- CreateIndex
CREATE INDEX "ConnectorError_resolvedAt_idx" ON "ConnectorError"("resolvedAt");

-- CreateIndex
CREATE UNIQUE INDEX "ConnectorError_connectorId_key_key" ON "ConnectorError"("connectorId", "key");

-- AddForeignKey
ALTER TABLE "MailParticipant" ADD CONSTRAINT "MailParticipant_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "MailMessage"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MailMessageOrigin" ADD CONSTRAINT "MailMessageOrigin_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "MailMessage"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MailMessageOrigin" ADD CONSTRAINT "MailMessageOrigin_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "MailSource"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MailAttachment" ADD CONSTRAINT "MailAttachment_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "MailMessage"("id") ON DELETE CASCADE ON UPDATE CASCADE;


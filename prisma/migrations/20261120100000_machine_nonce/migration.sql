-- CreateTable
CREATE TABLE "MachineNonce" (
    "nonce" TEXT NOT NULL,
    "connectorId" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MachineNonce_pkey" PRIMARY KEY ("nonce")
);

-- CreateIndex
CREATE INDEX "MachineNonce_expiresAt_idx" ON "MachineNonce"("expiresAt");


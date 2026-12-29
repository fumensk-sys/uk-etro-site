-- CreateIndex
CREATE INDEX "RequestEvent_requestId_toStatus_createdAt_idx" ON "RequestEvent"("requestId", "toStatus", "createdAt");

-- CreateIndex
CREATE INDEX "MailMessage_state_triageStatus_receivedAt_idx" ON "MailMessage"("state", "triageStatus", "receivedAt");

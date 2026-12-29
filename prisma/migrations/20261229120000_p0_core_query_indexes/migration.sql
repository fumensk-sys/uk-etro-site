-- CreateIndex
CREATE INDEX "User_role_isActive_idx" ON "User"("role", "isActive");

-- CreateIndex
CREATE INDEX "Contract_tenantId_status_idx" ON "Contract"("tenantId", "status");

-- CreateIndex
CREATE INDEX "Contract_premiseId_idx" ON "Contract"("premiseId");

-- CreateIndex
CREATE INDEX "Request_status_slaDeadline_idx" ON "Request"("status", "slaDeadline");

-- CreateIndex
CREATE INDEX "Request_assignedToId_status_idx" ON "Request"("assignedToId", "status");

-- CreateIndex
CREATE INDEX "Request_authorId_isPlanned_createdAt_idx" ON "Request"("authorId", "isPlanned", "createdAt");

-- CreateIndex
CREATE INDEX "Request_premiseId_idx" ON "Request"("premiseId");

-- Additive only: two indexes, no table or data changes.
-- LoginAttempt(ip, createdAt): per-IP failed-login counts (lib/login-protection.ts).
-- NotFoundLog(path): the 404 logger's update-by-path (lib/not-found-log.ts).
-- Rollback: DROP INDEX "LoginAttempt_ip_createdAt_idx"; DROP INDEX "NotFoundLog_path_idx";

-- CreateIndex
CREATE INDEX "LoginAttempt_ip_createdAt_idx" ON "LoginAttempt"("ip", "createdAt");

-- CreateIndex
CREATE INDEX "NotFoundLog_path_idx" ON "NotFoundLog"("path");

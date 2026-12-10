-- Billing: manual "pause monitoring" switch for overdue companies.
-- Additive and nullable — safe to run on prod. Run in Supabase SQL editor.
ALTER TABLE "Company" ADD COLUMN IF NOT EXISTS "monitoringPausedAt" TIMESTAMP(3);

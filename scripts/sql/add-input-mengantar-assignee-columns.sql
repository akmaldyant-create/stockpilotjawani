-- Simpan handler Scalev dan `_id` user Mengantar hasil resolusi mapping. Aditif dan
-- idempoten; jalankan via `prisma db execute` karena schema production memiliki drift.

ALTER TABLE "InputMengantarOrder" ADD COLUMN IF NOT EXISTS "scalevHandlerId" TEXT;
ALTER TABLE "InputMengantarOrder" ADD COLUMN IF NOT EXISTS "scalevHandlerName" TEXT;
ALTER TABLE "InputMengantarOrder" ADD COLUMN IF NOT EXISTS "scalevHandlerEmail" TEXT;
ALTER TABLE "InputMengantarOrder" ADD COLUMN IF NOT EXISTS "mengantarAssigneeId" TEXT;

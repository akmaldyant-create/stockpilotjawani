-- Mapping stabil antara ID handler Scalev dan `_id` user Mengantar. Nama/email hanya
-- snapshot tampilan. Aditif dan idempoten untuk schema production yang memiliki drift.

CREATE TABLE IF NOT EXISTS "InputMengantarHandlerMapping" (
  "id" TEXT NOT NULL,
  "scalevHandlerId" TEXT NOT NULL,
  "scalevHandlerName" TEXT NOT NULL,
  "scalevHandlerEmail" TEXT,
  "mengantarAssigneeId" TEXT NOT NULL,
  "mengantarAssigneeName" TEXT NOT NULL,
  "mengantarAssigneeEmail" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "InputMengantarHandlerMapping_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "InputMengantarHandlerMapping_scalevHandlerId_key"
  ON "InputMengantarHandlerMapping"("scalevHandlerId");
CREATE UNIQUE INDEX IF NOT EXISTS "InputMengantarHandlerMapping_mengantarAssigneeId_key"
  ON "InputMengantarHandlerMapping"("mengantarAssigneeId");
CREATE INDEX IF NOT EXISTS "InputMengantarHandlerMapping_scalevHandlerName_idx"
  ON "InputMengantarHandlerMapping"("scalevHandlerName");
CREATE INDEX IF NOT EXISTS "InputMengantarHandlerMapping_mengantarAssigneeName_idx"
  ON "InputMengantarHandlerMapping"("mengantarAssigneeName");

-- Menyimpan notes Scalev yang sudah disetujui agar gerbang "Perlu Dicek" tetap
-- bisa diverifikasi ulang tanpa membuka jalur langsung ke "Siap Input".
ALTER TABLE "InputMengantarOrder"
ADD COLUMN "reviewedNotes" TEXT;

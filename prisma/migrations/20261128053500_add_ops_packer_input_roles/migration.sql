-- Tambahkan 3 role baru sesuai struktur operasional Stokin:
-- OPS_ADMIN (Admin Ops), PACKER (Staff Packing), INPUT_STAFF (Staff Input Mengantar).
-- Label UI OWNER diubah menjadi Super Admin tanpa mengubah nilai enum agar zero-downtime.
ALTER TYPE "UserRole" ADD VALUE IF NOT EXISTS 'OPS_ADMIN';
ALTER TYPE "UserRole" ADD VALUE IF NOT EXISTS 'PACKER';
ALTER TYPE "UserRole" ADD VALUE IF NOT EXISTS 'INPUT_STAFF';

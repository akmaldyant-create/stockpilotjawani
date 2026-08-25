-- Tambahkan role baca-saja untuk melihat inventory seluruh gudang.
-- IF NOT EXISTS menjaga migration idempotent terhadap database yang sudah dipatch manual.
ALTER TYPE "UserRole" ADD VALUE IF NOT EXISTS 'STOCK_VIEWER';

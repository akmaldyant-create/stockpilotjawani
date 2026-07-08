import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { reprioritizeInputMengantar } from "@/lib/mengantar-prioritize";

export const maxDuration = 60;

// Hitung ulang prioritas fulfillment atas order yang tersimpan (bucket "ready" & "stok_kurang")
// memakai stok TERKINI — TANPA narik ulang dari Scalev. Dipanggil otomatis saat halaman Input
// Mengantar dibuka (biar antrian selalu segar terhadap stok sekarang, mis. setelah restock)
// dan bisa juga dipicu manual lewat tombol "Prioritaskan Ulang".
export async function POST() {
  try {
    const result = await reprioritizeInputMengantar(prisma);
    return NextResponse.json({ success: true, ...result });
  } catch (error) {
    console.error("Reprioritize error:", error);
    return NextResponse.json(
      { error: "Gagal memprioritaskan ulang: " + (error instanceof Error ? error.message : "Unknown") },
      { status: 500 },
    );
  }
}

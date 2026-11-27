import { NextResponse } from "next/server";
import { requireApiAccess } from "@/lib/access";
import { prisma } from "@/lib/prisma";

export async function GET() {
  try {
    const auth = await requireApiAccess("/api/products/categories", "GET");
    if (auth.response) return auth.response;
    const categories = await prisma.product.findMany({
      where: { isActive: true, category: { not: null } },
      select: { category: true },
      distinct: ["category"],
      orderBy: { category: "asc" },
    });
    return NextResponse.json(
      categories.map((c) => c.category).filter(Boolean)
    );
  } catch (error) {
    console.error("Categories API error:", error);
    return NextResponse.json([], { status: 503 });
  }
}

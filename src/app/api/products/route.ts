import { NextRequest, NextResponse } from "next/server";
import { productSchema } from "@/lib/validators";
import { isStockpilotReadOnlyRequest } from "@/lib/server-api-auth";
import { STOCKPILOT_READ_ONLY_PRODUCT_VIEWS } from "@/lib/ads-reporting-catalog";
import { getAccess } from "@/lib/access";
import { canManageMasterData, canViewCost, deniesProductApi } from "@/lib/roles";
import { getAdsReportingCosts } from "@/domains/products/ads-reporting";
import {
  createProductWithInventory,
  getSkuCatalog,
  getSkuSearch,
  listActiveProducts,
} from "@/domains/products/catalog";

export const maxDuration = 10;

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const readOnlyRequest = isStockpilotReadOnlyRequest(request);
    const requestedView = searchParams.get("view");
    const wantsReadOnlyView =
      requestedView != null && STOCKPILOT_READ_ONLY_PRODUCT_VIEWS.has(requestedView);

    if (readOnlyRequest) {
      if (!wantsReadOnlyView) {
        return NextResponse.json(
          {
            error:
              "Token read-only hanya dapat mengakses katalog SKU, pencarian produk, atau biaya reporting iklan",
          },
          { status: 400 },
        );
      }
      if (requestedView === "ads-reporting-costs") return await getAdsReportingCosts(request);
      if (requestedView === "sku-search") return await getSkuSearch(request);
      return await getSkuCatalog(request);
    }
    if (wantsReadOnlyView) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const access = await getAccess();
    if (!access) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (deniesProductApi(access)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const allowCost = canViewCost(access);
    const result = await listActiveProducts(searchParams, { allowCostSort: allowCost });
    if (!allowCost) {
      return NextResponse.json({
        ...result,
        products: result.products.map((p) => ({
          ...p,
          hpp: null,
          manualHpp: null,
          initialHpp: null,
        })),
      });
    }
    return NextResponse.json(result);
  } catch (error) {
    console.error("Products API error:", error);
    return NextResponse.json(
      { error: "Database connection failed", products: [], total: 0, page: 1, totalPages: 0 },
      { status: 503 },
    );
  }
}

export async function POST(request: NextRequest) {
  const access = await getAccess();
  if (!access) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!canManageMasterData(access)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const body = await request.json();
  const parsed = productSchema.safeParse(body);

  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.flatten().fieldErrors },
      { status: 400 },
    );
  }

  const result = await createProductWithInventory(parsed.data);
  if (result.conflict) {
    return NextResponse.json(
      { error: { sku: ["SKU sudah digunakan"] } },
      { status: 400 },
    );
  }

  if (!canViewCost(access)) {
    return NextResponse.json(
      { ...result.product, manualHpp: null, initialHpp: null },
      { status: 201 },
    );
  }
  return NextResponse.json(result.product, { status: 201 });
}

import { NextRequest, NextResponse } from "next/server";
import { getAccess } from "@/lib/access";
import { canManageMasterData } from "@/lib/roles";
import { paginationMeta, parsePositiveInt } from "@/lib/pagination";
import {
  MAPPING_CHANNELS,
  MAPPING_TABS,
  mappedGudang,
  mappedScalev,
  mappedShopee,
  mappingSummary,
  unmappedOrIgnored,
  type MappingChannel,
  type MappingTab,
} from "@/domains/mapping/mapping-queries";

export const dynamic = "force-dynamic";
export const maxDuration = 20;

function isChannel(value: string | null): value is MappingChannel {
  return MAPPING_CHANNELS.includes(value as MappingChannel);
}

function isTab(value: string | null): value is MappingTab {
  return MAPPING_TABS.includes(value as MappingTab);
}

function withoutSkip<T extends { pagination: ReturnType<typeof paginationMeta> }>(result: T) {
  const pagination = {
    page: result.pagination.page,
    limit: result.pagination.limit,
    total: result.pagination.total,
    totalPages: result.pagination.totalPages,
  };
  return { ...result, pagination };
}

export async function GET(request: NextRequest) {
  try {
    const access = await getAccess();
    if (!access) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (!canManageMasterData(access)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    const { searchParams } = new URL(request.url);
    if (searchParams.get("view") === "summary") return NextResponse.json(await mappingSummary());

    const channelParam = searchParams.get("channel");
    const tabParam = searchParams.get("tab");
    if (!isChannel(channelParam) || !isTab(tabParam)) {
      return NextResponse.json({ error: "channel atau tab tidak valid" }, { status: 400 });
    }

    const search = searchParams.get("search")?.trim().slice(0, 100) ?? "";
    const requestedPage = parsePositiveInt(searchParams.get("page"), 1);
    const limit = Math.min(100, parsePositiveInt(searchParams.get("limit"), 50));

    if (tabParam === "unmapped" || tabParam === "ignored") {
      return NextResponse.json(
        withoutSkip(await unmappedOrIgnored(channelParam, search, requestedPage, limit, tabParam === "ignored")),
      );
    }
    if (channelParam === "shopee") {
      return NextResponse.json(withoutSkip(await mappedShopee(search, requestedPage, limit)));
    }
    if (channelParam === "gudang") {
      return NextResponse.json(withoutSkip(await mappedGudang(search, requestedPage, limit)));
    }
    return NextResponse.json(withoutSkip(await mappedScalev(search, requestedPage, limit)));
  } catch (error) {
    console.error("Mapping read GET error:", error);
    return NextResponse.json({ error: "Gagal mengambil data mapping" }, { status: 503 });
  }
}

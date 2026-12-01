import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getBosbotSsoSecret } from "@/lib/bosbot-sso";
import { handleBosbotRolesRequest, type BosbotCatalogRole, type BosbotRolesResult } from "@/lib/bosbot-roles-catalog";

async function loadRoles(): Promise<BosbotCatalogRole[]> {
  return prisma.roleDefinition.findMany({
    orderBy: { key: "asc" },
    select: {
      key: true,
      label: true,
      builtin: true,
      legacy: true,
      active: true,
      assignableFromHq: true,
    },
  });
}

function respond(result: BosbotRolesResult) {
  const response = NextResponse.json(result.body, { status: result.status });
  for (const [name, value] of Object.entries(result.headers)) response.headers.set(name, value);
  return response;
}

export async function GET(request: NextRequest) {
  return respond(await handleBosbotRolesRequest({
    method: "GET",
    authorization: request.headers.get("authorization"),
    secret: getBosbotSsoSecret(),
    loadRoles,
  }));
}

async function rejectMethod(request: NextRequest) {
  return respond(await handleBosbotRolesRequest({
    method: request.method,
    authorization: request.headers.get("authorization"),
    secret: getBosbotSsoSecret(),
  }));
}

export const POST = rejectMethod;
export const PUT = rejectMethod;
export const PATCH = rejectMethod;
export const DELETE = rejectMethod;

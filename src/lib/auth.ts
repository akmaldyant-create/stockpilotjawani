import { NextAuthOptions } from "next-auth";
import CredentialsProvider from "next-auth/providers/credentials";
import { compare } from "bcryptjs";
import { queryDirectPg } from "@/lib/cloudflare/direct-pg";
import { dbContext, prisma } from "@/lib/prisma";
import {
  getCachedTokenUser,
  LOAD_USER_FOR_TOKEN_SQL,
  mapTokenUserRow,
  setCachedTokenUser,
  type TokenUserRow,
  type TokenUserSnapshot,
} from "@/lib/token-user-cache";
import type { UserRole } from "@prisma/client";
import {
  BOSBOT_SSO_PASSWORD_CHANGE_REQUIRED,
  getBosbotSsoSecret,
  isBosbotSsoEnabled,
  readBosbotCookieFromHeader,
  verifyBosbotSsoToken,
} from "@/lib/bosbot-sso";
import { verifyHqSession } from "@/lib/bosbot-hq-client";
import {
  clearLoginFailures,
  isLoginRateLimited,
  recordLoginFailure,
} from "@/lib/login-rate-limit";
import {
  canUseCredentialsLogin,
  resolveBosbotSsoUser,
  type BosbotSsoUserStore,
  type RoleCatalogRecord,
} from "@/lib/bosbot-sso-user";
import { isLegacyRoleKey, legacyGrant, resolveRoleGrant } from "@/lib/permissions";
import { enumRoleForKey } from "@/lib/roles";

function isMissingRbacSchema(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const code = "code" in error ? String((error as { code?: unknown }).code) : "";
  if (code === "P2021" || code === "P2022" || code === "42P01" || code === "42703") return true;
  // $queryRaw melaporkan tabel atau kolom yang belum ada sebagai P2010.
  if (code === "P2010") {
    const pg = (error as { meta?: { code?: unknown } }).meta?.code;
    return pg === "42P01" || pg === "42703";
  }
  return false;
}

function legacyCatalog(key: string): RoleCatalogRecord | null {
  if (!isLegacyRoleKey(key)) return null;
  return {
    key,
    active: true,
    assignableFromHq: true,
    warehouseScoped: legacyGrant(key).warehouseScoped,
  };
}

const ssoUserSelect = {
  id: true,
  name: true,
  email: true,
  role: true,
  roleKey: true,
  warehouseId: true,
  allowedFeatures: true,
  isActive: true,
} as const;

const ssoUserSelectLegacy = {
  id: true,
  name: true,
  email: true,
  role: true,
  warehouseId: true,
  allowedFeatures: true,
  isActive: true,
} as const;

const userTokenSelectLegacy = {
  email: true,
  name: true,
  role: true,
  warehouseId: true,
  allowedFeatures: true,
  isActive: true,
} as const;

const prismaSsoUserStore: BosbotSsoUserStore = {
  async findByEmail(email) {
    try {
      return await prisma.user.findFirst({
        where: { email: { equals: email, mode: "insensitive" } },
        select: ssoUserSelect,
      });
    } catch (error) {
      if (!isMissingRbacSchema(error)) throw error;
      const row = await prisma.user.findFirst({
        where: { email: { equals: email, mode: "insensitive" } },
        select: ssoUserSelectLegacy,
      });
      return row ? { ...row, roleKey: null } : null;
    }
  },
  async updateRole(id, roleKey) {
    const role = enumRoleForKey(roleKey);
    try {
      return await prisma.user.update({
        where: { id },
        data: { role, roleKey },
        select: ssoUserSelect,
      });
    } catch (error) {
      if (!isMissingRbacSchema(error)) throw error;
      const row = await prisma.user.update({
        where: { id },
        data: { role },
        select: ssoUserSelectLegacy,
      });
      return { ...row, roleKey: isLegacyRoleKey(roleKey) ? roleKey : null };
    }
  },
  async create(input) {
    try {
      return await prisma.user.create({
        data: {
          email: input.email,
          name: input.name,
          role: input.role,
          roleKey: input.roleKey,
          hashedPassword: input.hashedPassword,
          allowedFeatures: input.allowedFeatures,
          createdById: input.createdById,
          isActive: input.isActive,
          warehouseId: input.warehouseId,
        },
        select: ssoUserSelect,
      });
    } catch (error) {
      if (!isMissingRbacSchema(error)) throw error;
      const row = await prisma.user.create({
        data: {
          email: input.email,
          name: input.name,
          role: input.role,
          hashedPassword: input.hashedPassword,
          allowedFeatures: input.allowedFeatures,
          createdById: input.createdById,
          isActive: input.isActive,
          warehouseId: input.warehouseId,
        },
        select: ssoUserSelectLegacy,
      });
      return { ...row, roleKey: null };
    }
  },
  async findRole(key) {
    try {
      const row = await prisma.roleDefinition.findUnique({
        where: { key },
        select: { key: true, active: true, assignableFromHq: true, warehouseScoped: true },
      });
      if (row) return row;
    } catch (error) {
      if (!isMissingRbacSchema(error)) throw error;
    }
    return legacyCatalog(key);
  },
};

/** Satu query: peran efektif = roleKey kalau terisi, selain itu role enum. */
export async function loadUserForToken(id: string): Promise<TokenUserSnapshot | null> {
  const hasAlsDb = Boolean(dbContext.getStore());
  if (!hasAlsDb) {
    const cached = getCachedTokenUser(id);
    if (cached.hit) return cached.value;
  }

  let result: TokenUserSnapshot | null;
  try {
    const directRows = await queryDirectPg<TokenUserRow>(LOAD_USER_FOR_TOKEN_SQL, [id], { skip: hasAlsDb });
    if (directRows !== null) {
      result = mapTokenUserRow(directRows[0]);
    } else {
      const rows = await prisma.$queryRaw<TokenUserRow[]>`
        SELECT
          u."email",
          u."name",
          u."role"::text AS "role",
          u."roleKey",
          u."warehouseId",
          u."allowedFeatures",
          u."isActive",
          rd."active" AS "definitionActive",
          rd."warehouseScoped" AS "definitionWarehouseScoped",
          rd."label" AS "definitionLabel",
          COALESCE(
            ARRAY_AGG(rp."permission") FILTER (WHERE rp."permission" IS NOT NULL),
            ARRAY[]::text[]
          ) AS "permissions"
        FROM "User" u
        LEFT JOIN "RoleDefinition" rd
          ON rd."key" = COALESCE(NULLIF(BTRIM(u."roleKey"), ''), u."role"::text)
        LEFT JOIN "RolePermission" rp
          ON rp."roleKey" = rd."key"
        WHERE u."id" = ${id}
        GROUP BY
          u."id",
          rd."key",
          rd."active",
          rd."warehouseScoped",
          rd."label"
      `;
      result = mapTokenUserRow(rows[0]);
    }
  } catch (error) {
    if (!isMissingRbacSchema(error)) throw error;
    const row = await prisma.user.findUnique({
      where: { id },
      select: userTokenSelectLegacy,
    });
    result = row ? { ...row, roleKey: null, definition: null, roleLabel: null } : null;
  }

  if (!hasAlsDb) setCachedTokenUser(id, result);
  return result;
}

export const authOptions: NextAuthOptions = {
  session: { strategy: "jwt" },
  pages: { signIn: "/login" },
  providers: [
    CredentialsProvider({
      id: "credentials",
      name: "credentials",
      credentials: {
        email: { label: "Email", type: "email" },
        password: { label: "Password", type: "password" },
      },
      async authorize(credentials) {
        if (!credentials?.email || !credentials?.password) return null;
        const normalizedEmail = credentials.email.trim().toLowerCase();
        if (!normalizedEmail) return null;
        if (isLoginRateLimited(normalizedEmail)) return null;

        const user = await prisma.user.findFirst({
          where: { email: { equals: normalizedEmail, mode: "insensitive" } },
          select: { ...ssoUserSelect, hashedPassword: true },
        }).catch(async (error) => {
          if (!isMissingRbacSchema(error)) throw error;
          const legacyRow = await prisma.user.findFirst({
            where: { email: { equals: normalizedEmail, mode: "insensitive" } },
            select: { ...ssoUserSelectLegacy, hashedPassword: true },
          });
          return legacyRow ? { ...legacyRow, roleKey: null } : null;
        });

        if (!user) {
          recordLoginFailure(normalizedEmail);
          return null;
        }

        const isValid = await compare(credentials.password, user.hashedPassword);
        if (!isValid) {
          recordLoginFailure(normalizedEmail);
          return null;
        }
        clearLoginFailures(normalizedEmail);

        const roleKey = user.roleKey?.trim() || user.role;
        const catalog = await prismaSsoUserStore.findRole(roleKey);
        if (!canUseCredentialsLogin({
          isActive: user.isActive,
          warehouseId: user.warehouseId,
          catalog,
          roleKey,
          ssoEnabled: isBosbotSsoEnabled(),
        })) {
          return null;
        }

        return {
          id: user.id,
          name: user.name,
          email: user.email,
          role: user.role,
          warehouseId: user.warehouseId,
          allowedFeatures: user.allowedFeatures,
          isActive: user.isActive,
        };
      },
    }),
    CredentialsProvider({
      id: "bosbot-sso",
      name: "Bosbot HQ SSO",
      credentials: {},
      async authorize(_credentials, req) {
        const secret = getBosbotSsoSecret();
        if (!secret) return null;

        const cookieHeader = typeof req?.headers?.cookie === "string" ? req.headers.cookie : null;
        const token = readBosbotCookieFromHeader(cookieHeader);
        const sso = await verifyBosbotSsoToken(token, secret, "stokin");
        if (sso.status !== "ok") return null;

        const hqCheck = await verifyHqSession(sso.payload.sub, sso.payload.ver ?? null);
        if (!hqCheck.verified) {
          if (hqCheck.reason === "password_change_required") {
            throw new Error(BOSBOT_SSO_PASSWORD_CHANGE_REQUIRED);
          }
          if (hqCheck.reason === "app_revoked") {
            throw new Error("forbidden");
          }
          return null;
        }
        const livePayload = hqCheck.data
          ? {
              ...sso.payload,
              email: hqCheck.data.email || sso.payload.email,
              name: hqCheck.data.name || sso.payload.name,
              app_roles: {
                ...(sso.payload.app_roles ?? {}),
                ...(hqCheck.data.app_roles ?? {}),
              },
            }
          : sso.payload;

        let resolved;
        try {
          resolved = await resolveBosbotSsoUser(livePayload, prismaSsoUserStore);
        } catch {
          return null;
        }
        if (!resolved) return null;
        if (!("id" in resolved)) {
          // NextAuth mengubah throw ini menjadi 401 dengan kode yang dibaca halaman login.
          throw new Error(resolved.status);
        }

        return {
          id: resolved.id,
          name: resolved.name,
          email: resolved.email,
          role: resolved.role,
          warehouseId: resolved.warehouseId,
          allowedFeatures: resolved.allowedFeatures,
          isActive: resolved.isActive,
          bosbotSub: sso.payload.sub,
          bosbotVer: typeof sso.payload.ver === "number" ? sso.payload.ver : undefined,
        };
      },
    }),
  ],
  callbacks: {
    async jwt({ token, user }) {
      if (user) {
        token.id = (user as { id: string }).id;
        if (user.email) token.email = user.email;
        if (user.bosbotSub) token.bosbotSub = user.bosbotSub;
        const ver = (user as { bosbotVer?: unknown }).bosbotVer;
        if (typeof ver === "number") token.bosbotVer = ver;
      }
      if (typeof token.bosbotSub === "string" && token.bosbotSub && isBosbotSsoEnabled()) {
        const expectedVer = typeof token.bosbotVer === "number" ? token.bosbotVer : null;
        const hqCheck = await verifyHqSession(token.bosbotSub, expectedVer);
        if (!hqCheck.verified) {
          token.isActive = false;
          return token;
        }
      }
      // Re-fetch dari DB tiap invocation supaya perubahan role/fitur/nonaktif kepake
      // tanpa harus login ulang (getServerSession di layout + getAccess jadi authoritative).
      if (token.id) {
        const db = await loadUserForToken(token.id as string);
        if (db) {
          const grant = resolveRoleGrant({
            role: db.role,
            roleKey: db.roleKey,
            warehouseId: db.warehouseId,
            definition: db.definition,
          });
          token.email = db.email;
          token.role = db.role as UserRole;
          token.roleKey = grant.roleKey;
          token.permissions = [...grant.permissions];
          token.warehouseScoped = grant.warehouseScoped;
          token.roleLabel = db.roleLabel ?? undefined;
          token.warehouseId = db.warehouseId;
          token.allowedFeatures = db.allowedFeatures;
          token.isActive = db.isActive;
          token.name = db.name;
        } else {
          token.isActive = false; // user dihapus → anggap nonaktif
        }
      }
      return token;
    },
    async session({ session, token }) {
      if (session.user) {
        session.user.id = token.id as string;
        session.user.role = token.role as UserRole;
        if (typeof token.roleKey === "string") session.user.roleKey = token.roleKey;
        if (Array.isArray(token.permissions)) session.user.permissions = token.permissions as string[];
        if (typeof token.warehouseScoped === "boolean") session.user.warehouseScoped = token.warehouseScoped;
        if (typeof token.roleLabel === "string") session.user.roleLabel = token.roleLabel;
        session.user.warehouseId = (token.warehouseId as string | null) ?? null;
        session.user.allowedFeatures = (token.allowedFeatures as string[] | undefined) ?? [];
        session.user.isActive = token.isActive !== false;
        if (token.name) session.user.name = token.name as string;
        if (token.email) session.user.email = token.email as string;
      }
      return session;
    },
  },
};

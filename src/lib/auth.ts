import { NextAuthOptions } from "next-auth";
import CredentialsProvider from "next-auth/providers/credentials";
import { compare } from "bcryptjs";
import { prisma } from "@/lib/prisma";
import type { UserRole } from "@prisma/client";
import {
  getBosbotSsoSecret,
  readBosbotCookieFromHeader,
  verifyBosbotSsoToken,
} from "@/lib/bosbot-sso";
import { resolveBosbotSsoUser, type BosbotSsoUserStore, type RoleCatalogRecord } from "@/lib/bosbot-sso-user";
import { isLegacyRoleKey, legacyGrant, resolveRoleGrant } from "@/lib/permissions";
import { enumRoleForKey } from "@/lib/roles";

function isMissingRbacSchema(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const code = (error as { code?: unknown }).code;
  return code === "P2021" || code === "P2022";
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

const userTokenSelect = {
  email: true,
  name: true,
  role: true,
  roleKey: true,
  warehouseId: true,
  allowedFeatures: true,
  isActive: true,
  roleDefinition: {
    select: {
      active: true,
      warehouseScoped: true,
      permissions: { select: { permission: true } },
    },
  },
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

async function loadUserForToken(id: string) {
  try {
    const row = await prisma.user.findUnique({
      where: { id },
      select: userTokenSelect,
    });
    if (!row) return null;
    return {
      email: row.email,
      name: row.name,
      role: row.role,
      roleKey: row.roleKey,
      warehouseId: row.warehouseId,
      allowedFeatures: row.allowedFeatures,
      isActive: row.isActive,
      definition: row.roleDefinition
        ? {
            active: row.roleDefinition.active,
            warehouseScoped: row.roleDefinition.warehouseScoped,
            permissions: row.roleDefinition.permissions.map((item) => item.permission),
          }
        : null,
    };
  } catch (error) {
    if (!isMissingRbacSchema(error)) throw error;
    const row = await prisma.user.findUnique({
      where: { id },
      select: userTokenSelectLegacy,
    });
    if (!row) return null;
    return {
      ...row,
      roleKey: null,
      definition: null,
    };
  }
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

        const user = await prisma.user.findUnique({
          where: { email: credentials.email },
        });

        if (!user) return null;

        const isValid = await compare(credentials.password, user.hashedPassword);
        if (!isValid) return null;
        if (!user.isActive) return null; // user nonaktif gak bisa login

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

        let resolved;
        try {
          resolved = await resolveBosbotSsoUser(sso.payload, prismaSsoUserStore);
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
          token.role = db.role;
          token.roleKey = grant.roleKey;
          token.permissions = [...grant.permissions];
          token.warehouseScoped = grant.warehouseScoped;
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

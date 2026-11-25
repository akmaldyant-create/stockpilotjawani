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
import { syncBosbotSsoUser, type BosbotSsoUserStore } from "@/lib/bosbot-sso-user";

const prismaSsoUserStore: BosbotSsoUserStore = {
  async findByEmail(email) {
    return prisma.user.findFirst({
      where: { email: { equals: email, mode: "insensitive" } },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        warehouseId: true,
        allowedFeatures: true,
        isActive: true,
      },
    });
  },
  async updateIdentity(id, data) {
    return prisma.user.update({
      where: { id },
      data: { name: data.name, role: data.role },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        warehouseId: true,
        allowedFeatures: true,
        isActive: true,
      },
    });
  },
  async createUser(data) {
    return prisma.user.create({
      data: {
        email: data.email,
        name: data.name,
        role: data.role,
        hashedPassword: data.hashedPassword,
        isActive: true,
        warehouseId: null,
        allowedFeatures: [],
      },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        warehouseId: true,
        allowedFeatures: true,
        isActive: true,
      },
    });
  },
};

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

        const user = await syncBosbotSsoUser(sso.payload, prismaSsoUserStore);
        if (!user) return null;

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
  ],
  callbacks: {
    async jwt({ token, user }) {
      if (user) {
        token.id = (user as { id: string }).id;
        if (user.email) token.email = user.email;
      }
      // Re-fetch dari DB tiap invocation supaya perubahan role/fitur/nonaktif kepake
      // tanpa harus login ulang (getServerSession di layout + getAccess jadi authoritative).
      if (token.id) {
        const db = await prisma.user.findUnique({
          where: { id: token.id as string },
          select: { email: true, role: true, warehouseId: true, allowedFeatures: true, isActive: true, name: true },
        });
        if (db) {
          token.email = db.email;
          token.role = db.role;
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

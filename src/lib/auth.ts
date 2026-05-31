import { NextAuthOptions } from "next-auth";
import CredentialsProvider from "next-auth/providers/credentials";
import { compare } from "bcryptjs";
import { prisma } from "@/lib/prisma";
import type { UserRole } from "@prisma/client";

export const authOptions: NextAuthOptions = {
  session: { strategy: "jwt" },
  pages: { signIn: "/login" },
  providers: [
    CredentialsProvider({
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
  ],
  callbacks: {
    async jwt({ token, user }) {
      if (user) {
        token.id = (user as { id: string }).id;
      }
      // Re-fetch dari DB tiap invocation supaya perubahan role/fitur/nonaktif kepake
      // tanpa harus login ulang (getServerSession di layout + getAccess jadi authoritative).
      if (token.id) {
        const db = await prisma.user.findUnique({
          where: { id: token.id as string },
          select: { role: true, warehouseId: true, allowedFeatures: true, isActive: true, name: true },
        });
        if (db) {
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
      }
      return session;
    },
  },
};

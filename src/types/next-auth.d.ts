import "next-auth";
import type { UserRole } from "@prisma/client";

declare module "next-auth" {
  interface Session {
    user: {
      id: string;
      name: string;
      email: string;
      role: UserRole;
      roleKey?: string;
      permissions?: string[];
      warehouseScoped?: boolean;
      roleLabel?: string;
      warehouseId: string | null;
      allowedFeatures: string[];
      isActive: boolean;
    };
  }

  interface User {
    id: string;
    name: string;
    email: string;
    role: UserRole;
    roleKey?: string;
    permissions?: string[];
    warehouseScoped?: boolean;
    roleLabel?: string;
    warehouseId: string | null;
    allowedFeatures: string[];
    isActive: boolean;
    bosbotSub?: string;
  }
}

declare module "next-auth/jwt" {
  interface JWT {
    id: string;
    role: UserRole;
    roleKey?: string;
    permissions?: string[];
    warehouseScoped?: boolean;
    roleLabel?: string;
    warehouseId: string | null;
    allowedFeatures: string[];
    isActive: boolean;
    bosbotSub?: string;
  }
}

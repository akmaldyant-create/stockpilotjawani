import {
  LayoutDashboard,
  Package,
  Warehouse,
  ShoppingCart,
  ShoppingBag,
  Upload,
  FileUp,
  Link2,
  Activity,
  ClipboardCheck,
  BookOpen,
  ScanBarcode,
  Undo2,
  History,
  Store,
  ShieldAlert,
  ShieldCheck,
  Users,
  LucideIcon,
} from "lucide-react";
import type { UserRole } from "@prisma/client";
import { effectiveFeatures, type FeatureKey } from "@/lib/features";

export type NavItem =
  | { href: string; label: string; icon: LucideIcon; feature: FeatureKey }
  | { divider: true };

export const navItems: NavItem[] = [
  // Operasional harian
  { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard, feature: "dashboard" },
  { href: "/packing-scan", label: "Packing Scan", icon: ScanBarcode, feature: "packing-scan" },
  { href: "/packing-scan/riwayat", label: "Riwayat Packing", icon: History, feature: "packing-scan" },
  { href: "/packing-scan/retur", label: "Retur", icon: Undo2, feature: "packing-scan" },
  { href: "/upload", label: "Quick Upload", icon: Upload, feature: "upload" },

  { divider: true },

  // Data inventaris
  { href: "/inventory", label: "Stok", icon: Warehouse, feature: "inventory" },
  { href: "/products", label: "Produk", icon: Package, feature: "products" },
  { href: "/mutasi", label: "Mutasi Stok", icon: Activity, feature: "mutasi" },
  { href: "/stock-opname", label: "Stock Opname", icon: ClipboardCheck, feature: "stock-opname" },

  { divider: true },

  // Penjualan & pembelian
  { href: "/sales", label: "Sales", icon: ShoppingCart, feature: "sales" },
  { href: "/pembelian", label: "Pembelian", icon: ShoppingBag, feature: "pembelian" },
  { href: "/approval", label: "Approval", icon: ShieldCheck, feature: "approval" },

  { divider: true },

  // Konfigurasi
  { href: "/mapping", label: "Mapping", icon: Link2, feature: "mapping" },
  { href: "/settings/scalev-stores", label: "Toko Scalev", icon: Store, feature: "scalev-stores" },
  { href: "/settings/users", label: "Pengguna", icon: Users, feature: "user-management" },
  { href: "/import", label: "Import Data", icon: FileUp, feature: "import" },
  { href: "/panduan", label: "Panduan", icon: BookOpen, feature: "panduan" },
  { href: "/audit", label: "Audit Warehouse", icon: ShieldAlert, feature: "audit" },
];

/**
 * Filter nav items by effective features (role default + override per-user).
 * Removes divider runs (consecutive/leading/trailing) after filtering.
 */
export function filterNavForRole(
  items: NavItem[],
  role: UserRole | undefined,
  allowedFeatures: string[] | undefined
): NavItem[] {
  const features = effectiveFeatures(role, allowedFeatures);
  const visible = items.filter((i) => "divider" in i || features.includes(i.feature));
  // collapse adjacent dividers + trim
  const out: NavItem[] = [];
  for (const it of visible) {
    if ("divider" in it) {
      if (out.length === 0) continue;
      const last = out[out.length - 1];
      if ("divider" in last) continue;
      out.push(it);
    } else {
      out.push(it);
    }
  }
  while (out.length && "divider" in out[out.length - 1]) out.pop();
  return out;
}

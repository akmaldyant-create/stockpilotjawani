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
  ArrowLeftRight,
  Truck,
  Undo2,
  History,
  Store,
  ShieldAlert,
  ShieldCheck,
  Users,
  Settings,
  LucideIcon,
} from "lucide-react";
import type { UserRole } from "@prisma/client";
import { effectiveFeatures, type FeatureKey } from "@/lib/features";

export type NavLink = { href: string; label: string; icon: LucideIcon; feature: FeatureKey };
export type NavItem =
  | NavLink
  | { group: string; icon: LucideIcon; children: NavLink[] }
  | { divider: true };

export const navItems: NavItem[] = [
  // Operasional harian
  { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard, feature: "dashboard" },
  { href: "/packing-scan", label: "Packing Scan", icon: ScanBarcode, feature: "packing-scan" },
  { href: "/input-mengantar", label: "Input Mengantar", icon: Truck, feature: "input-mengantar" },
  { href: "/packing-scan/riwayat", label: "Riwayat Packing", icon: History, feature: "packing-scan" },
  { href: "/packing-scan/retur", label: "Retur", icon: Undo2, feature: "packing-scan" },
  { href: "/packing-scan/retur/riwayat", label: "Riwayat Retur", icon: History, feature: "packing-scan" },
  { href: "/upload", label: "Quick Upload", icon: Upload, feature: "upload" },

  { divider: true },

  // Data inventaris
  { href: "/inventory", label: "Stok", icon: Warehouse, feature: "inventory" },
  { href: "/products", label: "Produk", icon: Package, feature: "products" },
  { href: "/mutasi", label: "Mutasi Stok", icon: Activity, feature: "mutasi" },
  { href: "/transfer-stok", label: "Transfer Stok", icon: ArrowLeftRight, feature: "stock-transfer" },
  { href: "/stock-opname", label: "Stock Opname", icon: ClipboardCheck, feature: "stock-opname" },

  { divider: true },

  // Penjualan & pembelian
  { href: "/sales", label: "Sales", icon: ShoppingCart, feature: "sales" },
  { href: "/pembelian", label: "Pembelian", icon: ShoppingBag, feature: "pembelian" },
  { href: "/approval", label: "Approval", icon: ShieldCheck, feature: "approval" },

  { divider: true },

  // Konfigurasi
  { href: "/mapping", label: "Mapping", icon: Link2, feature: "mapping" },
  {
    group: "Pengaturan",
    icon: Settings,
    children: [
      { href: "/settings/scalev-stores", label: "Toko Scalev", icon: Store, feature: "scalev-stores" },
      { href: "/settings/users", label: "Pengguna", icon: Users, feature: "user-management" },
      { href: "/import", label: "Import Data", icon: FileUp, feature: "import" },
      { href: "/panduan", label: "Panduan", icon: BookOpen, feature: "panduan" },
      { href: "/audit", label: "Audit Warehouse", icon: ShieldAlert, feature: "audit" },
    ],
  },
];

/** Kumpulkan semua href dari nav items (flat, termasuk children group). */
export function navHrefs(items: NavItem[]): string[] {
  const out: string[] = [];
  for (const it of items) {
    if ("divider" in it) continue;
    if ("group" in it) out.push(...it.children.map((c) => c.href));
    else out.push(it.href);
  }
  return out;
}

/**
 * Active-state nav: prefix match, tapi longest-prefix-wins — kalau ada item
 * lain yang lebih spesifik match pathname, item ini tidak aktif. Tanpa ini,
 * /packing-scan/retur/riwayat bikin "Packing Scan" + "Retur" ikut nyala.
 */
export function isNavActive(pathname: string, href: string, allHrefs: string[]): boolean {
  const matches = (h: string) => pathname === h || pathname.startsWith(h + "/");
  if (!matches(href)) return false;
  return !allHrefs.some((h) => h !== href && h.length > href.length && matches(h));
}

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
  const out: NavItem[] = [];
  for (const it of items) {
    if ("divider" in it) {
      if (out.length === 0) continue;
      const last = out[out.length - 1];
      if ("divider" in last) continue;
      out.push(it);
    } else if ("group" in it) {
      const kids = it.children.filter((c) => features.includes(c.feature));
      if (kids.length > 0) out.push({ ...it, children: kids });
    } else if (features.includes(it.feature)) {
      out.push(it);
    }
  }
  while (out.length && "divider" in out[out.length - 1]) out.pop();
  return out;
}

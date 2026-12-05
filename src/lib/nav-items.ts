import {
  Activity,
  LayoutDashboard,
  Package,
  Warehouse,
  ShoppingBag,
  Upload,
  Link2,
  ClipboardCheck,
  BookOpen,
  ScanBarcode,
  ArrowLeftRight,
  Truck,
  ShieldCheck,
  Settings,
  LucideIcon,
} from "lucide-react";
import type { UserRole } from "@prisma/client";
import { effectiveFeatures, type FeatureKey } from "@/lib/features";
import { can, type RoleLike } from "@/lib/permissions";

export type NavAlertKey = "pembelian" | "approval" | "inventory" | "mapping";

export interface NavRouteOption {
  href: string;
  feature: FeatureKey;
  labelOverride?: string;
}

export interface NavEntry {
  id: string;
  href: string;
  label: string;
  icon: LucideIcon;
  /** Daftar fitur/route yang digabung dalam item ini. Urutan menentukan tujuan default. */
  routes: NavRouteOption[];
  /** Prefix path yang membuat item ini aktif (default: semua href di routes). */
  matchPaths?: string[];
  /** Kunci badge alert di sidebar, jika ada. */
  alertKey?: NavAlertKey;
  /** Izin tambahan opsional (mis. cost.view) selain fitur halaman. */
  requiredPermission?: string;
}

export interface NavSection {
  title: string;
  items: NavEntry[];
}

export interface ResolvedNavItem {
  id: string;
  href: string;
  label: string;
  icon: LucideIcon;
  matchPaths: string[];
  alertKey?: NavAlertKey;
  activeFeatures: FeatureKey[];
}

export interface ResolvedNavSection {
  title: string;
  items: ResolvedNavItem[];
}

export const navSections: NavSection[] = [
  {
    title: "Operasional",
    items: [
      {
        id: "dashboard",
        href: "/dashboard",
        label: "Dashboard",
        icon: LayoutDashboard,
        routes: [{ href: "/dashboard", feature: "dashboard" }],
        matchPaths: ["/dashboard"],
      },
      {
        id: "kesehatan-stok",
        href: "/kesehatan-stok",
        label: "Kesehatan Stok",
        icon: Activity,
        routes: [{ href: "/kesehatan-stok", feature: "dashboard" }],
        matchPaths: ["/kesehatan-stok"],
        requiredPermission: "cost.view",
      },
      {
        id: "packing-retur",
        href: "/packing-scan",
        label: "Packing & Retur",
        icon: ScanBarcode,
        routes: [{ href: "/packing-scan", feature: "packing-scan" }],
        matchPaths: ["/packing-scan"],
      },
      {
        id: "input-mengantar",
        href: "/input-mengantar",
        label: "Input Mengantar",
        icon: Truck,
        routes: [{ href: "/input-mengantar", feature: "input-mengantar" }],
        matchPaths: ["/input-mengantar"],
      },
    ],
  },
  {
    title: "Inventaris",
    items: [
      {
        id: "stok",
        href: "/inventory",
        label: "Stok",
        icon: Warehouse,
        routes: [
          { href: "/inventory", feature: "inventory" },
          { href: "/mutasi", feature: "mutasi", labelOverride: "Mutasi Stok" },
          { href: "/audit", feature: "audit", labelOverride: "Audit Stok" },
        ],
        matchPaths: ["/inventory", "/mutasi", "/movements", "/audit"],
        alertKey: "inventory",
      },
      {
        id: "produk",
        href: "/products",
        label: "Produk",
        icon: Package,
        routes: [
          { href: "/products", feature: "products" },
          { href: "/import", feature: "import", labelOverride: "Import Produk" },
        ],
        matchPaths: ["/products", "/import"],
      },
      {
        id: "transfer-stok",
        href: "/transfer-stok",
        label: "Transfer Stok",
        icon: ArrowLeftRight,
        routes: [{ href: "/transfer-stok", feature: "stock-transfer" }],
      },
      {
        id: "stock-opname",
        href: "/stock-opname",
        label: "Stock Opname",
        icon: ClipboardCheck,
        routes: [{ href: "/stock-opname", feature: "stock-opname" }],
      },
    ],
  },
  {
    title: "Transaksi",
    items: [
      {
        id: "pembelian",
        href: "/pembelian",
        label: "Pembelian",
        icon: ShoppingBag,
        routes: [
          { href: "/pembelian", feature: "pembelian" },
          { href: "/approval", feature: "approval", labelOverride: "Approval" },
        ],
        matchPaths: ["/pembelian", "/approval"],
        alertKey: "pembelian",
      },
    ],
  },
  {
    title: "Integrasi & Sistem",
    items: [
      {
        id: "mapping",
        href: "/mapping",
        label: "Mapping",
        icon: Link2,
        routes: [{ href: "/mapping", feature: "mapping" }],
        alertKey: "mapping",
      },
      {
        id: "upload-data",
        href: "/upload",
        label: "Upload Data",
        icon: Upload,
        routes: [{ href: "/upload", feature: "upload" }],
      },
      {
        id: "pengaturan",
        href: "/settings/scalev-stores",
        label: "Pengaturan",
        icon: Settings,
        routes: [
          { href: "/settings/scalev-stores", feature: "scalev-stores" },
          { href: "/settings/users", feature: "user-management" },
          { href: "/settings/roles", feature: "user-management", labelOverride: "Peran" },
        ],
        matchPaths: ["/settings"],
      },
    ],
  },
];

export const footerNavEntries: NavEntry[] = [
  {
    id: "panduan",
    href: "/panduan",
    label: "Panduan",
    icon: BookOpen,
    routes: [{ href: "/panduan", feature: "panduan" }],
  },
];

function resolveEntry(
  entry: NavEntry,
  features: FeatureKey[],
  role: UserRole | RoleLike,
): ResolvedNavItem | null {
  if (entry.requiredPermission && !can(role, entry.requiredPermission)) return null;
  const allowedRoutes = entry.routes.filter((r) => features.includes(r.feature));
  if (allowedRoutes.length === 0) return null;

  const primary = allowedRoutes[0];
  const isOnlyApproval = entry.id === "pembelian" && allowedRoutes.length === 1 && primary.feature === "approval";

  return {
    id: entry.id,
    href: primary.href,
    label: allowedRoutes.length === 1 && primary.labelOverride ? primary.labelOverride : entry.label,
    icon: isOnlyApproval ? ShieldCheck : entry.icon,
    matchPaths: entry.matchPaths ?? allowedRoutes.map((r) => r.href),
    alertKey: isOnlyApproval ? "approval" : entry.alertKey,
    activeFeatures: allowedRoutes.map((r) => r.feature),
  };
}

/**
 * Filter dan resolve seluruh seksi navigasi sesuai role + override fitur user.
 * Seksi yang kosong setelah difilter otomatis dihilangkan.
 */
export function filterNavForRole(
  role: UserRole | RoleLike,
  allowedFeatures: string[] | undefined
): { sections: ResolvedNavSection[]; footerItems: ResolvedNavItem[] } {
  const features = effectiveFeatures(role, allowedFeatures);
  const sections: ResolvedNavSection[] = [];

  for (const section of navSections) {
    const items = section.items
      .map((entry) => resolveEntry(entry, features, role))
      .filter((item): item is ResolvedNavItem => item !== null);
    if (items.length > 0) {
      sections.push({ title: section.title, items });
    }
  }

  const footerItems = footerNavEntries
    .map((entry) => resolveEntry(entry, features, role))
    .filter((item): item is ResolvedNavItem => item !== null);

  return { sections, footerItems };
}

function matchesPrefix(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

/**
 * Active-state nav: cek semua matchPaths item dan pilih longest-prefix-wins
 * lintas seluruh item aktif agar tidak ada dua item menyala bersamaan.
 */
export function isNavActive(
  pathname: string,
  item: ResolvedNavItem,
  allItems: ResolvedNavItem[]
): boolean {
  const ownMatches = item.matchPaths.filter((p) => matchesPrefix(pathname, p));
  if (ownMatches.length === 0) return false;
  const bestOwn = Math.max(...ownMatches.map((p) => p.length));

  for (const other of allItems) {
    if (other.id === item.id) continue;
    for (const p of other.matchPaths) {
      if (matchesPrefix(pathname, p) && p.length > bestOwn) return false;
    }
  }
  return true;
}

export interface BreadcrumbItem {
  label: string;
  href?: string;
}

export interface BreadcrumbTrail {
  section?: string;
  items: BreadcrumbItem[];
}

/** Peta breadcrumb header desktop berdasarkan pathname aktif. */
export function getBreadcrumbForPath(pathname: string): BreadcrumbTrail {
  if (pathname === "/dashboard") return { section: "Operasional", items: [{ label: "Dashboard" }] };
  if (pathname === "/kesehatan-stok") return { section: "Operasional", items: [{ label: "Kesehatan Stok" }] };

  if (pathname === "/packing-scan") return { section: "Operasional", items: [{ label: "Packing & Retur", href: "/packing-scan" }, { label: "Scan Packing" }] };
  if (pathname === "/packing-scan/retur") return { section: "Operasional", items: [{ label: "Packing & Retur", href: "/packing-scan" }, { label: "Scan Retur" }] };
  if (pathname === "/packing-scan/riwayat") return { section: "Operasional", items: [{ label: "Packing & Retur", href: "/packing-scan" }, { label: "Riwayat Packing" }] };
  if (pathname === "/packing-scan/retur/riwayat") return { section: "Operasional", items: [{ label: "Packing & Retur", href: "/packing-scan" }, { label: "Riwayat Retur" }] };

  if (pathname === "/input-mengantar") return { section: "Operasional", items: [{ label: "Input Mengantar", href: "/input-mengantar" }, { label: "Antrian Order" }] };
  if (pathname === "/input-mengantar/handler-mapping") return { section: "Operasional", items: [{ label: "Input Mengantar", href: "/input-mengantar" }, { label: "Mapping Handler" }] };
  if (pathname === "/input-mengantar/riwayat") return { section: "Operasional", items: [{ label: "Input Mengantar", href: "/input-mengantar" }, { label: "Riwayat" }] };

  if (pathname === "/inventory") return { section: "Inventaris", items: [{ label: "Stok", href: "/inventory" }, { label: "Stok Gudang" }] };
  if (pathname === "/mutasi") return { section: "Inventaris", items: [{ label: "Stok", href: "/inventory" }, { label: "Mutasi Stok" }] };
  if (pathname === "/movements") return { section: "Inventaris", items: [{ label: "Stok", href: "/inventory" }, { label: "Riwayat Pergerakan" }] };
  if (pathname === "/audit") return { section: "Inventaris", items: [{ label: "Stok", href: "/inventory" }, { label: "Audit Stok" }] };

  if (pathname === "/products") return { section: "Inventaris", items: [{ label: "Produk" }] };
  if (pathname === "/products/new") return { section: "Inventaris", items: [{ label: "Produk", href: "/products" }, { label: "Tambah Produk" }] };
  if (pathname.startsWith("/products/") && pathname.endsWith("/edit")) return { section: "Inventaris", items: [{ label: "Produk", href: "/products" }, { label: "Edit Produk" }] };
  if (pathname.startsWith("/products/")) return { section: "Inventaris", items: [{ label: "Produk", href: "/products" }, { label: "Detail Produk" }] };
  if (pathname === "/import") return { section: "Inventaris", items: [{ label: "Produk", href: "/products" }, { label: "Import Produk" }] };

  if (pathname === "/transfer-stok") return { section: "Inventaris", items: [{ label: "Transfer Stok" }] };
  if (pathname === "/stock-opname") return { section: "Inventaris", items: [{ label: "Stock Opname" }] };
  if (pathname.startsWith("/stock-opname/")) return { section: "Inventaris", items: [{ label: "Stock Opname", href: "/stock-opname" }, { label: "Detail Opname" }] };

  if (pathname === "/pembelian") return { section: "Transaksi", items: [{ label: "Pembelian" }] };
  if (pathname === "/approval") return { section: "Transaksi", items: [{ label: "Pembelian", href: "/pembelian" }, { label: "Perlu Persetujuan" }] };

  if (pathname === "/mapping") return { section: "Integrasi & Sistem", items: [{ label: "Mapping" }] };
  if (pathname === "/upload") return { section: "Integrasi & Sistem", items: [{ label: "Upload Data" }] };
  if (pathname === "/settings/scalev-stores") return { section: "Integrasi & Sistem", items: [{ label: "Pengaturan", href: "/settings/scalev-stores" }, { label: "Toko Scalev" }] };
  if (pathname === "/settings/users") return { section: "Integrasi & Sistem", items: [{ label: "Pengaturan", href: "/settings/scalev-stores" }, { label: "Pengguna" }] };
  if (pathname === "/settings/roles") return { section: "Integrasi & Sistem", items: [{ label: "Pengaturan", href: "/settings/scalev-stores" }, { label: "Peran" }] };

  if (pathname === "/panduan") return { items: [{ label: "Panduan" }] };

  return { items: [{ label: "Stokin" }] };
}

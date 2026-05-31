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
  LucideIcon,
} from "lucide-react";

export type NavItem =
  | { href: string; label: string; icon: LucideIcon; staffAllowed?: boolean; roles?: string[] }
  | { divider: true };

export const navItems: NavItem[] = [
  // Operasional harian
  { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
  { href: "/packing-scan", label: "Packing Scan", icon: ScanBarcode, staffAllowed: true },
  { href: "/packing-scan/riwayat", label: "Riwayat Packing", icon: History, staffAllowed: true },
  { href: "/packing-scan/retur", label: "Retur", icon: Undo2, staffAllowed: true },
  { href: "/upload", label: "Quick Upload", icon: Upload },

  { divider: true },

  // Data inventaris
  { href: "/inventory", label: "Stok", icon: Warehouse },
  { href: "/products", label: "Produk", icon: Package },
  { href: "/mutasi", label: "Mutasi Stok", icon: Activity },
  { href: "/stock-opname", label: "Stock Opname", icon: ClipboardCheck, staffAllowed: true },

  { divider: true },

  // Penjualan & pembelian
  { href: "/sales", label: "Sales", icon: ShoppingCart },
  { href: "/pembelian", label: "Pembelian", icon: ShoppingBag },
  { href: "/approval", label: "Approval", icon: ShieldCheck, roles: ["OWNER", "HEAD_ADVERTISER"] },

  { divider: true },

  // Konfigurasi
  { href: "/mapping", label: "Mapping", icon: Link2 },
  { href: "/settings/scalev-stores", label: "Toko Scalev", icon: Store },
  { href: "/import", label: "Import Data", icon: FileUp },
  { href: "/panduan", label: "Panduan", icon: BookOpen },
  { href: "/audit", label: "Audit Warehouse", icon: ShieldAlert },
];

/**
 * Filter nav items by role. Removes divider runs (consecutive/leading/trailing) after filtering.
 */
export function filterNavForRole(items: NavItem[], role: string | undefined): NavItem[] {
  const isVisible = (i: NavItem): boolean => {
    if ("divider" in i) return true;
    if (role === "WAREHOUSE_STAFF") return !!i.staffAllowed;
    if (role === "HEAD_ADVERTISER") return i.href === "/approval";
    // OWNER / lainnya: semua, kecuali item ber-`roles` yang tidak mencantumkan role ini
    return !i.roles || i.roles.includes(role ?? "");
  };
  const visible = items.filter(isVisible);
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

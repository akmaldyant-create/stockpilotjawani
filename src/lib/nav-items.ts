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
  LucideIcon,
} from "lucide-react";

export type NavItem =
  | { href: string; label: string; icon: LucideIcon }
  | { divider: true };

export const navItems: NavItem[] = [
  // Operasional harian
  { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
  { href: "/packing-scan", label: "Packing Scan", icon: ScanBarcode },
  { href: "/packing-scan/riwayat", label: "Riwayat Packing", icon: History },
  { href: "/packing-scan/retur", label: "Retur", icon: Undo2 },
  { href: "/upload", label: "Quick Upload", icon: Upload },

  { divider: true },

  // Data inventaris
  { href: "/inventory", label: "Stok", icon: Warehouse },
  { href: "/products", label: "Produk", icon: Package },
  { href: "/mutasi", label: "Mutasi Stok", icon: Activity },
  { href: "/stock-opname", label: "Stock Opname", icon: ClipboardCheck },

  { divider: true },

  // Penjualan & pembelian
  { href: "/sales", label: "Sales", icon: ShoppingCart },
  { href: "/pembelian", label: "Pembelian", icon: ShoppingBag },

  { divider: true },

  // Konfigurasi
  { href: "/mapping", label: "Mapping", icon: Link2 },
  { href: "/import", label: "Import Data", icon: FileUp },
  { href: "/panduan", label: "Panduan", icon: BookOpen },
];

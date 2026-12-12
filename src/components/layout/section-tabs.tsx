"use client";

import { usePathname } from "next/navigation";
import { useSession } from "next-auth/react";
import {
  Activity,
  FileUp,
  History,
  Link2,
  Package,
  ScanBarcode,
  Shield,
  Store,
  Truck,
  Undo2,
  Users,
  Warehouse,
  Zap,
} from "lucide-react";
import { effectiveFeatures } from "@/lib/features";
import { can } from "@/lib/permissions";
import { PageTabs, type PageTabItem } from "./page-tabs";

export function PackingReturTabs() {
  const pathname = usePathname();
  const items: PageTabItem[] = [
    {
      key: "scan-packing",
      label: "Scan Packing",
      href: "/packing-scan",
      icon: ScanBarcode,
      active: pathname === "/packing-scan",
    },
    {
      key: "scan-retur",
      label: "Scan Retur",
      href: "/packing-scan/retur",
      icon: Undo2,
      active: pathname === "/packing-scan/retur",
      activeTone: "warning",
    },
    {
      key: "shopee-kilat",
      label: "Shopee Kilat",
      href: "/packing-scan/shopee-kilat",
      icon: Zap,
      active: pathname === "/packing-scan/shopee-kilat",
    },
    {
      key: "riwayat-packing",
      label: "Riwayat Packing",
      href: "/packing-scan/riwayat",
      icon: History,
      active: pathname === "/packing-scan/riwayat",
    },
    {
      key: "riwayat-retur",
      label: "Riwayat Retur",
      href: "/packing-scan/retur/riwayat",
      icon: History,
      active: pathname === "/packing-scan/retur/riwayat",
      activeTone: "warning",
    },
    {
      key: "kemasan",
      label: "Pemakaian Kemasan",
      href: "/packing-scan/kemasan",
      icon: Package,
      active: pathname === "/packing-scan/kemasan",
    },
  ];
  return <PageTabs items={items} ariaLabel="Navigasi Packing dan Retur" />;
}

export function InputMengantarTabs({ unmappedAssigneeCount }: { unmappedAssigneeCount?: number }) {
  const pathname = usePathname();
  const items: PageTabItem[] = [
    {
      key: "antrian",
      label: "Antrian Order",
      href: "/input-mengantar",
      icon: Truck,
      active: pathname === "/input-mengantar",
    },
    {
      key: "handler-mapping",
      label: "Mapping Handler",
      href: "/input-mengantar/handler-mapping",
      icon: Link2,
      count: unmappedAssigneeCount && unmappedAssigneeCount > 0 ? unmappedAssigneeCount : null,
      badgeTone: "danger",
      active: pathname === "/input-mengantar/handler-mapping",
    },
    {
      key: "riwayat",
      label: "Riwayat",
      href: "/input-mengantar/riwayat",
      icon: History,
      active: pathname === "/input-mengantar/riwayat",
    },
  ];
  return <PageTabs items={items} ariaLabel="Navigasi Input Mengantar" />;
}

export function StokTabs() {
  const pathname = usePathname();
  const { data: session } = useSession();
  const features = effectiveFeatures(session?.user, session?.user?.allowedFeatures);

  const items: PageTabItem[] = [];
  if (features.includes("inventory")) {
    items.push({
      key: "stok-gudang",
      label: "Stok Gudang",
      href: "/inventory",
      icon: Warehouse,
      active: pathname === "/inventory",
    });
  }
  if (features.includes("mutasi")) {
    items.push({
      key: "mutasi-stok",
      label: "Mutasi Stok",
      href: "/mutasi",
      icon: Activity,
      active: pathname === "/mutasi" || pathname === "/movements",
    });
  }
  return <PageTabs items={items} ariaLabel="Navigasi Stok" />;
}

export function ProdukTabs() {
  const pathname = usePathname();
  const { data: session } = useSession();
  const features = effectiveFeatures(session?.user, session?.user?.allowedFeatures);

  const items: PageTabItem[] = [];
  if (features.includes("products")) {
    items.push({
      key: "daftar-produk",
      label: "Daftar Produk",
      href: "/products",
      icon: Package,
      active: pathname === "/products",
    });
  }
  if (features.includes("import")) {
    items.push({
      key: "import-produk",
      label: "Import Produk",
      href: "/import",
      icon: FileUp,
      active: pathname === "/import",
    });
  }
  return <PageTabs items={items} ariaLabel="Navigasi Produk" />;
}

export function SettingsTabs({ showRoles = false }: { showRoles?: boolean }) {
  const pathname = usePathname();
  const { data: session } = useSession();
  const features = effectiveFeatures(session?.user, session?.user?.allowedFeatures);
  const canManageRoles = showRoles || can(session?.user, "roles.manage");

  const items: PageTabItem[] = [];
  if (features.includes("scalev-stores")) {
    items.push({
      key: "scalev-stores",
      label: "Toko Scalev",
      href: "/settings/scalev-stores",
      icon: Store,
      active: pathname === "/settings/scalev-stores",
    });
  }
  if (features.includes("user-management")) {
    items.push({
      key: "users",
      label: "Pengguna",
      href: "/settings/users",
      icon: Users,
      active: pathname === "/settings/users",
    });
  }
  if (canManageRoles) {
    items.push({
      key: "roles",
      label: "Peran",
      href: "/settings/roles",
      icon: Shield,
      active: pathname === "/settings/roles",
    });
  }
  return <PageTabs items={items} ariaLabel="Navigasi Pengaturan" />;
}

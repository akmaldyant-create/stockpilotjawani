"use client";

import { useState, useEffect, useCallback } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { SearchInput } from "@/components/ui/search-input";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Plus, ArrowUpDown, ArrowUp, ArrowDown } from "lucide-react";
import { PaginationControls } from "@/components/ui/pagination-controls";
import { ProdukTabs } from "@/components/layout/section-tabs";
import { useDebounce } from "@/hooks/use-debounce";
import { formatRp } from "@/lib/format";

type SortKey = "sku" | "name" | "category" | "hpp" | "totalStock";
type SortDir = "asc" | "desc";

const PAGE_SIZE = 50;

interface Product {
  id: string;
  sku: string;
  name: string;
  category: string | null;
  unit: string;
  isConsumable?: boolean;
  hpp: number;
  totalStock: number;
}

export default function ProductsPage() {
  const router = useRouter();
  const [products, setProducts] = useState<Product[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("");
  const [categories, setCategories] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [sortKey, setSortKey] = useState<SortKey>("name");
  const [sortDir, setSortDir] = useState<SortDir>("asc");
  const debouncedSearch = useDebounce(search);

  const fetchProducts = useCallback(async () => {
    setLoading(true);
    const params = new URLSearchParams({
      page: page.toString(),
      limit: PAGE_SIZE.toString(),
      sortKey,
      sortDir,
    });
    if (debouncedSearch) params.set("search", debouncedSearch);
    if (category && category !== "all") params.set("category", category);

    const res = await fetch(`/api/products?${params}`);
    const data = await res.json();
    setProducts(data.products);
    setTotal(data.total);
    setTotalPages(data.totalPages);
    setLoading(false);
  }, [page, debouncedSearch, category, sortKey, sortDir]);

  useEffect(() => { fetchProducts(); }, [fetchProducts]);
  useEffect(() => {
    fetch("/api/products/categories").then((r) => r.json()).then(setCategories);
  }, []);
  useEffect(() => { setPage(1); }, [debouncedSearch, category, sortKey, sortDir]);

  function toggleSort(key: SortKey) {
    if (sortKey === key) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(key);
      setSortDir(key === "sku" || key === "name" || key === "category" ? "asc" : "desc");
    }
  }

  function SortIcon({ col }: { col: SortKey }) {
    if (sortKey !== col) return <ArrowUpDown className="ml-1 h-3 w-3 inline opacity-40" />;
    return sortDir === "asc"
      ? <ArrowUp className="ml-1 h-3 w-3 inline" />
      : <ArrowDown className="ml-1 h-3 w-3 inline" />;
  }

  return (
    <div className="space-y-3">
      <ProdukTabs />
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-[22px] font-semibold tracking-tight text-foreground">Produk</h1>
          <p className="text-[12px] text-muted-foreground mt-0.5 tabular-nums">{total.toLocaleString()} produk terdaftar</p>
        </div>
        <Link href="/products/new">
          <Button size="sm" className="h-8 px-2.5 text-[11px]">
            <Plus className="mr-1 h-3.5 w-3.5" />
            Tambah
          </Button>
        </Link>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <SearchInput
          containerClassName="flex-1 min-w-[140px] max-w-sm"
          aria-label="Cari SKU atau nama produk"
          placeholder="Cari SKU atau nama produk"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          onClear={() => setSearch("")}
        />
        <Select value={category} onValueChange={(v) => setCategory(v ?? "")}>
          <SelectTrigger size="sm" aria-label="Kategori" className="w-[150px] text-[12.5px]">
            <SelectValue placeholder="Kategori" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Semua kategori</SelectItem>
            {categories.map((cat) => (
              <SelectItem key={cat} value={cat}>{cat}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <Card className="rounded-2xl border border-border/60 overflow-hidden py-0">
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className="cursor-pointer select-none" onClick={() => toggleSort("sku")}>SKU<SortIcon col="sku" /></TableHead>
                <TableHead className="cursor-pointer select-none" onClick={() => toggleSort("name")}>Nama<SortIcon col="name" /></TableHead>
                <TableHead className="cursor-pointer select-none" onClick={() => toggleSort("category")}>Kategori<SortIcon col="category" /></TableHead>
                <TableHead>Satuan</TableHead>
                <TableHead className="text-right cursor-pointer select-none" onClick={() => toggleSort("hpp")}>HPP<SortIcon col="hpp" /></TableHead>
                <TableHead className="text-right cursor-pointer select-none" onClick={() => toggleSort("totalStock")}>Stok<SortIcon col="totalStock" /></TableHead>
                <TableHead>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? (
                <TableRow>
                  <TableCell colSpan={7} className="text-center py-8 text-[12px] text-muted-foreground">
                    Memuat data...
                  </TableCell>
                </TableRow>
              ) : products.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={7} className="text-center py-8 text-[12px] text-muted-foreground">
                    {search ? "Tidak ada produk yang cocok" : "Belum ada produk"}
                  </TableCell>
                </TableRow>
              ) : (
                products.map((product) => (
                  <TableRow
                    key={product.id}
                    className="cursor-pointer hover:bg-muted/50"
                    onClick={() => router.push(`/products/${product.id}`)}
                  >
                    <TableCell className="font-mono text-[11px] text-primary">
                      {product.sku}
                    </TableCell>
                    <TableCell className="font-medium text-[12px] max-w-[260px] truncate">
                      <span>{product.name}</span>
                      {product.isConsumable && (
                        <Badge variant="info" className="font-normal text-[10px] px-1.5 py-0 h-4 ml-1.5 align-middle">
                          Kemasan
                        </Badge>
                      )}
                    </TableCell>
                    <TableCell>
                      {product.category && (
                        <Badge variant="secondary" className="font-normal text-[10px] px-1.5 py-0 h-4">{product.category}</Badge>
                      )}
                    </TableCell>
                    <TableCell className="text-[12px] text-muted-foreground">{product.unit}</TableCell>
                    <TableCell className="text-right text-[12px] tabular-nums">
                      {product.hpp > 0 ? formatRp(product.hpp) : <span className="text-muted-foreground">-</span>}
                    </TableCell>
                    <TableCell className="text-right text-[12px] font-semibold tabular-nums">
                      {product.totalStock.toLocaleString()}
                    </TableCell>
                    <TableCell>
                      {product.totalStock === 0 ? (
                        <Badge className="bg-danger-muted text-danger hover:bg-danger-muted border-danger-border text-[10px] px-1.5 py-0 h-4">Habis</Badge>
                      ) : (
                        <Badge className="bg-primary/10 text-primary hover:bg-primary/10 border-primary/20 text-[10px] px-1.5 py-0 h-4">Aman</Badge>
                      )}
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </CardContent>
        <PaginationControls
          page={page}
          totalPages={totalPages}
          total={total}
          limit={PAGE_SIZE}
          itemLabel="produk"
          disabled={loading}
          onPageChange={setPage}
        />
      </Card>
    </div>
  );
}

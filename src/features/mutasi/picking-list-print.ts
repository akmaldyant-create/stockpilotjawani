export interface PickingListMutationRow {
  outQty: number;
  product: { sku: string; name: string };
}

export function openPickingListPrintWindow(params: {
  mutations: PickingListMutationRow[];
  warehouseName: string;
  dateFrom: string;
  dateTo: string;
}): boolean {
  const data = params.mutations.filter((m) => m.outQty > 0);
  if (data.length === 0) {
    alert("Tidak ada data barang keluar untuk didownload");
    return false;
  }

  const totalQty = data.reduce((s, m) => s + m.outQty, 0);
  const totalSku = new Set(data.map((m) => m.product.sku)).size;

  const skuMap = new Map<string, { sku: string; name: string; qty: number }>();
  for (const m of data) {
    const existing = skuMap.get(m.product.sku);
    if (existing) {
      existing.qty += m.outQty;
    } else {
      skuMap.set(m.product.sku, { sku: m.product.sku, name: m.product.name, qty: m.outQty });
    }
  }
  const skuList = Array.from(skuMap.values()).sort((a, b) => a.sku.localeCompare(b.sku));

  const printWindow = window.open("", "_blank");
  if (!printWindow) {
    alert("Popup blocked — izinkan popup untuk download");
    return false;
  }

  const rangeLabel = params.dateFrom === params.dateTo
    ? params.dateFrom
    : `${params.dateFrom} s/d ${params.dateTo}`;

  printWindow.document.write(`<!DOCTYPE html>
<html><head><title>Picking List - ${params.warehouseName}</title>
<style>
  * { margin: 0; padding: 0; box-sizing: border-box; }
  body { font-family: 'Inter', Arial, sans-serif; padding: 20px; color: #1a2e1a; font-size: 12px; }
  .header { display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 16px; padding-bottom: 12px; border-bottom: 2px solid #315fcf; }
  .header h1 { font-size: 18px; color: #315fcf; }
  .header .meta { text-align: right; font-size: 11px; color: #6b7c6b; }
  .summary { display: flex; gap: 24px; margin-bottom: 16px; }
  .summary-item { font-size: 11px; color: #6b7c6b; }
  .summary-item strong { color: #1a2e1a; font-size: 14px; }
  table { width: 100%; border-collapse: collapse; }
  th { background: #315fcf; color: white; text-align: left; padding: 8px 10px; font-size: 11px; font-weight: 600; }
  th:nth-child(4), td:nth-child(4) { text-align: right; width: 70px; }
  th:last-child, td:last-child { text-align: center; width: 80px; }
  td { padding: 7px 10px; border-bottom: 1px solid #e2e8e2; }
  tr:nth-child(even) { background: #f8faf8; }
  .sku { font-family: 'Courier New', monospace; font-size: 11px; color: #315fcf; }
  .check-col { width: 80px; height: 24px; border: 1px solid #ccc; border-radius: 4px; }
  .footer { margin-top: 24px; padding-top: 12px; border-top: 1px solid #e2e8e2; display: flex; justify-content: space-between; font-size: 10px; color: #9ca39c; }
  .sign-area { margin-top: 40px; display: flex; justify-content: space-between; }
  .sign-box { text-align: center; width: 200px; }
  .sign-line { border-top: 1px solid #1a2e1a; margin-top: 50px; padding-top: 4px; font-size: 11px; }
  @media print { body { padding: 10px; } }
</style></head><body>
<div class="header">
  <div>
    <h1>Picking List</h1>
    <p style="font-size:13px; margin-top:4px; font-weight:600;">${params.warehouseName}</p>
  </div>
  <div class="meta">
    <p>Tanggal: ${rangeLabel}</p>
    <p>Dicetak: ${new Date().toLocaleDateString("id-ID", { day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" })}</p>
  </div>
</div>

<div class="summary">
  <div class="summary-item">Total SKU: <strong>${totalSku}</strong></div>
  <div class="summary-item">Total Qty: <strong>${totalQty}</strong></div>
</div>

<table>
  <thead>
    <tr>
      <th>No</th>
      <th>SKU</th>
      <th>Nama Produk</th>
      <th>Qty</th>
      <th>Cek</th>
    </tr>
  </thead>
  <tbody>
    ${skuList.map((item, i) => `
    <tr>
      <td>${i + 1}</td>
      <td class="sku">${item.sku}</td>
      <td>${item.name}</td>
      <td style="text-align:right; font-weight:600;">${item.qty}</td>
      <td><div class="check-col"></div></td>
    </tr>`).join("")}
  </tbody>
</table>

<div class="sign-area">
  <div class="sign-box">
    <div class="sign-line">Disiapkan oleh</div>
  </div>
  <div class="sign-box">
    <div class="sign-line">Diperiksa oleh</div>
  </div>
</div>

<div class="footer">
  <span>Stokin — stokin.bosbot.id</span>
  <span>Picking List ${params.warehouseName} | ${params.dateFrom}</span>
</div>

<script>window.onload = function() { window.print(); }</script>
</body></html>`);
  printWindow.document.close();
  return true;
}

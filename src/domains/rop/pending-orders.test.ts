import assert from "node:assert/strict";
import test from "node:test";
import {
  aggregatePendingOrdersByProduct,
  resolveOrderLineItems,
} from "./pending-orders";

test("resolveOrderLineItems membaca lineItems valid, fallback goodsDesc tunggal, dan mengabaikan multi-koma", () => {
  assert.deepEqual(
    resolveOrderLineItems({
      lineItems: [
        { name: "  BOTOL SPRAYER - 2 L  ", qty: 2 },
        { name: "", qty: 1 },
        { name: "INVALID", qty: 0 },
      ],
      goodsDesc: "ABAIKAN",
      quantity: 1,
    }),
    [{ name: "BOTOL SPRAYER - 2 L", qty: 2 }],
  );

  assert.deepEqual(
    resolveOrderLineItems({
      lineItems: null,
      goodsDesc: "BOTOL SPRAYER - 2 L",
      quantity: 3,
    }),
    [{ name: "BOTOL SPRAYER - 2 L", qty: 3 }],
  );

  assert.deepEqual(
    resolveOrderLineItems({
      lineItems: null,
      goodsDesc: "BARANG A, BARANG B",
      quantity: 2,
    }),
    [],
  );
});

test("aggregatePendingOrdersByProduct menggabungkan Outbound PENDING + antrian aktif, ekspansi bundle, dan deduplikasi resi", () => {
  const result = aggregatePendingOrdersByProduct({
    outboundPendingSums: [
      { productId: "prod-kcm", quantity: 2 },
      { productId: "prod-bos", quantity: 1 },
    ],
    outboundPendingResis: ["RESI-DUPLIKAT", "RESI-SHOPEE"],
    inputOrders: [
      // Duplikat resi dengan OutboundOrder PENDING -> harus di-skip
      {
        lineItems: [{ name: "BOTOL SPRAYER - 2 L", qty: 1 }],
        goodsDesc: "BOTOL SPRAYER - 2 L",
        quantity: 1,
        resi: " RESI-DUPLIKAT ",
      },
      // Belum ada resi (stok_kurang), case & spasi beda -> cocokkan via ScalevMapping
      {
        lineItems: [{ name: "  botol sprayer - 2 l ", qty: 2 }],
        goodsDesc: "BOTOL SPRAYER - 2 L",
        quantity: 2,
        resi: null,
      },
      // Paket bundle (1 item jual -> 2 produk fisik dengan qtyPerOrder berbeda)
      {
        lineItems: [{ name: "Paket Kacamata Lengkap", qty: 3 }],
        goodsDesc: "Paket Kacamata Lengkap",
        quantity: 3,
        resi: null,
      },
    ],
    scalevMappings: [
      { itemName: "BOTOL SPRAYER - 2 L", productId: "prod-bos", qtyPerOrder: 1 },
      { itemName: "Paket Kacamata Lengkap", productId: "prod-kcm", qtyPerOrder: 1 },
      { itemName: "Paket Kacamata Lengkap", productId: "prod-lap", qtyPerOrder: 2 },
    ],
  });

  // prod-bos: 1 (outbound) + 2 (inputOrder) = 3; RESI-DUPLIKAT di-skip
  assert.equal(result.get("prod-bos"), 3);
  // prod-kcm: 2 (outbound) + 3*1 (bundle) = 5
  assert.equal(result.get("prod-kcm"), 5);
  // prod-lap: 3*2 (bundle) = 6
  assert.equal(result.get("prod-lap"), 6);
});

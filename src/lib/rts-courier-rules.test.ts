import assert from "node:assert/strict";
import test from "node:test";
import { isReturnAtWarehouse, normalizeResi } from "./rts-courier-rules";

test("resi scanner dibersihkan dari kutip dan diseragamkan huruf besar", () => {
  assert.equal(normalizeResi("'SPXID0590123456 "), "SPXID0590123456");
  assert.equal(normalizeResi("''3572062600305702"), "3572062600305702");
  assert.equal(normalizeResi("  ab12  "), "AB12");
});

test("kurir yang sudah diverifikasi lolos hanya pada kode sampai gudang", () => {
  assert.equal(isReturnAtWarehouse({ courier: "JT", pod_code: "402", status: "RTS" }), true);
  assert.equal(isReturnAtWarehouse({ courier: "SiCepat", pod_code: "RETURN TO SHIPPER", status: "RTS" }), true);
  assert.equal(isReturnAtWarehouse({ courier: "iDexpress", pod_code: "Return POD Scan", status: "RTS" }), true);
  assert.equal(isReturnAtWarehouse({ courier: "Ninja", pod_code: "Returned to Sender", status: "RTS" }), true);
  assert.equal(isReturnAtWarehouse({ courier: "JNE", pod_code: "R10", status: "RTS" }), true);
  assert.equal(isReturnAtWarehouse({ courier: "lion", pod_code: "POD", status: "RTS" }), true);
});

test("status transit dan POD non-RTS ditolak", () => {
  assert.equal(isReturnAtWarehouse({ courier: "JNE", pod_code: "CR1", status: "RTS" }), false);
  assert.equal(isReturnAtWarehouse({ courier: "JNE", pod_code: "R09", status: "RTS" }), false);
  assert.equal(isReturnAtWarehouse({ courier: "JT", pod_code: "401", status: "DELIVERY RETURN" }), false);
  assert.equal(isReturnAtWarehouse({ courier: "lion", pod_code: "POD", status: "DELIVERED" }), false);
  assert.equal(isReturnAtWarehouse({ courier: "SiCepat", pod_code: "POD", status: "DELIVERED" }), false);
});

test("spx dan Sap belum dikunci sebelum audit pod_code", () => {
  for (const courier of ["spx", "Sap", "SPX"]) {
    for (const pod_code of ["R10", "RTS", "POD", "402", "RETURN TO SHIPPER", "Return POD Scan", "Returned to Sender"]) {
      assert.equal(
        isReturnAtWarehouse({ courier, pod_code, status: "RTS" }),
        false,
        `${courier} ${pod_code} tidak boleh lolos tanpa kode hasil audit`,
      );
    }
  }
});

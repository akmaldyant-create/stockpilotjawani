import assert from "node:assert/strict";
import test from "node:test";
import {
  classifyUnmappedUrgency,
  isSuspectedJunkItemName,
  normalizeMappingKey,
  sortUnmappedByUrgency,
} from "./mapping-unmapped";

test("normalizeMappingKey trims and lowercases with id-ID locale", () => {
  assert.equal(normalizeMappingKey("  Diora Lens  "), "diora lens");
});

test("isSuspectedJunkItemName flags punctuation, addresses, and >100-char strings", () => {
  assert.equal(isSuspectedJunkItemName("-"), true);
  assert.equal(isSuspectedJunkItemName("a"), true);
  assert.equal(
    isSuspectedJunkItemName(
      "Jl. Hangjebat RT.001 RW.001 Desa Simpang Padang Kec.Bathin Solapan Kab.Bengkalis Riau 28784",
    ),
    true,
  );
  assert.equal(isSuspectedJunkItemName("x".repeat(101)), true);
  assert.equal(isSuspectedJunkItemName("Diora Lens Kacamata - ALL IN - Usia"), false);
  assert.equal(isSuspectedJunkItemName("Bluboo"), false);
});

test("classifyUnmappedUrgency classifies active, stale, and junk accurately", () => {
  const now = new Date("2026-12-06T00:00:00Z");
  assert.equal(
    classifyUnmappedUrgency({ itemName: "-", lastSeen: now, pendingRows: 5, now }),
    "junk",
  );
  assert.equal(
    classifyUnmappedUrgency({
      itemName: "Produk Lama Ada Pending",
      lastSeen: new Date("2026-05-01T00:00:00Z"),
      pendingRows: 2,
      now,
    }),
    "active",
  );
  assert.equal(
    classifyUnmappedUrgency({
      itemName: "TRINITY BAGS 3in1",
      lastSeen: new Date("2026-12-05T00:00:00Z"),
      pendingRows: 0,
      now,
    }),
    "active",
  );
  assert.equal(
    classifyUnmappedUrgency({
      itemName: "Bluboo",
      lastSeen: new Date("2026-10-27T00:00:00Z"),
      pendingRows: 0,
      now,
    }),
    "stale",
  );
});

test("sortUnmappedByUrgency puts pending active first, then recent active, stale, and junk", () => {
  const sorted = sortUnmappedByUrgency([
    { urgency: "junk", pendingRows: 0, lastSeen: "2026-12-05", sortLabel: "-" },
    { urgency: "stale", pendingRows: 0, lastSeen: "2026-10-27", sortLabel: "Bluboo" },
    { urgency: "active", pendingRows: 0, lastSeen: "2026-12-05", sortLabel: "Recent" },
    { urgency: "active", pendingRows: 3, lastSeen: "2026-11-01", sortLabel: "Pending" },
  ]);
  assert.deepEqual(
    sorted.map((r) => r.sortLabel),
    ["Pending", "Recent", "Bluboo", "-"],
  );
});

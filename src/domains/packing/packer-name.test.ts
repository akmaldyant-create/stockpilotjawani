import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { resolvePackerName } from "./packer-name";

describe("resolvePackerName", () => {
  it("falls back to authenticated session user name when body packer is omitted", () => {
    assert.equal(resolvePackerName(undefined, "Budi Packer"), "Budi Packer");
    assert.equal(resolvePackerName("", "  Sari Gudang  "), "Sari Gudang");
    assert.equal(resolvePackerName(null, "Andi"), "Andi");
  });

  it("prefers explicit non-empty requested packer name over session user name", () => {
    assert.equal(resolvePackerName("  Rina  ", "Budi Packer"), "Rina");
  });

  it("returns null when both requested name and session user name are empty", () => {
    assert.equal(resolvePackerName(undefined, undefined), null);
    assert.equal(resolvePackerName("   ", "   "), null);
    assert.equal(resolvePackerName(null, null), null);
  });
});

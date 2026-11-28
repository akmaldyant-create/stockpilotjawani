import assert from "node:assert/strict";
import test, { mock } from "node:test";
import { attachParameterGuard, warnIfParameterHeavy, PRISMA_PARAMETER_WARN_AT } from "@/lib/prisma";

const SECRET = "rahasia-parameter-jangan-masuk-log";

test("peringatan parameter hanya mencatat jumlah, tidak memblokir, dan diam di ambang", () => {
  assert.equal(PRISMA_PARAMETER_WARN_AT, 1_000);
  const warn = mock.method(console, "warn", () => undefined);
  try {
    warnIfParameterHeavy({ sql: "select 1", args: Array.from({ length: 1_000 }, () => SECRET) });
    assert.equal(warn.mock.calls.length, 0);

    warnIfParameterHeavy({ sql: "select 1", args: [] });
    warnIfParameterHeavy({ sql: "select 1" });
    assert.equal(warn.mock.calls.length, 0);

    warnIfParameterHeavy({
      sql: "select $1",
      args: Array.from({ length: 1_001 }, () => SECRET),
    });
    assert.equal(warn.mock.calls.length, 1);
    const message = String(warn.mock.calls[0]?.arguments[0]);
    assert.match(message, /1001 parameter/);
    assert.match(message, /panjang SQL/);
    assert.equal(message.includes(SECRET), false);
  } finally {
    warn.mock.restore();
  }
});

test("guard adapter dan transaksi tetap meneruskan query", async () => {
  const warn = mock.method(console, "warn", () => undefined);
  try {
    const tx = {
      async queryRaw(query: { sql: string; args?: readonly unknown[] }) {
        return `tx:${query.args?.length ?? 0}`;
      },
      async executeRaw(query: { sql: string; args?: readonly unknown[] }) {
        return query.args?.length ?? 0;
      },
    };
    const adapter = {
      async queryRaw(query: { sql: string; args?: readonly unknown[] }) {
        return `ok:${query.args?.length ?? 0}`;
      },
      async executeRaw() {
        return 0;
      },
      async startTransaction() {
        return tx;
      },
    };
    const guarded = attachParameterGuard(adapter);
    assert.equal(await guarded.queryRaw({ sql: "select 1", args: [SECRET] }), "ok:1");
    const started = await guarded.startTransaction();
    assert.equal(
      await started.queryRaw({ sql: "select 1", args: Array.from({ length: 1_001 }, () => SECRET) }),
      "tx:1001",
    );
    assert.equal(warn.mock.calls.length, 1);
    assert.equal(String(warn.mock.calls[0]?.arguments[0]).includes(SECRET), false);
    assert.equal(await started.executeRaw({ sql: "update t set a = $1", args: [1] }), 1);
  } finally {
    warn.mock.restore();
  }
});

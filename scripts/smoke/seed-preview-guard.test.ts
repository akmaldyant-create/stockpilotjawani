import assert from "node:assert/strict";
import test from "node:test";
import {
  assertPreviewSeedTarget,
  formatPreviewAccounts,
  PREVIEW_DB_REF,
  PRODUCTION_DB_REF,
  runSeedCli,
} from "../seed-preview";

const PASSWORD = "sandi-uji-panjang";

test("guard menolak ref produksi tanpa membuka database", async () => {
  const errors: string[] = [];
  let opened = 0;
  const code = await runSeedCli({
    DATABASE_URL: `postgresql://postgres.${PRODUCTION_DB_REF}:rahasia-db@db.example:5432/postgres`,
    SEED_TARGET: "preview-branch",
    SEED_PASSWORD: PASSWORD,
  }, {
    open: async () => {
      opened += 1;
      throw new Error("tidak boleh connect");
    },
    error: (line) => errors.push(line),
  });
  assert.equal(code, 1);
  assert.equal(opened, 0);
  assert.match(errors.join("\n"), /produksi/);
  assert.equal(errors.join("\n").includes("rahasia-db"), false);
  assert.equal(errors.join("\n").includes("postgresql://"), false);
});

test("guard menolak URL tanpa ref preview dan tanpa SEED_TARGET", async () => {
  let opened = 0;
  const missingTarget = await runSeedCli({
    DATABASE_URL: `postgresql://postgres.${PREVIEW_DB_REF}:rahasia-db@db.example:5432/postgres`,
    SEED_PASSWORD: PASSWORD,
  }, {
    open: async () => {
      opened += 1;
      throw new Error("tidak boleh connect");
    },
    error: () => {},
  });
  const otherDb = await runSeedCli({
    DATABASE_URL: "postgresql://postgres.lain:rahasia-db@db.example:5432/postgres",
    SEED_TARGET: "preview-branch",
    SEED_PASSWORD: PASSWORD,
  }, {
    open: async () => {
      opened += 1;
      throw new Error("tidak boleh connect");
    },
    error: () => {},
  });
  const bothRefs = assertPreviewSeedTarget({
    DATABASE_URL: `postgresql://postgres.${PRODUCTION_DB_REF}.${PREVIEW_DB_REF}@db.example/postgres`,
    SEED_TARGET: "preview-branch",
  });
  assert.equal(missingTarget, 1);
  assert.equal(otherDb, 1);
  assert.equal(bothRefs.ok, false);
  assert.equal(opened, 0);
});

test("guard lolos hanya untuk branch preview dan daftar akun tidak memuat password", async () => {
  const logs: string[] = [];
  let opened = 0;
  const code = await runSeedCli({
    DATABASE_URL: `postgresql://postgres.${PREVIEW_DB_REF}:rahasia-db@aws.pooler:6543/postgres`,
    SEED_TARGET: "preview-branch",
    SEED_PASSWORD: PASSWORD,
  }, {
    open: async () => {
      opened += 1;
      return {
        seed: async () => [{ email: "pemilik@uji.invalid", role: "OWNER", warehouse: null, active: true }],
        disconnect: async () => {},
      };
    },
    log: (line) => logs.push(line),
    error: () => {},
  });
  assert.equal(code, 0);
  assert.equal(opened, 1);
  const text = logs.join("\n");
  assert.match(text, /pemilik@uji.invalid \| OWNER/);
  assert.equal(text.includes(PASSWORD), false);
  assert.equal(text.includes("rahasia-db"), false);
  const rendered = formatPreviewAccounts([
    { email: "staf-a@uji.invalid", role: "WAREHOUSE_STAFF", warehouse: "Gudang Uji A", active: true },
  ]);
  assert.match(rendered, /Gudang Uji A/);
  assert.equal(rendered.includes(PASSWORD), false);
});

test("password pendek ditolak sebelum database dibuka", async () => {
  let opened = 0;
  const code = await runSeedCli({
    DATABASE_URL: `postgresql://postgres.${PREVIEW_DB_REF}@db.example/postgres`,
    SEED_TARGET: "preview-branch",
    SEED_PASSWORD: "pendek",
  }, {
    open: async () => {
      opened += 1;
      throw new Error("tidak boleh connect");
    },
    error: () => {},
  });
  assert.equal(code, 1);
  assert.equal(opened, 0);
});

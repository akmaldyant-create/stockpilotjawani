import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { compare } from "bcryptjs";
import { NextRequest } from "next/server";
import type { AccessSession } from "./access";
import { handlePasswordReset } from "./user-password";

const srcRoot = fileURLToPath(new URL("../", import.meta.url));

function access(role: AccessSession["role"]): AccessSession {
  return {
    userId: "owner-1",
    role,
    warehouseId: null,
    allowedFeatures: [],
    isActive: true,
  };
}

function request(body?: unknown) {
  return new NextRequest("https://stockpilot.test/api/users/user-1/reset-password", {
    method: "POST",
    headers: body === undefined ? undefined : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

function sourceFiles(dir: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) files.push(...sourceFiles(full));
    else if (/\.(ts|tsx)$/.test(entry) && !entry.endsWith(".test.ts")) files.push(full);
  }
  return files;
}

test("route /api/users/passwords sudah dihapus (404)", () => {
  const routeFile = fileURLToPath(new URL("../app/api/users/passwords/route.ts", import.meta.url));
  assert.equal(existsSync(routeFile), false);

  const references = sourceFiles(srcRoot).filter((file) => {
    const source = readFileSync(file, "utf8");
    return source.includes("/api/users/passwords") || source.includes("plainPassword");
  });
  assert.deepEqual(references, []);
});

test("reset password menolak selain owner dan hanya menyimpan hash", async () => {
  let lookups = 0;
  const saved: { id: string; hashedPassword: string }[] = [];

  const forbidden = await handlePasswordReset(request({ password: "rahasia123" }), "user-1", {
    getAccess: async () => access("FINANCE"),
    findUser: async () => {
      lookups += 1;
      return { id: "user-1" };
    },
    saveHash: async () => {
      throw new Error("tidak boleh menulis");
    },
  });
  assert.equal(forbidden.status, 403);
  assert.deepEqual(await forbidden.json(), { error: "Forbidden" });
  assert.equal(lookups, 0);

  for (const role of ["WAREHOUSE_STAFF", "HEAD_ADVERTISER", "STOCK_VIEWER"] as const) {
    const response = await handlePasswordReset(request({}), "user-1", {
      getAccess: async () => access(role),
      findUser: async () => {
        throw new Error("tidak boleh membaca");
      },
      saveHash: async () => {
        throw new Error("tidak boleh menulis");
      },
    });
    assert.equal(response.status, 403);
  }

  const anonymous = await handlePasswordReset(request({}), "user-1", {
    getAccess: async () => null,
    findUser: async () => {
      throw new Error("tidak boleh membaca");
    },
    saveHash: async () => {
      throw new Error("tidak boleh menulis");
    },
  });
  assert.equal(anonymous.status, 401);

  const response = await handlePasswordReset(request({}), "user-1", {
    getAccess: async () => access("OWNER"),
    findUser: async (id) => ({ id }),
    saveHash: async (id, hashedPassword) => {
      saved.push({ id, hashedPassword });
    },
  });
  const body = await response.json();
  const stored = saved.at(-1);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  assert.ok(stored);
  assert.equal(stored.id, "user-1");
  assert.equal(typeof body.password, "string");
  assert.ok(body.password.length >= 20);
  assert.match(body.password, /[a-z]/);
  assert.match(body.password, /[A-Z]/);
  assert.match(body.password, /[2-9]/);
  assert.match(body.password, /[!@#$%*\-_]/);
  assert.notEqual(stored.hashedPassword, body.password);
  assert.equal(await compare(body.password, stored.hashedPassword), true);
  assert.deepEqual(Object.keys(stored).sort(), ["hashedPassword", "id"]);

  const typed = await handlePasswordReset(request({ password: "Rahasia#123" }), "user-2", {
    getAccess: async () => access("OWNER"),
    findUser: async (id) => ({ id }),
    saveHash: async (id, hashedPassword) => {
      saved.push({ id, hashedPassword });
    },
  });
  const typedBody = await typed.json();
  const typedStored = saved.at(-1);
  assert.equal(typed.status, 200);
  assert.equal(typedBody.password, "Rahasia#123");
  assert.ok(typedStored);
  assert.notEqual(typedStored.hashedPassword, "Rahasia#123");
  assert.equal(await compare("Rahasia#123", typedStored.hashedPassword), true);
});

test("reset password dan user create/update tidak menulis salinan plaintext", () => {
  const resetRoute = readFileSync(new URL("../app/api/users/[id]/reset-password/route.ts", import.meta.url), "utf8");
  const createRoute = readFileSync(new URL("../app/api/users/route.ts", import.meta.url), "utf8");
  const updateRoute = readFileSync(new URL("../app/api/users/[id]/route.ts", import.meta.url), "utf8");

  assert.match(resetRoute, /getAccess/);
  assert.match(resetRoute, /data:\s*\{\s*hashedPassword\s*\}/);
  assert.doesNotMatch(resetRoute, /plainPassword/);
  assert.doesNotMatch(createRoute, /plainPassword/);
  assert.doesNotMatch(updateRoute, /plainPassword/);
  assert.match(createRoute, /hashedPassword/);
  assert.match(updateRoute, /hashedPassword/);
});

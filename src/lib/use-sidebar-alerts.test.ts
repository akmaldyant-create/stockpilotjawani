import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { EMPTY_SIDEBAR_ALERTS, SIDEBAR_ALERT_REFRESH_MS, createSidebarAlertPoller } from "./sidebar-alert-poller";
import type { SidebarAlerts } from "./sidebar-alerts";

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

test("poller sidebar tidak fetch saat tab tersembunyi dan fetch lagi saat terlihat", async () => {
  let hidden = true;
  let calls = 0;
  const timer: { run: (() => void) | null } = { run: null };
  const seen: SidebarAlerts[] = [];
  const poller = createSidebarAlertPoller({
    isHidden: () => hidden,
    fetchAlerts: async () => {
      calls += 1;
      return { ...EMPTY_SIDEBAR_ALERTS, stokMinus: calls };
    },
    schedule: (callback) => {
      timer.run = callback;
      return () => {
        timer.run = null;
      };
    },
    listenVisibility: () => () => {},
  });

  poller.subscribe((alerts) => seen.push(alerts));
  await poller.whenIdle();
  await timer.run?.();
  assert.equal(calls, 0);
  assert.deepEqual(seen.map((alerts) => alerts.stokMinus), [0]);

  hidden = false;
  await poller.onVisibilityChange();
  assert.equal(calls, 1);
  assert.equal(poller.snapshot().stokMinus, 1);

  hidden = true;
  await poller.tick();
  assert.equal(calls, 1);
});

test("poller sidebar tidak menumpuk request dan hanya satu interval untuk dua pemakai", async () => {
  const gate = deferred();
  let calls = 0;
  let intervals = 0;
  const timer: { run: (() => void) | null } = { run: null };
  const poller = createSidebarAlertPoller({
    isHidden: () => false,
    fetchAlerts: async () => {
      calls += 1;
      await gate.promise;
      return { ...EMPTY_SIDEBAR_ALERTS, mapping: calls };
    },
    schedule: (callback) => {
      intervals += 1;
      timer.run = callback;
      return () => {
        intervals -= 1;
        timer.run = null;
      };
    },
    listenVisibility: () => () => {},
  });

  const stopDesktop = poller.subscribe(() => {});
  const stopMobile = poller.subscribe(() => {});
  assert.equal(intervals, 1);
  assert.equal(calls, 1);

  const overlapped = Promise.all([poller.tick(), poller.onVisibilityChange()]);
  timer.run?.();
  assert.equal(calls, 1);

  gate.resolve();
  await overlapped;
  await poller.whenIdle();
  assert.equal(calls, 1);

  await poller.tick();
  assert.equal(calls, 2);

  stopDesktop();
  assert.equal(intervals, 1);
  stopMobile();
  assert.equal(intervals, 0);
});

test("hook sidebar memakai poller bersama, bukan interval sendiri", () => {
  const source = readFileSync(new URL("./use-sidebar-alerts.ts", import.meta.url), "utf8");
  assert.match(source, /sharedPoller\(\)\.subscribe/);
  assert.match(source, /if \(!enabled\) return/);
  assert.match(source, /document\.hidden/);
  assert.doesNotMatch(source, /setInterval/);
  assert.match(
    readFileSync(new URL("./sidebar-alert-poller.ts", import.meta.url), "utf8"),
    /visibilitychange/,
  );
});

test("poller sidebar menahan refresh berulang saat pindah tab cepat dalam jeda 3 menit", async () => {
  assert.equal(SIDEBAR_ALERT_REFRESH_MS, 180_000);
  let now = 1_000_000;
  let calls = 0;
  const poller = createSidebarAlertPoller({
    isHidden: () => false,
    now: () => now,
    fetchAlerts: async () => {
      calls += 1;
      return { ...EMPTY_SIDEBAR_ALERTS, stokMinus: calls };
    },
    schedule: () => () => {},
    listenVisibility: () => () => {},
  });

  const stop = poller.subscribe(() => {});
  await poller.whenIdle();
  assert.equal(calls, 1);

  now += 30_000;
  await poller.onVisibilityChange();
  assert.equal(calls, 1);

  now += 150_000;
  await poller.onVisibilityChange();
  assert.equal(calls, 2);
  stop();
});

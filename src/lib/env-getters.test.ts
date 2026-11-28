import assert from "node:assert/strict";
import test from "node:test";
import { getBosbotSsoSecret } from "./bosbot-sso";
import { getMengantarConfig } from "./mengantar-config";
import { getScalevConfig } from "./scalev-config";

function withEnv(name: string, run: () => void) {
  const previous = process.env[name];
  try {
    run();
  } finally {
    if (previous === undefined) delete process.env[name];
    else process.env[name] = previous;
  }
}

test("fallback getter Scalev, Mengantar, dan Bosbot SSO identik dengan sebelumnya", { concurrency: false }, () => {
  withEnv("SCALEV_API_URL", () => {
    withEnv("SCALEV_API_KEY", () => {
      delete process.env.SCALEV_API_URL;
      delete process.env.SCALEV_API_KEY;
      assert.deepEqual(getScalevConfig(), {
        apiUrl: "https://api.scalev.com/v3",
        token: undefined,
      });

      process.env.SCALEV_API_URL = "";
      process.env.SCALEV_API_KEY = "";
      assert.deepEqual(getScalevConfig(), { apiUrl: "", token: "" });

      process.env.SCALEV_API_URL = "  https://api.example.test/v3\\n";
      process.env.SCALEV_API_KEY = "  test-key\\n";
      assert.deepEqual(getScalevConfig(), {
        apiUrl: "https://api.example.test/v3",
        token: "test-key",
      });

      process.env.SCALEV_API_URL = "https://satu.example";
      assert.equal(getScalevConfig().apiUrl, "https://satu.example");
      process.env.SCALEV_API_URL = "https://dua.example";
      assert.equal(getScalevConfig().apiUrl, "https://dua.example");
    });
  });

  withEnv("MENGANTAR_API_KEY", () => {
    withEnv("MENGANTAR_BASE_URL", () => {
      delete process.env.MENGANTAR_API_KEY;
      delete process.env.MENGANTAR_BASE_URL;
      assert.deepEqual(getMengantarConfig(), { apiKey: "", baseUrl: "" });

      process.env.MENGANTAR_API_KEY = "   ";
      process.env.MENGANTAR_BASE_URL = "";
      assert.deepEqual(getMengantarConfig(), { apiKey: "", baseUrl: "" });

      process.env.MENGANTAR_API_KEY = "  key-uji\\n";
      process.env.MENGANTAR_BASE_URL = "  https://mengantar.example\\n";
      assert.deepEqual(getMengantarConfig(), {
        apiKey: "key-uji",
        baseUrl: "https://mengantar.example",
      });

      process.env.MENGANTAR_BASE_URL = "https://satu.example";
      assert.equal(getMengantarConfig().baseUrl, "https://satu.example");
      process.env.MENGANTAR_BASE_URL = "https://dua.example";
      assert.equal(getMengantarConfig().baseUrl, "https://dua.example");
    });
  });

  withEnv("BOSBOT_SSO_SECRET", () => {
    delete process.env.BOSBOT_SSO_SECRET;
    assert.equal(getBosbotSsoSecret(), null);
    process.env.BOSBOT_SSO_SECRET = "   ";
    assert.equal(getBosbotSsoSecret(), null);
    process.env.BOSBOT_SSO_SECRET = "  rahasia-uji  ";
    assert.equal(getBosbotSsoSecret(), "rahasia-uji");
  });
});

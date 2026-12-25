import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defineConfig, devices } from "@playwright/test";
import { loadLocalEnv } from "./db/load-env.mjs";
import { requireSafeTestDatabaseUrl } from "./tests/helpers/safe-test-database";

loadLocalEnv();

const databaseUrl = requireSafeTestDatabaseUrl();

// Workers inherit this run's inbox path. Only the test server writes to it.
process.env.LAVERIE_TEST_INBOX ??= join(tmpdir(), `laverie-sms-${randomUUID()}`);

export default defineConfig({
  testDir: "./e2e",
  // The browser fixtures share one database, including the count of active admins.
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  use: {
    baseURL: "http://127.0.0.1:3000",
  },
  webServer: {
    command: "node --import ./e2e/sms-inbox.mjs node_modules/next/dist/bin/next start",
    url: "http://127.0.0.1:3000/api/health",
    reuseExistingServer: false,
    timeout: 120_000,
    env: {
      ...process.env,
      DATABASE_URL: databaseUrl,
      SESSION_SECRET: "playwright-only-session-key-for-local-tests",
      CENTS_WEBHOOK_HEADER_NAME: "X-Cents-Test",
      CENTS_WEBHOOK_HEADER_SECRET: "playwright-only",
      CENTS_STORE_ALLOWLIST: '{"soho":101,"east_village":102}',
      TWILIO_VERIFY_SERVICE_SID: "test-service",
      TWILIO_ACCOUNT_SID: "test-account",
      TWILIO_AUTH_TOKEN: "test-token",
    },
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
});

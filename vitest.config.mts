import { defineConfig } from "vitest/config";
import { loadLocalEnv } from "./db/load-env.mjs";

loadLocalEnv();

if (!process.env.DATABASE_URL) {
  process.env.DATABASE_URL = "postgresql://laverie:laverie@127.0.0.1:5432/laverie_test";
}

export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    fileParallelism: false,
    env: { DATABASE_URL: process.env.DATABASE_URL },
  },
});

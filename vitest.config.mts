import { defineConfig } from "vitest/config";
import { loadLocalEnv } from "./db/load-env.mjs";

loadLocalEnv();

export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    fileParallelism: false,
    env: process.env.DATABASE_URL
      ? { DATABASE_URL: process.env.DATABASE_URL }
      : {},
  },
});

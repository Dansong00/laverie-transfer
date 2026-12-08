import { existsSync } from "node:fs";

const files = [".env.local", ".env"];

export function loadLocalEnv() {
  for (const file of files) {
    if (existsSync(file)) process.loadEnvFile(file);
  }
}

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { en } from "../i18n/en";
import { es } from "../i18n/es";

function walk(dir: string, acc: string[] = []) {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name === ".next" || name === ".git") continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path, acc);
    else acc.push(path);
  }
  return acc;
}

function referencedKeys(root: string, keys: readonly string[]) {
  const used = new Set<string>();
  for (const file of walk(root)) {
    if (!/\.(ts|tsx)$/.test(file)) continue;
    if (file.endsWith("/i18n/en.ts") || file.endsWith("/i18n/es.ts")) continue;
    const source = readFileSync(file, "utf8");
    for (const key of keys) {
      if (used.has(key)) continue;
      if (new RegExp(`['"\`]${key}['"\`]`).test(source) || new RegExp(`\\.${key}\\b`).test(source)) {
        used.add(key);
      }
    }
  }
  return used;
}

export function unusedMessageKeys(root: string) {
  const keys = Object.keys(en);
  const used = referencedKeys(root, keys);
  return keys.filter((key) => !used.has(key)).sort();
}

export function localeKeyDrift() {
  const english = new Set(Object.keys(en));
  const spanish = new Set(Object.keys(es));
  return {
    missingFromEs: [...english].filter((key) => !spanish.has(key)).sort(),
    missingFromEn: [...spanish].filter((key) => !english.has(key)).sort(),
  };
}

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { phaseIds } from "../i18n/transfer";

const className = /(-?[_a-zA-Z][_a-zA-Z0-9-]*)/g;

export const dynamicSuffixes = {
  "s-": phaseIds.map((phase) => phase.replaceAll("_", "-")),
  "badge-": [...phaseIds.map((phase) => phase.replaceAll("_", "-")), "ready"],
};

function walk(dir: string, acc: string[] = []) {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name === ".next" || name === ".git") continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path, acc);
    else acc.push(path);
  }
  return acc;
}

function addToken(tokens: Set<string>, raw: string) {
  const token = raw.replace(/^[^\w-]+|[^\w-]+$/g, "");
  if (/^-?[_a-zA-Z][_a-zA-Z0-9-]*$/.test(token)) tokens.add(token);
}

function interpolationEnd(source: string, open: number) {
  let depth = 1;
  for (let index = open + 2; index < source.length; index += 1) {
    if (source[index] === "{") depth += 1;
    else if (source[index] === "}" && --depth === 0) return index;
  }
  return source.length - 1;
}

function referencesFrom(source: string, tokens: Set<string>, prefixes: Set<string>) {
  let cursor = 0;
  while (cursor < source.length) {
    if (source[cursor] !== "`") {
      cursor += 1;
      continue;
    }
    let index = cursor + 1;
    let staticPart = "";
    const staticParts: string[] = [];
    const interpolations: string[] = [];
    while (index < source.length && source[index] !== "`") {
      if (source[index] === "\\") {
        staticPart += source[index + 1] ?? "";
        index += 2;
        continue;
      }
      if (source[index] === "$" && source[index + 1] === "{") {
        staticParts.push(staticPart);
        staticPart = "";
        const end = interpolationEnd(source, index);
        interpolations.push(source.slice(index + 2, end));
        index = end + 1;
        continue;
      }
      staticPart += source[index];
      index += 1;
    }
    staticParts.push(staticPart);
    staticParts.forEach((part, partIndex) => {
      const pieces = part.split(/\s+/).filter(Boolean);
      pieces.forEach((piece, pieceIndex) => {
        const adjacent = partIndex < interpolations.length && pieceIndex === pieces.length - 1 && !/\s$/.test(part);
        if (adjacent && piece.endsWith("-")) prefixes.add(piece);
        else addToken(tokens, piece);
      });
    });
    for (const expression of interpolations) referencesFrom(expression, tokens, prefixes);
    cursor = index + 1;
  }
  const withoutTemplates = source.replace(/`(?:\\[\s\S]|[^`])*`/g, " ");
  for (const match of withoutTemplates.matchAll(/(["'])(?:\\.|(?!\1)[\s\S])*?\1/g)) {
    for (const piece of match[0].slice(1, -1).split(/\s+/)) addToken(tokens, piece);
  }
}

function classSelectors(css: string) {
  const classes = new Set<string>();
  const stripped = css.replace(/\/\*[\s\S]*?\*\//g, "").replace(/url\([^)]*\)/g, "");
  for (const match of stripped.matchAll(new RegExp(`\\.${className.source}`, "g"))) {
    const name = match[1];
    if (name) classes.add(name);
  }
  return classes;
}

function dynamicClass(name: string, prefixes: Set<string>) {
  for (const prefix of prefixes) {
    if (!name.startsWith(prefix) || name.length === prefix.length) continue;
    const suffix = name.slice(prefix.length);
    const allowed = dynamicSuffixes[prefix as keyof typeof dynamicSuffixes];
    if (allowed) return allowed.includes(suffix);
    return true;
  }
  return false;
}

function classNameValues(source: string, tokens: Set<string>, prefixes: Set<string>) {
  for (const match of source.matchAll(/\b[A-Za-z]*[Cc]lassName\s*=\s*/g)) {
    const cursor = (match.index ?? 0) + match[0].length;
    const quote = source[cursor];
    if (quote === '"' || quote === "'") {
      const end = source.indexOf(quote, cursor + 1);
      if (end < 0) return;
      for (const piece of source.slice(cursor + 1, end).split(/\s+/)) addToken(tokens, piece);
      continue;
    }
    if (quote === "{") referencesFrom(source.slice(cursor + 1, interpolationEnd(source, cursor - 1)), tokens, prefixes);
  }
}

export function unusedStyleClasses(root: string) {
  const tokens = new Set<string>();
  const prefixes = new Set<string>();
  for (const file of walk(join(root, "app"))) {
    if (!/\.(ts|tsx)$/.test(file) || file.includes(`${join("app", "styles")}`)) continue;
    classNameValues(readFileSync(file, "utf8"), tokens, prefixes);
  }
  const unused = new Map<string, string[]>();
  for (const file of walk(join(root, "app", "styles"))) {
    if (!file.endsWith(".css")) continue;
    const names = [...classSelectors(readFileSync(file, "utf8"))]
      .filter((name) => !tokens.has(name) && !dynamicClass(name, prefixes))
      .sort();
    if (names.length) unused.set(file.slice(root.length + 1), names);
  }
  return unused;
}

function dataScreenValues(source: string) {
  const values = new Set<string>();
  for (const match of source.matchAll(/\bdata-screen\s*=\s*(?:"([^"]*)"|'([^']*)'|\{([^}]*)\})/g)) {
    const literal = match[1] ?? match[2];
    if (literal) values.add(literal);
    const expression = match[3] ?? "";
    for (const piece of expression.matchAll(/["']([^"']+)["']/g)) values.add(piece[1]);
  }
  return values;
}

export function unusedDataScreenSelectors(root: string) {
  const values = new Set<string>();
  for (const file of walk(join(root, "app"))) {
    if (!/\.(ts|tsx)$/.test(file) || file.includes(`${join("app", "styles")}`)) continue;
    for (const value of dataScreenValues(readFileSync(file, "utf8"))) values.add(value);
  }
  const unused = new Map<string, string[]>();
  for (const file of walk(join(root, "app", "styles"))) {
    if (!file.endsWith(".css")) continue;
    const css = readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    const prefixes = [...css.matchAll(/\[data-screen\^=["']([^"']+)["']\]/g)].map((match) => match[1]);
    const missing = [...new Set(prefixes.filter((prefix) => ![...values].some((value) => value.startsWith(prefix))))].sort();
    if (missing.length) unused.set(file.slice(root.length + 1), missing);
  }
  return unused;
}

function nextBreak(css: string, start: number, end: number) {
  let quote = "";
  for (let index = start; index < end; index += 1) {
    const char = css[index];
    if (quote) {
      if (char === "\\") index += 1;
      else if (char === quote) quote = "";
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      continue;
    }
    if (char === "/" && css[index + 1] === "*") {
      const close = css.indexOf("*/", index + 2);
      index = close < 0 ? end - 1 : close + 1;
      continue;
    }
    if (char === "{" || char === ";") return index;
  }
  return end;
}

function matchingBrace(css: string, open: number, end: number) {
  let depth = 0;
  let quote = "";
  for (let index = open; index < end; index += 1) {
    const char = css[index];
    if (quote) {
      if (char === "\\") index += 1;
      else if (char === quote) quote = "";
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      continue;
    }
    if (char === "/" && css[index + 1] === "*") {
      const close = css.indexOf("*/", index + 2);
      index = close < 0 ? end - 1 : close + 1;
      continue;
    }
    if (char === "{") depth += 1;
    else if (char === "}" && --depth === 0) return index;
  }
  return end - 1;
}

function splitSelectors(prelude: string) {
  const parts: string[] = [];
  let current = "";
  let depth = 0;
  for (const char of prelude) {
    if (char === "(") depth += 1;
    else if (char === ")") depth -= 1;
    else if (char === "," && depth === 0) {
      parts.push(current);
      current = "";
      continue;
    }
    current += char;
  }
  parts.push(current);
  return parts;
}

function selectorLive(selector: string, unused: ReadonlySet<string>) {
  const classes = [...selector.matchAll(new RegExp(`\\.${className.source}`, "g"))].map((match) => match[1]);
  return classes.every((name) => name && !unused.has(name));
}

type Edit = { start: number; end: number; text: string };

function applyEdits(css: string, edits: Edit[]) {
  let out = css;
  for (const edit of edits.sort((a, b) => b.start - a.start)) {
    out = out.slice(0, edit.start) + edit.text + out.slice(edit.end);
  }
  return out;
}

function throughLineBreak(css: string, index: number) {
  if (css[index] === "\r") index += 1;
  if (css[index] === "\n") index += 1;
  return index;
}

function collect(css: string, start: number, end: number, unused: ReadonlySet<string>, edits: Edit[]) {
  let index = start;
  while (index < end) {
    const char = css[index];
    if (char === "/" && css[index + 1] === "*") {
      const close = css.indexOf("*/", index + 2);
      index = close < 0 ? end : close + 2;
      continue;
    }
    if (char !== undefined && /\s/.test(char)) {
      index += 1;
      continue;
    }
    const breakAt = nextBreak(css, index, end);
    if (breakAt >= end || css[breakAt] === ";") {
      index = Math.min(end, breakAt + 1);
      continue;
    }
    const close = matchingBrace(css, breakAt, end);
    if (css[index] === "@") {
      const header = css.slice(index, breakAt);
      if (/^@(media|supports|container)\b/.test(header.trim())) {
        const inner: Edit[] = [];
        collect(css, breakAt + 1, close, unused, inner);
        const rewritten = applyEdits(css.slice(breakAt + 1, close), inner.map((edit) => ({
          start: edit.start - (breakAt + 1),
          end: edit.end - (breakAt + 1),
          text: edit.text,
        })));
        if (!/[^\s]/.test(rewritten.replace(/\/\*[\s\S]*?\*\//g, ""))) {
          edits.push({ start: index, end: throughLineBreak(css, close + 1), text: "" });
        } else edits.push(...inner);
      }
    } else {
      const prelude = css.slice(index, breakAt);
      const parts = splitSelectors(prelude);
      const live = parts.filter((selector) => selectorLive(selector, unused));
      if (!live.length) edits.push({ start: index, end: throughLineBreak(css, close + 1), text: "" });
      else if (live.length !== parts.length) {
        const indent = prelude.match(/^\s*/)?.[0] ?? "";
        const trailing = prelude.match(/\s*$/)?.[0] ?? "";
        const joiner = prelude.includes("\n") ? `,\n${indent}` : ", ";
        edits.push({
          start: index,
          end: breakAt,
          text: indent + live.map((selector) => selector.trim()).join(joiner) + trailing,
        });
      }
    }
    index = close + 1;
  }
}

export function dropUnusedSelectors(css: string, unused: ReadonlySet<string>) {
  const edits: Edit[] = [];
  collect(css, 0, css.length, unused, edits);
  return applyEdits(css, edits);
}
